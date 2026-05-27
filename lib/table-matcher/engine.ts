import { buildRoundState, pairingsForTable } from "@/lib/table-matcher/allocation";
import { normalizeCompanies, normalizeLookupKey } from "@/lib/table-matcher/normalization";
import { buildMatchArtifacts } from "@/lib/table-matcher/scoring";
import type { DashboardSnapshot, MatchArtifacts, NormalizedCompany, RawCompanyRecord, RoundsConfig, SnapshotTable } from "@/lib/table-matcher/types";

export const DEFAULT_ROUNDS_CONFIG: RoundsConfig = {
  totalRounds: 3,
  maxTables: 10,
  seatsPerTable: 6,
  minPartialTableSize: 3,
  minLockScore: 75,
};

export function mergeRoundsConfig(roundsConfig?: Partial<RoundsConfig>): RoundsConfig {
  return {
    ...DEFAULT_ROUNDS_CONFIG,
    ...roundsConfig,
  };
}

export function partitionCompanies(companies: NormalizedCompany[]) {
  const eligibleCompanies: NormalizedCompany[] = [];
  const excludedCompanies: NormalizedCompany[] = [];
  const warnings: string[] = [];

  for (const company of companies) {
    if (company.confidence === "low" && company.icp === "unknown") {
      excludedCompanies.push(company);
      warnings.push(`Excluded low-confidence company without ICP: ${company.companyName}`);
      continue;
    }

    eligibleCompanies.push(company);

    if (company.confidence === "low") {
      warnings.push(`Low-confidence profile kept with penalty: ${company.companyName}`);
    }
  }

  return { eligibleCompanies, excludedCompanies, warnings };
}

export function buildPreparedEvent(rawCompanies: RawCompanyRecord[], roundsConfig?: Partial<RoundsConfig>) {
  const mergedRoundsConfig = mergeRoundsConfig(roundsConfig);
  const normalizedCompanies = normalizeCompanies(rawCompanies);
  const { eligibleCompanies, excludedCompanies, warnings } = partitionCompanies(normalizedCompanies);
  const matchArtifacts = buildMatchArtifacts(eligibleCompanies);

  return {
    roundsConfig: mergedRoundsConfig,
    normalizedCompanies,
    eligibleCompanies,
    excludedCompanies,
    warnings,
    matchArtifacts,
  };
}

export function resolveCompanyId(companies: NormalizedCompany[], identifier: string | number): string {
  const normalizedIdentifier = String(identifier).trim();
  const idLookup = new Map(companies.map((company) => [company.companyId, company.companyId]));
  const nameLookup = new Map(companies.map((company) => [normalizeLookupKey(company.companyName), company.companyId]));

  if (idLookup.has(normalizedIdentifier)) {
    return idLookup.get(normalizedIdentifier)!;
  }

  const lookupKey = normalizeLookupKey(normalizedIdentifier);

  if (nameLookup.has(lookupKey)) {
    return nameLookup.get(lookupKey)!;
  }

  throw new Error(`Company identifier not found: ${identifier}`);
}

export function buildLiveSnapshot(options: {
  companies: NormalizedCompany[];
  excludedCompanies: NormalizedCompany[];
  warnings: string[];
  matchArtifacts: MatchArtifacts;
  checkedInIdentifiers: Array<string | number>;
  roundNumber?: number;
  roundsConfig: RoundsConfig;
  timeToRoundStartMinutes?: number;
  lockedTables?: SnapshotTable[];
  priorPairings?: Set<string>;
}): DashboardSnapshot {
  const {
    companies,
    excludedCompanies,
    warnings,
    matchArtifacts,
    checkedInIdentifiers,
    roundNumber = 1,
    roundsConfig,
    timeToRoundStartMinutes = 10,
    lockedTables = [],
    priorPairings = new Set<string>(),
  } = options;
  const checkedInCompanyIds = checkedInIdentifiers.map((identifier) => resolveCompanyId(companies, identifier));
  const state = buildRoundState({
    companies,
    matchArtifacts,
    checkedInCompanyIds,
    lockedTables,
    roundNumber,
    roundsConfig,
    timeToRoundStartMinutes,
    priorPairings,
    minLockScore: roundsConfig.minLockScore,
  });

  return {
    round: roundNumber,
    generatedAt: timestamp(),
    mode: state.lockedTables.length > 0 ? "locked" : "draft",
    focus: state.roundFocus,
    checkedInCompanies: checkedInCompanyIds,
    tables: [...state.lockedTables, ...state.draftTables],
    waitingPool: state.waitingPool,
    excludedCount: excludedCompanies.length,
    warningCount: warnings.length,
  };
}

export function priorPairingsFromSnapshots(roundHistory: DashboardSnapshot[]): Set<string> {
  const priorPairings = new Set<string>();

  for (const snapshot of roundHistory) {
    for (const table of snapshot.tables) {
      for (const pairing of pairingsForTable(table.companies)) {
        priorPairings.add(pairing);
      }
    }
  }

  return priorPairings;
}

export function timestamp(): string {
  return new Date().toISOString();
}