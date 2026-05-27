import { randomUUID } from "node:crypto";

import type { PostgrestError } from "@supabase/supabase-js";

import defaultRawCompanies from "@/lib/default-raw-companies.json";
import { buildRoundState, pairingsForTable } from "@/lib/table-matcher/allocation";
import { buildPreparedEvent } from "@/lib/table-matcher/engine";
import { buildMatchArtifacts } from "@/lib/table-matcher/scoring";
import type { DashboardSnapshot, EventState, GuestStatus, NormalizedCompany, RawCompanyRecord, RoundsConfig, SnapshotTable } from "@/lib/table-matcher/types";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

const SCHEMA_NAME = "bandeiras_conecta";
const DEFAULT_EVENT_ID = "e0de147c-f944-4ec8-a1d2-7f0680b2b439";
const DEFAULT_EVENT_NAME = "Bandeiras Conecta";
const DEFAULT_ROUND_START_MINUTES = 4;

type EventRow = {
  id: string;
  name: string;
  status: string;
  total_rounds: number;
  current_round: number;
  max_tables: number;
  seats_per_table: number;
  min_partial_table_size: number;
  min_lock_score: number;
};

type EventCompanyRow = {
  id: string;
  event_id: string;
  source_company_id: string | null;
  canonical_company_id: string;
  company_name: string;
  status: GuestStatus;
  category: string | null;
  confidence: string | null;
  strategic_weight: number | null;
  company_size_score: number | null;
  icp: string | null;
  offer_tags: unknown;
  buyer_tags: unknown;
  duplicate_group_id: string | null;
  summary: string | null;
};

type SnapshotRow = {
  id: number;
  round_number: number;
  snapshot: PersistedSnapshot;
  generated_at: string;
};

type PersistedSnapshot = DashboardSnapshot & {
  draftTables: SnapshotTable[];
  lockedTables: SnapshotTable[];
};

type EventDashboard = {
  event: {
    id: string;
    name: string;
    status: string;
    currentRound: number;
    totalRounds: number;
    maxTables: number;
    seatsPerTable: number;
    minPartialTableSize: number;
    minLockScore: number;
  };
  snapshot: DashboardSnapshot;
  counts: {
    expected: number;
    checkedIn: number;
    noShow: number;
    excluded: number;
  };
};

type CompanyListPayload = {
  items: Array<{
    id: string;
    companyId: string;
    companyName: string;
    status: GuestStatus;
    category: string;
    confidence: string;
  }>;
  total: number;
  counts: {
    expected: number;
    checkedIn: number;
    noShow: number;
    excluded: number;
  };
};

declare global {
  // eslint-disable-next-line no-var
  var __bandeirasBootstrapPromise: Promise<void> | undefined;
}

export async function getDashboard(): Promise<EventDashboard> {
  await ensureBootstrapped();

  const event = await readEvent();
  const [companyRows, currentSnapshotRow, previousSnapshots] = await Promise.all([
    readCompanyRows(),
    readLatestSnapshotForRound(event.current_round),
    readLatestSnapshotsBeforeRound(event.current_round),
  ]);
  const computed = computeSnapshot(event, companyRows, previousSnapshots, currentSnapshotRow?.snapshot.lockedTables ?? []);

  return {
    event: toEventPayload(event),
    snapshot: computed.snapshot,
    counts: countStatuses(companyRows),
  };
}

export async function getCompanies(query?: string): Promise<CompanyListPayload> {
  await ensureBootstrapped();

  const allRows = await readCompanyRows();
  const normalizedQuery = query?.trim().toLowerCase() ?? "";
  const rows = normalizedQuery
    ? allRows.filter((row) => [row.company_name, row.category ?? "", row.icp ?? ""].some((value) => value.toLowerCase().includes(normalizedQuery)))
    : allRows;

  return {
    items: rows.map((row) => ({
      id: row.id,
      companyId: row.canonical_company_id,
      companyName: row.company_name,
      status: row.status,
      category: row.category ?? "associacao",
      confidence: row.confidence ?? "low",
    })),
    total: rows.length,
    counts: countStatuses(allRows),
  };
}

export async function setCompanyCheckedIn(companyId: string, checked: boolean): Promise<CompanyListPayload> {
  await ensureBootstrapped();

  const admin = getSupabaseAdmin();
  const companyRow = await readCompanyRow(companyId);

  if (!companyRow || companyRow.status === "excluded") {
    return getCompanies();
  }

  const targetStatus: GuestStatus = checked ? "checked_in" : "expected";
  const action = checked ? "checked_in" : "undo_checkin";
  const { error: updateError } = await admin
    .from("event_companies")
    .update({
      status: targetStatus,
      updated_at: new Date().toISOString(),
    })
    .eq("event_id", DEFAULT_EVENT_ID)
    .eq("canonical_company_id", companyId)
    .neq("status", "excluded");

  if (updateError) {
    throw toSupabaseError("update company check-in", updateError);
  }

  const currentRound = await readCurrentRound();
  const { error: actionError } = await admin.from("checkin_actions").insert({
    event_id: DEFAULT_EVENT_ID,
    event_company_id: companyRow.id,
    company_identifier: companyId,
    round_number: currentRound,
    action,
    source: "front",
    payload: { checked },
  });

  if (actionError) {
    throw toSupabaseError("log check-in action", actionError);
  }

  await persistCurrentRoundSnapshot(DEFAULT_ROUND_START_MINUTES);

  return getCompanies();
}

export async function advanceRound(): Promise<EventDashboard> {
  await ensureBootstrapped();

  const admin = getSupabaseAdmin();
  const event = await readEvent();
  const currentComputed = computeSnapshot(
    event,
    await readCompanyRows(),
    await readLatestSnapshotsBeforeRound(event.current_round),
    (await readLatestSnapshotForRound(event.current_round))?.snapshot.lockedTables ?? [],
  );

  await persistSnapshot(event.id, event.current_round, currentComputed.persistedSnapshot);

  if (event.current_round < event.total_rounds) {
    const { error } = await admin
      .from("events")
      .update({
        current_round: event.current_round + 1,
        updated_at: new Date().toISOString(),
      })
      .eq("id", event.id);

    if (error) {
      throw toSupabaseError("advance current round", error);
    }
  }

  return getDashboard();
}

async function ensureBootstrapped() {
  if (!global.__bandeirasBootstrapPromise) {
    global.__bandeirasBootstrapPromise = bootstrapDatabase();
  }

  await global.__bandeirasBootstrapPromise;
}

async function bootstrapDatabase() {
  const existingEvent = await readEventMaybe();
  const rawCompanies = await loadDefaultRawCompanies();
  const prepared = buildPreparedEvent(rawCompanies);
  const companies = [...prepared.eligibleCompanies, ...prepared.excludedCompanies];
  const admin = getSupabaseAdmin();

  if (!existingEvent) {
    const { error } = await admin.from("events").insert({
      id: DEFAULT_EVENT_ID,
      name: DEFAULT_EVENT_NAME,
      status: "live",
      total_rounds: prepared.roundsConfig.totalRounds,
      current_round: 1,
      max_tables: prepared.roundsConfig.maxTables,
      seats_per_table: prepared.roundsConfig.seatsPerTable,
      min_partial_table_size: prepared.roundsConfig.minPartialTableSize,
      min_lock_score: prepared.roundsConfig.minLockScore,
    });

    if (error) {
      throw toSupabaseError("create default event", error);
    }
  }

  const existingCompanies = await readCompanyRows();

  if (existingCompanies.length >= companies.length) {
    return;
  }

  const { error } = await admin.from("event_companies").upsert(
    companies.map((company) => ({
      id: randomUUID(),
      event_id: DEFAULT_EVENT_ID,
      source_company_id: company.sourceCompanyId,
      canonical_company_id: company.companyId,
      company_name: company.companyName,
      status: prepared.excludedCompanies.some((excludedCompany) => excludedCompany.companyId === company.companyId) ? "excluded" : "expected",
      category: company.category,
      confidence: company.confidence,
      strategic_weight: company.strategicWeight,
      company_size_score: company.companySizeScore,
      icp: company.icp,
      offer_tags: company.offerTags,
      buyer_tags: company.buyerTags,
      duplicate_group_id: company.duplicateGroupId,
      summary: company.summary,
      metadata: {},
    })),
    {
      onConflict: "event_id,canonical_company_id",
      ignoreDuplicates: true,
    },
  );

  if (error) {
    throw toSupabaseError("seed event companies", error);
  }
}

async function loadDefaultRawCompanies(): Promise<RawCompanyRecord[]> {
  return defaultRawCompanies as RawCompanyRecord[];
}

async function readEvent() {
  const event = await readEventMaybe();

  if (!event) {
    throw new Error("Default event was not initialized.");
  }

  return event;
}

async function readEventMaybe() {
  const { data, error } = await getSupabaseAdmin()
    .from("events")
    .select("id, name, status, total_rounds, current_round, max_tables, seats_per_table, min_partial_table_size, min_lock_score")
    .eq("id", DEFAULT_EVENT_ID)
    .maybeSingle();

  if (error) {
    throw toSupabaseError("read default event", error);
  }

  return (data as EventRow | null) ?? null;
}

async function readCompanyRows() {
  const { data, error } = await getSupabaseAdmin()
    .from("event_companies")
    .select("id, event_id, source_company_id, canonical_company_id, company_name, status, category, confidence, strategic_weight, company_size_score, icp, offer_tags, buyer_tags, duplicate_group_id, summary")
    .eq("event_id", DEFAULT_EVENT_ID)
    .order("company_name", { ascending: true });

  if (error) {
    throw toSupabaseError("read event companies", error);
  }

  return (data as EventCompanyRow[] | null) ?? [];
}

async function readCompanyRow(companyId: string) {
  const { data, error } = await getSupabaseAdmin()
    .from("event_companies")
    .select("id, event_id, source_company_id, canonical_company_id, company_name, status, category, confidence, strategic_weight, company_size_score, icp, offer_tags, buyer_tags, duplicate_group_id, summary")
    .eq("event_id", DEFAULT_EVENT_ID)
    .eq("canonical_company_id", companyId)
    .maybeSingle();

  if (error) {
    throw toSupabaseError("read company by id", error);
  }

  return (data as EventCompanyRow | null) ?? null;
}

async function readCurrentRound() {
  const event = await readEvent();
  return event.current_round;
}

async function readLatestSnapshotForRound(roundNumber: number) {
  const { data, error } = await getSupabaseAdmin()
    .from("round_snapshots")
    .select("id, round_number, snapshot, generated_at")
    .eq("event_id", DEFAULT_EVENT_ID)
    .eq("round_number", roundNumber)
    .order("generated_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    throw toSupabaseError(`read latest snapshot for round ${roundNumber}`, error);
  }

  return (data as SnapshotRow | null) ?? null;
}

async function readLatestSnapshotsBeforeRound(currentRound: number) {
  const { data, error } = await getSupabaseAdmin()
    .from("round_snapshots")
    .select("id, round_number, snapshot, generated_at")
    .eq("event_id", DEFAULT_EVENT_ID)
    .lt("round_number", currentRound)
    .order("round_number", { ascending: true })
    .order("generated_at", { ascending: false });

  if (error) {
    throw toSupabaseError(`read snapshots before round ${currentRound}`, error);
  }

  const rows = (data as SnapshotRow[] | null) ?? [];
  const latestByRound = new Map<number, SnapshotRow>();

  for (const row of rows) {
    if (!latestByRound.has(row.round_number)) {
      latestByRound.set(row.round_number, row);
    }
  }

  return [...latestByRound.values()];
}

function computeSnapshot(
  event: EventRow,
  companyRows: EventCompanyRow[],
  previousSnapshots: SnapshotRow[],
  lockedTables: SnapshotTable[],
) {
  const companies = companyRows.map(toNormalizedCompany);
  const excludedCompanies = companies.filter((company) => companyRows.find((row) => row.canonical_company_id === company.companyId)?.status === "excluded");
  const eligibleCompanies = companies.filter((company) => !excludedCompanies.some((excludedCompany) => excludedCompany.companyId === company.companyId));
  const warnings = eligibleCompanies
    .filter((company) => company.confidence === "low")
    .map((company) => `Low-confidence profile kept with penalty: ${company.companyName}`);
  const priorPairings = new Set<string>();

  for (const snapshotRow of previousSnapshots) {
    for (const table of snapshotRow.snapshot.tables) {
      for (const pairing of pairingsForTable(table.companies)) {
        priorPairings.add(pairing);
      }
    }
  }

  const checkedInCompanyIds = companyRows
    .filter((row) => row.status === "checked_in" || row.status === "late")
    .map((row) => row.canonical_company_id);
  const roundsConfig: RoundsConfig = {
    totalRounds: event.total_rounds,
    maxTables: event.max_tables,
    seatsPerTable: event.seats_per_table,
    minPartialTableSize: event.min_partial_table_size,
    minLockScore: event.min_lock_score,
  };
  const matchArtifacts = buildMatchArtifacts(eligibleCompanies);
  const state = buildRoundState({
    companies: eligibleCompanies,
    matchArtifacts,
    checkedInCompanyIds,
    lockedTables,
    roundNumber: event.current_round,
    roundsConfig,
    timeToRoundStartMinutes: DEFAULT_ROUND_START_MINUTES,
    priorPairings,
    minLockScore: event.min_lock_score,
  });
  const snapshot: DashboardSnapshot = {
    round: event.current_round,
    generatedAt: new Date().toISOString(),
    mode: state.lockedTables.length > 0 ? "locked" : "draft",
    focus: state.roundFocus,
    checkedInCompanies: [...state.checkedInCompanies],
    tables: [...state.lockedTables, ...state.draftTables],
    waitingPool: [...state.waitingPool],
    excludedCount: excludedCompanies.length,
    warningCount: warnings.length,
  };

  return {
    snapshot,
    eventState: {
      checkedInCompanies: [...state.checkedInCompanies],
      waitingPool: [...state.waitingPool],
      draftTables: state.draftTables.map(cloneTable),
      lockedTables: state.lockedTables.map(cloneTable),
    } satisfies EventState,
    persistedSnapshot: {
      ...snapshot,
      draftTables: state.draftTables.map(cloneTable),
      lockedTables: state.lockedTables.map(cloneTable),
    } satisfies PersistedSnapshot,
  };
}

async function persistCurrentRoundSnapshot(timeToRoundStartMinutes: number) {
  const event = await readEvent();
  const companyRows = await readCompanyRows();
  const previousSnapshots = await readLatestSnapshotsBeforeRound(event.current_round);
  const currentSnapshot = await readLatestSnapshotForRound(event.current_round);
  const computed = computeSnapshot(event, companyRows, previousSnapshots, currentSnapshot?.snapshot.lockedTables ?? []);

  if (timeToRoundStartMinutes !== DEFAULT_ROUND_START_MINUTES) {
    computed.persistedSnapshot.generatedAt = new Date().toISOString();
  }

  await persistSnapshot(event.id, event.current_round, computed.persistedSnapshot);
}

async function persistSnapshot(eventId: string, roundNumber: number, snapshot: PersistedSnapshot) {
  const admin = getSupabaseAdmin();
  const companyRows = await readCompanyRows();
  const companyIdMap = new Map(companyRows.map((row) => [row.canonical_company_id, row.id]));
  const { data: insertedSnapshot, error: snapshotError } = await admin
    .from("round_snapshots")
    .insert({
      event_id: eventId,
      round_number: roundNumber,
      mode: snapshot.mode,
      focus: snapshot.focus,
      checked_in_count: snapshot.checkedInCompanies.length,
      waiting_count: snapshot.waitingPool.length,
      generated_at: snapshot.generatedAt,
      snapshot,
    })
    .select("id")
    .single();

  if (snapshotError) {
    throw toSupabaseError(`persist snapshot for round ${roundNumber}`, snapshotError);
  }

  const snapshotId = (insertedSnapshot as { id: number }).id;
  const tables = [
    ...snapshot.lockedTables.map((table) => ({ table, locked: true })),
    ...snapshot.draftTables.map((table) => ({ table, locked: false })),
  ];

  for (const entry of tables) {
    const { data: assignmentRow, error: assignmentError } = await admin
      .from("table_assignments")
      .insert({
        snapshot_id: snapshotId,
        table_number: entry.table.tableNumber,
        table_score: entry.table.tableScore,
        seats_filled: entry.table.seatsFilled,
        locked: entry.locked,
        explanation: entry.table.explanation,
      })
      .select("id")
      .single();

    if (assignmentError) {
      throw toSupabaseError(`persist table assignment ${entry.table.tableNumber}`, assignmentError);
    }

    const assignmentId = (assignmentRow as { id: number }).id;
    const seats = entry.table.companies.flatMap((companyId, seatIndex) => {
      const eventCompanyId = companyIdMap.get(companyId);

      if (!eventCompanyId) {
        return [];
      }

      return [
        {
          table_assignment_id: assignmentId,
          seat_number: seatIndex + 1,
          event_company_id: eventCompanyId,
          role_at_table: null,
          strongest_edge: entry.table.strongestEdges[seatIndex] ?? null,
        },
      ];
    });

    if (seats.length === 0) {
      continue;
    }

    const { error: seatError } = await admin.from("table_seats").insert(seats);

    if (seatError) {
      throw toSupabaseError(`persist seats for table ${entry.table.tableNumber}`, seatError);
    }
  }
}

function toEventPayload(event: EventRow) {
  return {
    id: event.id,
    name: event.name,
    status: event.status,
    currentRound: event.current_round,
    totalRounds: event.total_rounds,
    maxTables: event.max_tables,
    seatsPerTable: event.seats_per_table,
    minPartialTableSize: event.min_partial_table_size,
    minLockScore: event.min_lock_score,
  };
}

function countStatuses(companyRows: EventCompanyRow[]) {
  return {
    expected: companyRows.filter((row) => row.status === "expected").length,
    checkedIn: companyRows.filter((row) => row.status === "checked_in" || row.status === "late").length,
    noShow: companyRows.filter((row) => row.status === "no_show").length,
    excluded: companyRows.filter((row) => row.status === "excluded").length,
  };
}

function toNormalizedCompany(row: EventCompanyRow): NormalizedCompany {
  return {
    companyId: row.canonical_company_id,
    sourceCompanyId: row.source_company_id,
    companyName: row.company_name,
    category: row.category ?? "associacao",
    offerTags: Array.isArray(row.offer_tags) ? (row.offer_tags as string[]) : [],
    buyerTags: Array.isArray(row.buyer_tags) ? (row.buyer_tags as string[]) : [],
    icp: row.icp ?? "unknown",
    companySizeScore: row.company_size_score ?? 1,
    strategicWeight: row.strategic_weight ?? 10,
    confidence: (row.confidence as NormalizedCompany["confidence"]) ?? "low",
    duplicateGroupId: row.duplicate_group_id ?? `name:${row.canonical_company_id}`,
    summary: row.summary ?? "",
  };
}

function cloneTable(table: SnapshotTable): SnapshotTable {
  return {
    ...table,
    companies: [...table.companies],
    strongestEdges: table.strongestEdges.map((edge) => ({ ...edge })),
  };
}

function toSupabaseError(context: string, error: PostgrestError) {
  const baseMessage = `${context}: ${error.message}`;

  if (error.code === "PGRST106" || /exposed schemas/i.test(error.message)) {
    return new Error(`Schema ${SCHEMA_NAME} is not exposed in Supabase API settings. Add it to Settings > API > Exposed schemas. Original error: ${error.message}`);
  }

  if (/relation .* does not exist/i.test(error.message) || /could not find the table/i.test(error.message)) {
    return new Error(`Schema ${SCHEMA_NAME} is missing required tables. Run the SQL file for the schema before retrying. Original error: ${error.message}`);
  }

  return new Error(baseMessage);
}
