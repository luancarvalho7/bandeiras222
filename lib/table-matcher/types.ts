export type RawCompanyRecord = {
  company_id: number | string | null;
  company_name: string | null;
  summary: string | null;
  icp: string | null;
};

export type CompanyConfidence = "high" | "medium" | "low";

export type GuestStatus = "expected" | "checked_in" | "late" | "no_show" | "excluded";

export type RoundFocus = "direct_revenue" | "ecosystem_complementarity" | "network_introductions";

export type MatchBreakdown = {
  supplierBuyerFit: number;
  painIntensity: number;
  ticketPotential: number;
  sectorComplementarity: number;
  networkLeverage: number;
  dataConfidence: number;
  competitorPenalty: number;
  repeatedTablePenalty: number;
};

export type MatchEdge = {
  provider: string;
  buyer: string;
  score: number;
  type: "supplier_to_client";
  reason: string;
  forbidden: boolean;
  breakdown: MatchBreakdown;
};

export type StrongestEdge = {
  from: string;
  to: string;
  score: number;
  reason: string;
};

export type NormalizedCompany = {
  companyId: string;
  sourceCompanyId: string | null;
  companyName: string;
  category: string;
  offerTags: string[];
  buyerTags: string[];
  icp: string;
  companySizeScore: number;
  strategicWeight: number;
  confidence: CompanyConfidence;
  duplicateGroupId: string;
  summary: string;
};

export type MatchArtifacts = {
  matchMatrix: Record<string, Record<string, MatchEdge>>;
  competitorMatrix: Record<string, Record<string, boolean>>;
};

export type SnapshotTable = {
  tableNumber: number;
  round: number;
  seatsFilled: number;
  companies: string[];
  tableScore: number;
  strongestEdges: StrongestEdge[];
  explanation: string;
};

export type SnapshotMode = "draft" | "locked";

export type DashboardSnapshot = {
  round: number;
  generatedAt: string;
  mode: SnapshotMode;
  focus: RoundFocus;
  checkedInCompanies: string[];
  tables: SnapshotTable[];
  waitingPool: string[];
  excludedCount: number;
  warningCount: number;
};

export type EventState = {
  checkedInCompanies: string[];
  waitingPool: string[];
  draftTables: SnapshotTable[];
  lockedTables: SnapshotTable[];
};

export type RoundState = {
  checkedInCompanies: string[];
  waitingPool: string[];
  draftTables: SnapshotTable[];
  lockedTables: SnapshotTable[];
  activeTableCount: number;
  roundNumber: number;
  roundFocus: RoundFocus;
};

export type RoundsConfig = {
  totalRounds: number;
  maxTables: number;
  seatsPerTable: number;
  minPartialTableSize: number;
  minLockScore: number;
};

export type SessionState = {
  rawCompanies: RawCompanyRecord[];
  roundsConfig: RoundsConfig;
  currentRound: number;
  guestStatuses: Record<string, GuestStatus>;
  eventState: EventState;
  currentSnapshot: DashboardSnapshot;
  priorPairings: string[];
  roundHistory: DashboardSnapshot[];
  createdAt: string;
  updatedAt: string;
  eligibleCompanies: NormalizedCompany[];
  excludedCompanies: NormalizedCompany[];
  warnings: string[];
  matchArtifacts: MatchArtifacts;
  companyById: Record<string, NormalizedCompany>;
  companyNameToId: Record<string, string>;
};