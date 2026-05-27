import type { MatchArtifacts, NormalizedCompany, RoundFocus, RoundState, RoundsConfig, SnapshotTable } from "@/lib/table-matcher/types";

export function getActiveTableCount(
  checkedInCount: number,
  maxTables = 10,
  seatsPerTable = 6,
  minPartialTableSize = 3,
): number {
  if (checkedInCount < minPartialTableSize) {
    return 0;
  }

  const fullTables = Math.floor(checkedInCount / seatsPerTable);
  const remainder = checkedInCount % seatsPerTable;
  let activeTableCount = fullTables;

  if (remainder >= minPartialTableSize) {
    activeTableCount += 1;
  }

  return Math.min(maxTables, activeTableCount);
}

export function buildRoundState(options: {
  companies: NormalizedCompany[];
  matchArtifacts: MatchArtifacts;
  checkedInCompanyIds: string[];
  lockedTables: SnapshotTable[];
  roundNumber: number;
  roundsConfig: RoundsConfig;
  timeToRoundStartMinutes: number;
  priorPairings?: Set<string>;
  minLockScore?: number;
}): RoundState {
  const {
    companies,
    matchArtifacts,
    checkedInCompanyIds,
    lockedTables,
    roundNumber,
    roundsConfig,
    timeToRoundStartMinutes,
    priorPairings = new Set<string>(),
    minLockScore = 75,
  } = options;

  const companiesById = Object.fromEntries(companies.map((company) => [company.companyId, company]));
  const lockedTablesCopy = lockedTables.map((table) => ({ ...table, companies: [...table.companies], strongestEdges: [...table.strongestEdges] }));
  const lockedCompanyIds = new Set(lockedTablesCopy.flatMap((table) => table.companies));
  const activeTableCount = getActiveTableCount(
    checkedInCompanyIds.length,
    roundsConfig.maxTables,
    roundsConfig.seatsPerTable,
    roundsConfig.minPartialTableSize,
  );
  const draftTables: SnapshotTable[] = [];
  let availableIds = checkedInCompanyIds.filter((companyId) => !lockedCompanyIds.has(companyId) && companyId in companiesById);
  let tableNumber = lockedTablesCopy.length + 1;
  const roundFocus = roundFocusFor(roundNumber);

  while (availableIds.length > 0 && lockedTablesCopy.length + draftTables.length < activeTableCount) {
    const targetTableSize = targetTableSizeFor(availableIds.length, roundsConfig.seatsPerTable, roundsConfig.minPartialTableSize);

    if (targetTableSize === null) {
      break;
    }

    const tableCompanyIds = buildBestTable(availableIds, companiesById, matchArtifacts, targetTableSize, priorPairings, roundFocus);

    if (tableCompanyIds.length < targetTableSize) {
      break;
    }

    const table = materializeTable({
      tableCompanyIds,
      companiesById,
      matchArtifacts,
      roundNumber,
      tableNumber,
      priorPairings,
      roundFocus,
    });

    if (shouldLockTable(table, roundsConfig.seatsPerTable, roundsConfig.minPartialTableSize, timeToRoundStartMinutes, minLockScore)) {
      lockedTablesCopy.push(table);
    } else {
      draftTables.push(table);
    }

    const takenIds = new Set(tableCompanyIds);
    availableIds = availableIds.filter((companyId) => !takenIds.has(companyId));
    tableNumber += 1;
  }

  return {
    checkedInCompanies: checkedInCompanyIds,
    waitingPool: availableIds,
    draftTables,
    lockedTables: lockedTablesCopy,
    activeTableCount,
    roundNumber,
    roundFocus,
  };
}

export function roundFocusFor(roundNumber: number): RoundFocus {
  if (roundNumber === 1) {
    return "direct_revenue";
  }

  if (roundNumber === 2) {
    return "ecosystem_complementarity";
  }

  return "network_introductions";
}

export function pairKey(companyA: string, companyB: string): string {
  return [companyA, companyB].sort().join("::");
}

export function pairingsForTable(companyIds: string[]): Set<string> {
  const pairings = new Set<string>();

  for (let index = 0; index < companyIds.length; index += 1) {
    for (let innerIndex = index + 1; innerIndex < companyIds.length; innerIndex += 1) {
      pairings.add(pairKey(companyIds[index], companyIds[innerIndex]));
    }
  }

  return pairings;
}

function buildBestTable(
  availableIds: string[],
  companiesById: Record<string, NormalizedCompany>,
  matchArtifacts: MatchArtifacts,
  seatsPerTable: number,
  priorPairings: Set<string>,
  roundFocus: RoundFocus,
): string[] {
  const orderedIds = [...availableIds].sort(
    (left, right) => companiesById[right].strategicWeight - companiesById[left].strategicWeight,
  );
  const tableIds = [orderedIds[0]];
  const remaining = orderedIds.slice(1);

  while (remaining.length > 0 && tableIds.length < seatsPerTable) {
    let bestCandidate: string | null = null;
    let bestGain: number | null = null;

    for (const candidateId of remaining) {
      if (hasCompetitorConflict(candidateId, tableIds, matchArtifacts)) {
        continue;
      }

      const gain = candidateGain(candidateId, tableIds, companiesById, matchArtifacts, priorPairings, roundFocus);

      if (bestGain === null || gain > bestGain) {
        bestGain = gain;
        bestCandidate = candidateId;
      }
    }

    if (bestCandidate === null) {
      break;
    }

    tableIds.push(bestCandidate);
    remaining.splice(remaining.indexOf(bestCandidate), 1);
  }

  return tableIds;
}

function targetTableSizeFor(remainingCount: number, seatsPerTable: number, minPartialTableSize: number): number | null {
  if (remainingCount >= seatsPerTable) {
    return seatsPerTable;
  }

  if (remainingCount >= minPartialTableSize) {
    return remainingCount;
  }

  return null;
}

function candidateGain(
  candidateId: string,
  tableIds: string[],
  companiesById: Record<string, NormalizedCompany>,
  matchArtifacts: MatchArtifacts,
  priorPairings: Set<string>,
  roundFocus: RoundFocus,
): number {
  let gain = 0;
  const categories = new Set(tableIds.map((companyId) => companiesById[companyId].category));
  const candidateCategory = companiesById[candidateId].category;

  for (const seatedId of tableIds) {
    const pairScore = Math.max(
      matchArtifacts.matchMatrix[candidateId][seatedId].score,
      matchArtifacts.matchMatrix[seatedId][candidateId].score,
    );
    gain += pairScore;

    if (priorPairings.has(pairKey(candidateId, seatedId))) {
      gain -= 60;
    }
  }

  if (!categories.has(candidateCategory)) {
    gain += 15;
  }

  if (roundFocus === "direct_revenue") {
    gain += companiesById[candidateId].strategicWeight * 0.15;
  } else if (roundFocus === "ecosystem_complementarity") {
    gain += categories.has(candidateCategory) ? 0 : 20;
  } else {
    if (candidateCategory === "associacao") {
      gain += 35;
    }

    gain += companiesById[candidateId].strategicWeight * 0.1;
  }

  return gain;
}

function materializeTable(options: {
  tableCompanyIds: string[];
  companiesById: Record<string, NormalizedCompany>;
  matchArtifacts: MatchArtifacts;
  roundNumber: number;
  tableNumber: number;
  priorPairings: Set<string>;
  roundFocus: RoundFocus;
}): SnapshotTable {
  const { tableCompanyIds, companiesById, matchArtifacts, roundNumber, tableNumber, priorPairings, roundFocus } = options;
  const [tableScore, strongestEdges] = scoreTable(tableCompanyIds, companiesById, matchArtifacts, priorPairings);
  const categories = tableCompanyIds.map((companyId) => companiesById[companyId].category);

  return {
    tableNumber,
    round: roundNumber,
    seatsFilled: tableCompanyIds.length,
    companies: tableCompanyIds,
    tableScore,
    strongestEdges,
    explanation: buildExplanation(categories, roundFocus),
  };
}

function buildExplanation(categories: string[], roundFocus: RoundFocus): string {
  const uniqueCategories = [...new Set(categories.filter(Boolean))].sort();

  if (roundFocus === "network_introductions" || uniqueCategories.includes("associacao")) {
    return `Mesa orientada a networking e introducoes comerciais entre ${uniqueCategories.join(", ")}.`;
  }

  if (roundFocus === "ecosystem_complementarity") {
    return `Mesa focada em cadeia de valor e complementaridade entre ${uniqueCategories.join(", ")}.`;
  }

  return `Mesa focada em oportunidade comercial direta entre ${uniqueCategories.join(", ")}.`;
}

function hasCompetitorConflict(candidateId: string, tableIds: string[], matchArtifacts: MatchArtifacts): boolean {
  return tableIds.some(
    (seatedId) =>
      matchArtifacts.competitorMatrix[candidateId][seatedId] ||
      matchArtifacts.competitorMatrix[seatedId][candidateId],
  );
}

function scoreTable(
  tableCompanyIds: string[],
  companiesById: Record<string, NormalizedCompany>,
  matchArtifacts: MatchArtifacts,
  priorPairings: Set<string>,
): [number, SnapshotTable["strongestEdges"]] {
  const pairScores: number[] = [];
  const strongestEdges: SnapshotTable["strongestEdges"] = [];
  let usefulEdges = 0;
  let competitorPenalty = 0;
  let repetitionPenalty = 0;

  for (let index = 0; index < tableCompanyIds.length; index += 1) {
    for (let innerIndex = index + 1; innerIndex < tableCompanyIds.length; innerIndex += 1) {
      const companyA = tableCompanyIds[index];
      const companyB = tableCompanyIds[innerIndex];

      if (matchArtifacts.competitorMatrix[companyA][companyB] || matchArtifacts.competitorMatrix[companyB][companyA]) {
        competitorPenalty += 100;
        continue;
      }

      const edgeAB = matchArtifacts.matchMatrix[companyA][companyB];
      const edgeBA = matchArtifacts.matchMatrix[companyB][companyA];
      const bestEdge = edgeAB.score >= edgeBA.score ? edgeAB : edgeBA;
      let bestScore = bestEdge.score;

      if (priorPairings.has(pairKey(companyA, companyB))) {
        repetitionPenalty += 40;
        bestScore = Math.max(0, bestScore - 40);
      }

      pairScores.push(bestScore);
      strongestEdges.push({
        from: bestEdge.provider,
        to: bestEdge.buyer,
        score: bestScore,
        reason: bestEdge.reason,
      });

      if (bestScore >= 50) {
        usefulEdges += 1;
      }
    }
  }

  const possiblePairs = Math.max(1, (tableCompanyIds.length * (tableCompanyIds.length - 1)) / 2);
  const topEdgeCount = pairScores.length > 0 ? Math.min(Math.max(4, tableCompanyIds.length), pairScores.length) : 0;
  const topScores = [...pairScores].sort((left, right) => right - left).slice(0, topEdgeCount);
  const averageTopEdges = topEdgeCount > 0 ? topScores.reduce((sum, score) => sum + score, 0) / topEdgeCount : 0;
  const supplierBuyerDensity = (usefulEdges / possiblePairs) * 100;
  const categoryDiversity = (new Set(tableCompanyIds.map((companyId) => companiesById[companyId].category)).size / tableCompanyIds.length) * 100;
  const strategicWeightAvg = tableCompanyIds.reduce((sum, companyId) => sum + companiesById[companyId].strategicWeight, 0) / tableCompanyIds.length;
  const dataConfidenceAvg = tableCompanyIds.reduce((sum, companyId) => sum + confidenceScore(companiesById[companyId].confidence), 0) / tableCompanyIds.length;

  const tableScore =
    averageTopEdges * 0.45 +
    supplierBuyerDensity * 0.25 +
    categoryDiversity * 0.15 +
    strategicWeightAvg * 0.1 +
    dataConfidenceAvg * 0.05 -
    competitorPenalty -
    repetitionPenalty;

  return [
    Math.round(Math.max(0, Math.min(100, tableScore))),
    strongestEdges.sort((left, right) => right.score - left.score).slice(0, 4),
  ];
}

function confidenceScore(confidence: string): number {
  if (confidence === "high") {
    return 100;
  }

  if (confidence === "medium") {
    return 60;
  }

  return 20;
}

function shouldLockTable(
  table: SnapshotTable,
  seatsPerTable: number,
  minPartialTableSize: number,
  timeToRoundStartMinutes: number,
  minLockScore: number,
): boolean {
  if (timeToRoundStartMinutes > 5) {
    return false;
  }

  if (table.seatsFilled === seatsPerTable) {
    return table.tableScore >= minLockScore;
  }

  if (table.seatsFilled >= minPartialTableSize) {
    if (table.seatsFilled === seatsPerTable - 1) {
      return timeToRoundStartMinutes <= 2 && table.tableScore >= 50;
    }

    return table.tableScore >= 50;
  }

  return false;
}