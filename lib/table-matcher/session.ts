import { buildRoundState } from "@/lib/table-matcher/allocation";
import { buildPreparedEvent, priorPairingsFromSnapshots, resolveCompanyId, timestamp } from "@/lib/table-matcher/engine";
import { normalizeLookupKey } from "@/lib/table-matcher/normalization";
import type { DashboardSnapshot, GuestStatus, RawCompanyRecord, RoundsConfig, SessionState } from "@/lib/table-matcher/types";

export function createSession(rawCompanies: RawCompanyRecord[], roundsConfig?: Partial<RoundsConfig>): SessionState {
  const preparedEvent = buildPreparedEvent(rawCompanies, roundsConfig);
  const now = timestamp();
  const guestStatuses: Record<string, GuestStatus> = {};

  for (const company of preparedEvent.eligibleCompanies) {
    guestStatuses[company.companyId] = "expected";
  }

  for (const company of preparedEvent.excludedCompanies) {
    guestStatuses[company.companyId] = "excluded";
  }

  const session: SessionState = {
    rawCompanies,
    roundsConfig: preparedEvent.roundsConfig,
    currentRound: 1,
    guestStatuses,
    eventState: {
      checkedInCompanies: [],
      waitingPool: [],
      draftTables: [],
      lockedTables: [],
    },
    currentSnapshot: emptySnapshot(),
    priorPairings: [],
    roundHistory: [],
    createdAt: now,
    updatedAt: now,
    eligibleCompanies: preparedEvent.eligibleCompanies,
    excludedCompanies: preparedEvent.excludedCompanies,
    warnings: preparedEvent.warnings,
    matchArtifacts: preparedEvent.matchArtifacts,
    companyById: Object.fromEntries(
      [...preparedEvent.eligibleCompanies, ...preparedEvent.excludedCompanies].map((company) => [company.companyId, company]),
    ),
    companyNameToId: Object.fromEntries(
      [...preparedEvent.eligibleCompanies, ...preparedEvent.excludedCompanies].map((company) => [normalizeLookupKey(company.companyName), company.companyId]),
    ),
  };

  return recomputeSnapshot(session, 10, true);
}

export function checkIn(session: SessionState, identifier: string | number, timeToRoundStartMinutes = 10): SessionState {
  const nextSession = cloneSession(session);
  const companyId = resolveSessionCompanyId(nextSession, identifier);

  if (nextSession.guestStatuses[companyId] === "excluded") {
    return nextSession;
  }

  nextSession.guestStatuses[companyId] = "checked_in";
  return recomputeSnapshot(nextSession, timeToRoundStartMinutes, true);
}

export function markNoShow(session: SessionState, identifier: string | number, timeToRoundStartMinutes = 10): SessionState {
  const nextSession = cloneSession(session);
  const companyId = resolveSessionCompanyId(nextSession, identifier);

  if (nextSession.guestStatuses[companyId] === "excluded") {
    return nextSession;
  }

  nextSession.guestStatuses[companyId] = "no_show";
  return recomputeSnapshot(nextSession, timeToRoundStartMinutes, false);
}

export function advanceRound(session: SessionState, timeToRoundStartMinutes = 10): SessionState {
  const nextSession = cloneSession(session);

  if (nextSession.currentSnapshot.tables.length > 0) {
    nextSession.roundHistory.push(nextSession.currentSnapshot);
    nextSession.priorPairings = [...priorPairingsFromSnapshots(nextSession.roundHistory)];
  }

  if (nextSession.currentRound < nextSession.roundsConfig.totalRounds) {
    nextSession.currentRound += 1;
  }

  return recomputeSnapshot(nextSession, timeToRoundStartMinutes, false);
}

function recomputeSnapshot(session: SessionState, timeToRoundStartMinutes: number, keepLockedTables: boolean): SessionState {
  const checkedInCompanyIds = presentCompanyIds(session);
  const lockedTables = keepLockedTables ? session.eventState.lockedTables : [];
  const state = buildRoundState({
    companies: session.eligibleCompanies,
    matchArtifacts: session.matchArtifacts,
    checkedInCompanyIds,
    lockedTables,
    roundNumber: session.currentRound,
    roundsConfig: session.roundsConfig,
    timeToRoundStartMinutes,
    priorPairings: new Set(session.priorPairings),
  });

  const snapshot: DashboardSnapshot = {
    round: session.currentRound,
    generatedAt: timestamp(),
    mode: state.lockedTables.length > 0 ? "locked" : "draft",
    focus: state.roundFocus,
    checkedInCompanies: [...state.checkedInCompanies],
    tables: [...state.lockedTables, ...state.draftTables],
    waitingPool: [...state.waitingPool],
    excludedCount: session.excludedCompanies.length,
    warningCount: session.warnings.length,
  };

  return {
    ...session,
    eventState: {
      checkedInCompanies: [...state.checkedInCompanies],
      waitingPool: [...state.waitingPool],
      draftTables: state.draftTables.map((table) => ({
        ...table,
        companies: [...table.companies],
        strongestEdges: table.strongestEdges.map((edge) => ({ ...edge })),
      })),
      lockedTables: state.lockedTables.map((table) => ({
        ...table,
        companies: [...table.companies],
        strongestEdges: table.strongestEdges.map((edge) => ({ ...edge })),
      })),
    },
    currentSnapshot: snapshot,
    updatedAt: timestamp(),
  };
}

function presentCompanyIds(session: SessionState): string[] {
  return Object.entries(session.guestStatuses)
    .filter(([, status]) => status === "checked_in" || status === "late")
    .map(([companyId]) => companyId)
    .filter((companyId) => companyId in session.companyById && session.guestStatuses[companyId] !== "excluded");
}

function resolveSessionCompanyId(session: SessionState, identifier: string | number): string {
  const normalizedIdentifier = String(identifier).trim();

  if (normalizedIdentifier in session.companyById) {
    return normalizedIdentifier;
  }

  const lookupKey = normalizeLookupKey(normalizedIdentifier);
  const companyId = session.companyNameToId[lookupKey];

  if (companyId) {
    return companyId;
  }

  throw new Error(`Company identifier not found: ${identifier}`);
}

function cloneSession(session: SessionState): SessionState {
  return {
    ...session,
    guestStatuses: { ...session.guestStatuses },
    eventState: {
      checkedInCompanies: [...session.eventState.checkedInCompanies],
      waitingPool: [...session.eventState.waitingPool],
      draftTables: session.eventState.draftTables.map((table) => ({
        ...table,
        companies: [...table.companies],
        strongestEdges: table.strongestEdges.map((edge) => ({ ...edge })),
      })),
      lockedTables: session.eventState.lockedTables.map((table) => ({
        ...table,
        companies: [...table.companies],
        strongestEdges: table.strongestEdges.map((edge) => ({ ...edge })),
      })),
    },
    currentSnapshot: {
      ...session.currentSnapshot,
      checkedInCompanies: [...session.currentSnapshot.checkedInCompanies],
      tables: session.currentSnapshot.tables.map((table) => ({
        ...table,
        companies: [...table.companies],
        strongestEdges: table.strongestEdges.map((edge) => ({ ...edge })),
      })),
      waitingPool: [...session.currentSnapshot.waitingPool],
    },
    priorPairings: [...session.priorPairings],
    roundHistory: session.roundHistory.map((snapshot) => cloneSnapshot(snapshot)),
  };
}

function cloneSnapshot(snapshot: DashboardSnapshot): DashboardSnapshot {
  return {
    ...snapshot,
    checkedInCompanies: [...snapshot.checkedInCompanies],
    tables: snapshot.tables.map((table) => ({
      ...table,
      companies: [...table.companies],
      strongestEdges: table.strongestEdges.map((edge) => ({ ...edge })),
    })),
    waitingPool: [...snapshot.waitingPool],
  };
}

function emptySnapshot(): DashboardSnapshot {
  return {
    round: 1,
    generatedAt: timestamp(),
    mode: "draft",
    focus: "direct_revenue",
    checkedInCompanies: [],
    tables: [],
    waitingPool: [],
    excludedCount: 0,
    warningCount: 0,
  };
}