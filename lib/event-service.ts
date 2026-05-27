import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";

import { buildRoundState, pairingsForTable } from "@/lib/table-matcher/allocation";
import { buildPreparedEvent } from "@/lib/table-matcher/engine";
import { buildMatchArtifacts } from "@/lib/table-matcher/scoring";
import type { DashboardSnapshot, EventState, GuestStatus, NormalizedCompany, RawCompanyRecord, RoundsConfig, SnapshotTable } from "@/lib/table-matcher/types";
import { withClient } from "@/lib/database";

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
  return withClient(async (client) => {
    await ensureBootstrapped(client);
    const event = await readEvent(client);
    const companyRows = await readCompanyRows(client);
    const currentSnapshotRow = await readLatestSnapshotForRound(client, event.current_round);
    const previousSnapshots = await readLatestSnapshotsBeforeRound(client, event.current_round);
    const computed = computeSnapshot(event, companyRows, previousSnapshots, currentSnapshotRow?.snapshot.lockedTables ?? []);

    return {
      event: toEventPayload(event),
      snapshot: computed.snapshot,
      counts: countStatuses(companyRows),
    };
  });
}

export async function getCompanies(query?: string): Promise<CompanyListPayload> {
  return withClient(async (client) => {
    await ensureBootstrapped(client);
    const trimmedQuery = query?.trim() ?? "";
    const values: unknown[] = [DEFAULT_EVENT_ID];
    let sql = `
      select
        id,
        event_id,
        source_company_id,
        canonical_company_id,
        company_name,
        status,
        category,
        confidence,
        strategic_weight,
        company_size_score,
        icp,
        offer_tags,
        buyer_tags,
        duplicate_group_id,
        summary
      from ${SCHEMA_NAME}.event_companies
      where event_id = $1
    `;

    if (trimmedQuery) {
      values.push(`%${trimmedQuery}%`);
      sql += ` and (company_name ilike $2 or coalesce(category, '') ilike $2 or coalesce(icp, '') ilike $2)`;
    }

    sql += " order by company_name asc";

    const rows = (await client.query<EventCompanyRow>(sql, values)).rows;
    const allRows = await readCompanyRows(client);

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
  });
}

export async function setCompanyCheckedIn(companyId: string, checked: boolean): Promise<CompanyListPayload> {
  return withClient(async (client) => {
    await ensureBootstrapped(client);
    const targetStatus: GuestStatus = checked ? "checked_in" : "expected";
    const action = checked ? "checked_in" : "undo_checkin";

    await client.query(
      `
        update ${SCHEMA_NAME}.event_companies
        set status = $1, updated_at = now()
        where event_id = $2 and canonical_company_id = $3 and status <> 'excluded'
      `,
      [targetStatus, DEFAULT_EVENT_ID, companyId],
    );

    await client.query(
      `
        insert into ${SCHEMA_NAME}.checkin_actions (
          event_id,
          event_company_id,
          company_identifier,
          round_number,
          action,
          source,
          payload
        )
        select
          $1,
          id,
          $2,
          $3,
          $4,
          'front',
          $5::jsonb
        from ${SCHEMA_NAME}.event_companies
        where event_id = $1 and canonical_company_id = $2
      `,
      [DEFAULT_EVENT_ID, companyId, await readCurrentRound(client), action, JSON.stringify({ checked })],
    );

    await persistCurrentRoundSnapshot(client, DEFAULT_ROUND_START_MINUTES);

    return getCompanies();
  });
}

export async function advanceRound(): Promise<EventDashboard> {
  return withClient(async (client) => {
    await ensureBootstrapped(client);
    const event = await readEvent(client);
    const currentComputed = computeSnapshot(
      event,
      await readCompanyRows(client),
      await readLatestSnapshotsBeforeRound(client, event.current_round),
      (await readLatestSnapshotForRound(client, event.current_round))?.snapshot.lockedTables ?? [],
    );

    await persistSnapshot(client, event.id, event.current_round, currentComputed.persistedSnapshot);

    if (event.current_round < event.total_rounds) {
      await client.query(
        `
          update ${SCHEMA_NAME}.events
          set current_round = current_round + 1, updated_at = now()
          where id = $1
        `,
        [event.id],
      );
    }

    return getDashboard();
  });
}

async function ensureBootstrapped(client: Parameters<typeof withClient>[0] extends (client: infer Client) => Promise<unknown> ? Client : never) {
  if (!global.__bandeirasBootstrapPromise) {
    global.__bandeirasBootstrapPromise = bootstrapDatabase(client);
  }

  await global.__bandeirasBootstrapPromise;
}

async function bootstrapDatabase(client: Parameters<typeof withClient>[0] extends (client: infer Client) => Promise<unknown> ? Client : never) {
  await client.query(buildSchemaSql());

  const existingEvent = await client.query<{ id: string }>(
    `select id from ${SCHEMA_NAME}.events where id = $1`,
    [DEFAULT_EVENT_ID],
  );

  if (existingEvent.rowCount) {
    return;
  }

  const rawCompanies = await loadDefaultRawCompanies();
  const prepared = buildPreparedEvent(rawCompanies);
  const companies = [...prepared.eligibleCompanies, ...prepared.excludedCompanies];

  await client.query("begin");

  try {
    await client.query(
      `
        insert into ${SCHEMA_NAME}.events (
          id,
          name,
          status,
          total_rounds,
          current_round,
          max_tables,
          seats_per_table,
          min_partial_table_size,
          min_lock_score
        )
        values ($1, $2, 'live', $3, 1, $4, $5, $6, $7)
      `,
      [
        DEFAULT_EVENT_ID,
        DEFAULT_EVENT_NAME,
        prepared.roundsConfig.totalRounds,
        prepared.roundsConfig.maxTables,
        prepared.roundsConfig.seatsPerTable,
        prepared.roundsConfig.minPartialTableSize,
        prepared.roundsConfig.minLockScore,
      ],
    );

    for (const company of companies) {
      await client.query(
        `
          insert into ${SCHEMA_NAME}.event_companies (
            id,
            event_id,
            source_company_id,
            canonical_company_id,
            company_name,
            status,
            category,
            confidence,
            strategic_weight,
            company_size_score,
            icp,
            offer_tags,
            buyer_tags,
            duplicate_group_id,
            summary,
            metadata
          )
          values (
            $1,
            $2,
            $3,
            $4,
            $5,
            $6,
            $7,
            $8,
            $9,
            $10,
            $11,
            $12::jsonb,
            $13::jsonb,
            $14,
            $15,
            '{}'::jsonb
          )
        `,
        [
          randomUUID(),
          DEFAULT_EVENT_ID,
          company.sourceCompanyId,
          company.companyId,
          company.companyName,
          prepared.excludedCompanies.some((excludedCompany) => excludedCompany.companyId === company.companyId) ? "excluded" : "expected",
          company.category,
          company.confidence,
          company.strategicWeight,
          company.companySizeScore,
          company.icp,
          JSON.stringify(company.offerTags),
          JSON.stringify(company.buyerTags),
          company.duplicateGroupId,
          company.summary,
        ],
      );
    }

    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  }
}

async function loadDefaultRawCompanies(): Promise<RawCompanyRecord[]> {
  const filePath = path.resolve(process.cwd(), "..", "bandeiras_front_tables", "matches_tables - Copia", "all.txt");
  const contents = await readFile(filePath, "utf-8");
  return JSON.parse(contents) as RawCompanyRecord[];
}

async function readEvent(client: Parameters<typeof withClient>[0] extends (client: infer Client) => Promise<unknown> ? Client : never) {
  const result = await client.query<EventRow>(
    `
      select
        id,
        name,
        status,
        total_rounds,
        current_round,
        max_tables,
        seats_per_table,
        min_partial_table_size,
        min_lock_score
      from ${SCHEMA_NAME}.events
      where id = $1
    `,
    [DEFAULT_EVENT_ID],
  );

  if (!result.rows[0]) {
    throw new Error("Default event was not initialized.");
  }

  return result.rows[0];
}

async function readCompanyRows(client: Parameters<typeof withClient>[0] extends (client: infer Client) => Promise<unknown> ? Client : never) {
  const result = await client.query<EventCompanyRow>(
    `
      select
        id,
        event_id,
        source_company_id,
        canonical_company_id,
        company_name,
        status,
        category,
        confidence,
        strategic_weight,
        company_size_score,
        icp,
        offer_tags,
        buyer_tags,
        duplicate_group_id,
        summary
      from ${SCHEMA_NAME}.event_companies
      where event_id = $1
      order by company_name asc
    `,
    [DEFAULT_EVENT_ID],
  );

  return result.rows;
}

async function readCurrentRound(client: Parameters<typeof withClient>[0] extends (client: infer Client) => Promise<unknown> ? Client : never) {
  const event = await readEvent(client);
  return event.current_round;
}

async function readLatestSnapshotForRound(
  client: Parameters<typeof withClient>[0] extends (client: infer Client) => Promise<unknown> ? Client : never,
  roundNumber: number,
) {
  const result = await client.query<SnapshotRow>(
    `
      select id, round_number, snapshot, generated_at
      from ${SCHEMA_NAME}.round_snapshots
      where event_id = $1 and round_number = $2
      order by generated_at desc
      limit 1
    `,
    [DEFAULT_EVENT_ID, roundNumber],
  );

  return result.rows[0] ?? null;
}

async function readLatestSnapshotsBeforeRound(
  client: Parameters<typeof withClient>[0] extends (client: infer Client) => Promise<unknown> ? Client : never,
  currentRound: number,
) {
  const result = await client.query<SnapshotRow>(
    `
      select distinct on (round_number)
        id,
        round_number,
        snapshot,
        generated_at
      from ${SCHEMA_NAME}.round_snapshots
      where event_id = $1 and round_number < $2
      order by round_number, generated_at desc
    `,
    [DEFAULT_EVENT_ID, currentRound],
  );

  return result.rows;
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

async function persistCurrentRoundSnapshot(
  client: Parameters<typeof withClient>[0] extends (client: infer Client) => Promise<unknown> ? Client : never,
  timeToRoundStartMinutes: number,
) {
  const event = await readEvent(client);
  const companyRows = await readCompanyRows(client);
  const previousSnapshots = await readLatestSnapshotsBeforeRound(client, event.current_round);
  const currentSnapshot = await readLatestSnapshotForRound(client, event.current_round);
  const computed = computeSnapshot(event, companyRows, previousSnapshots, currentSnapshot?.snapshot.lockedTables ?? []);

  if (timeToRoundStartMinutes !== DEFAULT_ROUND_START_MINUTES) {
    computed.persistedSnapshot.generatedAt = new Date().toISOString();
  }

  await persistSnapshot(client, event.id, event.current_round, computed.persistedSnapshot);
}

async function persistSnapshot(
  client: Parameters<typeof withClient>[0] extends (client: infer Client) => Promise<unknown> ? Client : never,
  eventId: string,
  roundNumber: number,
  snapshot: PersistedSnapshot,
) {
  const companyRows = await readCompanyRows(client);
  const companyIdMap = new Map(companyRows.map((row) => [row.canonical_company_id, row.id]));

  await client.query("begin");

  try {
    const snapshotResult = await client.query<{ id: number }>(
      `
        insert into ${SCHEMA_NAME}.round_snapshots (
          event_id,
          round_number,
          mode,
          focus,
          checked_in_count,
          waiting_count,
          snapshot
        )
        values ($1, $2, $3, $4, $5, $6, $7::jsonb)
        returning id
      `,
      [
        eventId,
        roundNumber,
        snapshot.mode,
        snapshot.focus,
        snapshot.checkedInCompanies.length,
        snapshot.waitingPool.length,
        JSON.stringify(snapshot),
      ],
    );
    const snapshotId = snapshotResult.rows[0].id;

    for (const table of [...snapshot.lockedTables.map((item) => ({ table: item, locked: true })), ...snapshot.draftTables.map((item) => ({ table: item, locked: false }))]) {
      const assignmentResult = await client.query<{ id: number }>(
        `
          insert into ${SCHEMA_NAME}.table_assignments (
            snapshot_id,
            table_number,
            table_score,
            seats_filled,
            locked,
            explanation
          )
          values ($1, $2, $3, $4, $5, $6)
          returning id
        `,
        [snapshotId, table.table.tableNumber, table.table.tableScore, table.table.seatsFilled, table.locked, table.table.explanation],
      );
      const assignmentId = assignmentResult.rows[0].id;

      for (const [seatIndex, companyId] of table.table.companies.entries()) {
        const eventCompanyId = companyIdMap.get(companyId);

        if (!eventCompanyId) {
          continue;
        }

        await client.query(
          `
            insert into ${SCHEMA_NAME}.table_seats (
              table_assignment_id,
              seat_number,
              event_company_id,
              role_at_table,
              strongest_edge
            )
            values ($1, $2, $3, $4, $5::jsonb)
          `,
          [
            assignmentId,
            seatIndex + 1,
            eventCompanyId,
            null,
            JSON.stringify(table.table.strongestEdges[seatIndex] ?? null),
          ],
        );
      }
    }

    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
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

function buildSchemaSql() {
  return `
    create schema if not exists ${SCHEMA_NAME};

    create table if not exists ${SCHEMA_NAME}.events (
      id uuid primary key,
      name text not null,
      status text not null default 'draft' check (status in ('draft', 'live', 'finished')),
      total_rounds integer not null default 3,
      current_round integer not null default 1,
      max_tables integer not null default 10,
      seats_per_table integer not null default 6,
      min_partial_table_size integer not null default 3,
      min_lock_score integer not null default 75,
      starts_at timestamptz,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );

    create table if not exists ${SCHEMA_NAME}.event_companies (
      id uuid primary key,
      event_id uuid not null references ${SCHEMA_NAME}.events(id) on delete cascade,
      source_company_id text,
      canonical_company_id text not null,
      company_name text not null,
      status text not null default 'expected' check (status in ('expected', 'checked_in', 'late', 'no_show', 'excluded')),
      category text,
      confidence text,
      strategic_weight integer,
      company_size_score integer,
      icp text,
      offer_tags jsonb not null default '[]'::jsonb,
      buyer_tags jsonb not null default '[]'::jsonb,
      duplicate_group_id text,
      summary text,
      metadata jsonb not null default '{}'::jsonb,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      unique (event_id, canonical_company_id)
    );

    create index if not exists event_companies_event_status_idx on ${SCHEMA_NAME}.event_companies (event_id, status);
    create index if not exists event_companies_event_name_idx on ${SCHEMA_NAME}.event_companies (event_id, company_name);

    create table if not exists ${SCHEMA_NAME}.checkin_actions (
      id bigserial primary key,
      event_id uuid not null references ${SCHEMA_NAME}.events(id) on delete cascade,
      event_company_id uuid,
      company_identifier text not null,
      round_number integer not null,
      action text not null check (action in ('checked_in', 'late', 'no_show', 'undo_no_show', 'undo_checkin')),
      source text not null default 'front',
      happened_at timestamptz not null default now(),
      payload jsonb not null default '{}'::jsonb
    );

    create index if not exists checkin_actions_event_round_idx on ${SCHEMA_NAME}.checkin_actions (event_id, round_number, happened_at desc);

    create table if not exists ${SCHEMA_NAME}.round_snapshots (
      id bigserial primary key,
      event_id uuid not null references ${SCHEMA_NAME}.events(id) on delete cascade,
      round_number integer not null,
      mode text not null check (mode in ('draft', 'locked')),
      focus text not null,
      checked_in_count integer not null,
      waiting_count integer not null,
      generated_at timestamptz not null default now(),
      snapshot jsonb not null
    );

    create index if not exists round_snapshots_event_round_idx on ${SCHEMA_NAME}.round_snapshots (event_id, round_number, generated_at desc);

    create table if not exists ${SCHEMA_NAME}.table_assignments (
      id bigserial primary key,
      snapshot_id bigint not null references ${SCHEMA_NAME}.round_snapshots(id) on delete cascade,
      table_number integer not null,
      table_score numeric(5,2) not null,
      seats_filled integer not null,
      locked boolean not null default false,
      explanation text,
      unique (snapshot_id, table_number)
    );

    create table if not exists ${SCHEMA_NAME}.table_seats (
      id bigserial primary key,
      table_assignment_id bigint not null references ${SCHEMA_NAME}.table_assignments(id) on delete cascade,
      seat_number integer not null,
      event_company_id uuid not null references ${SCHEMA_NAME}.event_companies(id) on delete cascade,
      role_at_table text,
      strongest_edge jsonb,
      unique (table_assignment_id, seat_number)
    );

    create index if not exists table_seats_company_idx on ${SCHEMA_NAME}.table_seats (event_company_id);
  `;
}