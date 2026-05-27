import type { CompanyConfidence, NormalizedCompany, RawCompanyRecord } from "@/lib/table-matcher/types";

const CATEGORY_RULES: Record<string, string[]> = {
  contabil: ["contab", "fiscal", "tribut", "escritorio contabil"],
  juridico: ["advog", "jurid", "licit"],
  logistica: ["logist", "fulfillment", "wms", "transporte", "carga", "frota", "rastreamento", "telemetria"],
  marketing: ["marketing", "branding", "comunica", "publicidade", "design", "crm", "trafego", "grafica", "brindes", "prensa"],
  tech: ["software", "tecnolog", "ia", "inteligencia artificial", "dados", "bi", "erp", "automa", "sistemas", "marketplace", "e-commerce"],
  imobiliario: ["imobili", "arquitet", "decor", "construtor", "incorpor", "condomini", "obra"],
  saude: ["saude", "hospital", "clinica", "fisiot", "quiro", "medic", "paciente", "yoga"],
  industria: ["industr", "quimic", "manutencao", "engenharia", "concreto", "laboratorio"],
  varejo: ["loja", "boutique", "moda", "cosmet", "restaurante", "lanchonete", "seminov"],
  financeiro: ["credito", "banco", "seguro", "fintech", "capital de giro", "caixa", "patrimonial"],
  educacao: ["educa", "treinamento", "curso", "capacit", "etec", "fatec"],
  associacao: ["associacao", "instituto", "lide", "camara", "filantrop", "ong", "networking"],
  hospitalidade: ["hotel", "resort", "hosped", "cantina", "coworking"],
};

const OFFER_RULES: Record<string, string[]> = {
  contabilidade: ["contab", "fiscal", "tribut"],
  fulfillment: ["fulfillment"],
  logistica: ["logist", "transporte", "carga", "wms"],
  marketplace: ["marketplace"],
  "e-commerce": ["e-commerce", "lojista", "seller", "marketplace"],
  marketing: ["marketing", "branding", "comunica", "trafego", "crm", "design", "vendas"],
  juridico: ["advog", "jurid", "contrato", "licit"],
  software: ["software", "erp", "sistemas", "automa"],
  ia: ["ia", "inteligencia artificial", "dados", "bi"],
  saude: ["saude", "hospital", "clinica", "paciente", "fisiot"],
  imoveis: ["imobili", "imove", "arquitet", "decor", "construtor"],
  seguros: ["seguro", "apolice"],
  credito: ["credito", "capital de giro", "liquidez"],
  treinamento: ["treinamento", "curso", "capacit", "compliance"],
  networking: ["networking", "associativ", "representatividade", "lideres", "relacionamento"],
};

const BUYER_RULES: Record<string, string[]> = {
  "e-commerce": ["e-commerce", "marketplace", "seller", "lojista", "lojistas"],
  empresas: ["empresas", "empresarios", "negocios", "corporativo", "b2b", "industrias", "pmes", "distribuidores", "operadores"],
  industria: ["industr", "fabrica", "manufatura"],
  saude: ["hospital", "clinica", "saude"],
  varejo: ["varejo", "loja", "boutique", "comercio"],
  logistica: ["transportadora", "logistica", "armazem", "cd"],
  governo: ["setor publico", "licit", "governo", "b2g"],
};

const AMBIGUOUS_MARKERS = [
  "nao identificado",
  "nao informado",
  "nao foi possivel identificar",
  "nao ha informacoes",
  "nao foram encontrados",
  "nome generico",
  "denominacao generica",
  "muitas entidades",
  "multiplas entidades",
  "insufficient information",
  "unknown",
];

type RawGroup = RawCompanyRecord[];

export function normalizeCompanies(companiesRaw: RawCompanyRecord[]): NormalizedCompany[] {
  const deduped: NormalizedCompany[] = [];
  const groupedRecords = groupRawCompanies(companiesRaw);
  let tempIndex = 1;

  for (const groupRecords of groupedRecords) {
    const raw = mergeRawGroup(groupRecords);
    const companyName = canonicalName(raw.company_name);
    const sourceCompanyId = raw.company_id === null ? null : String(raw.company_id);
    const icp = normalizeIcp(raw.icp);
    const summary = normalizeText(raw.summary);
    const searchableText = [companyName, summary, icp].filter(Boolean).join(" ");
    const category = inferCategory(searchableText);
    const offerTags = extractTags(searchableText, OFFER_RULES);
    const buyerTags = extractTags(searchableText, BUYER_RULES);
    const confidence = inferConfidence(companyName, summary, icp);
    const companyId = sourceCompanyId ?? `temp:${String(tempIndex).padStart(3, "0")}:${slugify(companyName)}`;
    const duplicateGroupId = duplicateGroupIdFor(groupRecords, companyName, sourceCompanyId);

    deduped.push({
      companyId,
      sourceCompanyId,
      companyName,
      category,
      offerTags,
      buyerTags,
      icp,
      companySizeScore: estimateCompanySize(icp),
      strategicWeight: estimateStrategicWeight(category, icp, confidence),
      confidence,
      duplicateGroupId,
      summary,
    });

    if (sourceCompanyId === null) {
      tempIndex += 1;
    }
  }

  return deduped;
}

export function normalizeLookupKey(value: string | null | undefined): string {
  return normalizeText(value).toLowerCase().replace(/\s+/g, " ").trim();
}

function groupRawCompanies(companiesRaw: RawCompanyRecord[]): RawGroup[] {
  const groups: RawGroup[] = [];
  const aliasToGroup = new Map<string, number>();

  for (const raw of companiesRaw) {
    const companyName = canonicalName(raw.company_name);
    const aliasKeys = [`name:${slugify(companyName)}`];

    if (raw.company_id !== null) {
      aliasKeys.push(`id:${raw.company_id}`);
    }

    const matchedIndexes = [...new Set(aliasKeys.flatMap((key) => (aliasToGroup.has(key) ? [aliasToGroup.get(key)!] : [])))].sort((a, b) => a - b);

    if (matchedIndexes.length === 0) {
      groups.push([raw]);
      const groupIndex = groups.length - 1;

      for (const aliasKey of aliasKeys) {
        aliasToGroup.set(aliasKey, groupIndex);
      }

      continue;
    }

    const primaryIndex = matchedIndexes[0];
    groups[primaryIndex].push(raw);

    for (const aliasKey of aliasKeys) {
      aliasToGroup.set(aliasKey, primaryIndex);
    }

    for (const redundantIndex of [...matchedIndexes].slice(1).reverse()) {
      if (redundantIndex === primaryIndex || groups[redundantIndex].length === 0) {
        continue;
      }

      const redundantRecords = groups[redundantIndex];
      groups[primaryIndex].push(...redundantRecords);

      for (const redundantRaw of redundantRecords) {
        const redundantName = canonicalName(redundantRaw.company_name);
        const redundantAliases = [`name:${slugify(redundantName)}`];

        if (redundantRaw.company_id !== null) {
          redundantAliases.push(`id:${redundantRaw.company_id}`);
        }

        for (const redundantAlias of redundantAliases) {
          aliasToGroup.set(redundantAlias, primaryIndex);
        }
      }

      groups[redundantIndex] = [];
    }
  }

  return groups.filter((group) => group.length > 0);
}

function mergeRawGroup(groupRecords: RawGroup): RawCompanyRecord {
  const bestOverall = [...groupRecords].sort((left, right) => rawQualityScore(right) - rawQualityScore(left))[0];
  const bestIdRecord = [...groupRecords]
    .filter((record) => record.company_id !== null)
    .sort((left, right) => rawQualityScore(right) - rawQualityScore(left))[0];

  return {
    ...bestOverall,
    company_id: bestIdRecord?.company_id ?? bestOverall.company_id,
    company_name: bestField(groupRecords, "company_name"),
    summary: bestField(groupRecords, "summary"),
    icp: bestField(groupRecords, "icp"),
  };
}

function bestField(groupRecords: RawGroup, fieldName: keyof RawCompanyRecord): string | null {
  const candidates = groupRecords.filter((record) => normalizeText(record[fieldName] as string | null));

  if (candidates.length === 0) {
    return null;
  }

  const bestRecord = [...candidates].sort((left, right) => {
    const leftValue = normalizeText(left[fieldName] as string | null);
    const rightValue = normalizeText(right[fieldName] as string | null);

    if (rightValue.length !== leftValue.length) {
      return rightValue.length - leftValue.length;
    }

    return rawQualityScore(right) - rawQualityScore(left);
  })[0];

  return (bestRecord[fieldName] as string | null) ?? null;
}

function duplicateGroupIdFor(groupRecords: RawGroup, companyName: string, companyId: string | null): string {
  const hasNullIdRecord = groupRecords.some((record) => record.company_id === null);
  const distinctNonNullIds = new Set(groupRecords.flatMap((record) => (record.company_id === null ? [] : [String(record.company_id)])));

  if (companyId !== null && !hasNullIdRecord && distinctNonNullIds.size === 1) {
    return `id:${companyId}`;
  }

  return `name:${slugify(companyName)}`;
}

function rawQualityScore(raw: RawCompanyRecord): number {
  const companyName = normalizeText(raw.company_name);
  const summary = normalizeText(raw.summary);
  const icp = normalizeText(raw.icp);
  let score = 0;

  if (companyName) {
    score += 1;
  }

  if (raw.company_id !== null) {
    score += 1;
  }

  if (summary) {
    score += Math.min(4, Math.floor(summary.length / 40) + 1);
  }

  if (icp) {
    score += Math.min(5, Math.floor(icp.length / 35) + 2);
  }

  if (AMBIGUOUS_MARKERS.some((marker) => `${summary} ${icp}`.toLowerCase().includes(marker))) {
    score -= 5;
  }

  return score;
}

function canonicalName(companyName: string | null): string {
  const name = normalizeText(companyName);

  if (!name || name === "Nao informado") {
    return "Unidentified Company";
  }

  const collapsed = name.replace(/\s+/g, " ").trim();

  if (collapsed === collapsed.toUpperCase()) {
    return collapsed;
  }

  return collapsed;
}

function normalizeIcp(icp: string | null): string {
  const normalized = normalizeText(icp);
  return normalized || "unknown";
}

function normalizeText(value: string | null | undefined): string {
  if (value === null || value === undefined) {
    return "";
  }

  return String(value)
    .trim()
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "");
}

function slugify(value: string): string {
  const text = normalizeText(value).toLowerCase();
  const slug = text.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return slug || "company";
}

function inferCategory(searchableText: string): string {
  const lowered = searchableText.toLowerCase();
  let bestCategory = "associacao";
  let bestScore = 0;

  for (const [category, keywords] of Object.entries(CATEGORY_RULES)) {
    const score = keywords.filter((keyword) => keywordPresent(lowered, keyword)).length;

    if (score > bestScore) {
      bestCategory = category;
      bestScore = score;
    }
  }

  return bestCategory;
}

function extractTags(searchableText: string, rules: Record<string, string[]>): string[] {
  const lowered = searchableText.toLowerCase();

  return Object.entries(rules)
    .filter(([, keywords]) => keywords.some((keyword) => keywordPresent(lowered, keyword)))
    .map(([tag]) => tag);
}

function keywordPresent(text: string, keyword: string): boolean {
  const loweredKeyword = keyword.toLowerCase();
  const compactKeyword = loweredKeyword.replace(/\s+/g, "");

  if (compactKeyword.length <= 3) {
    const pattern = new RegExp(`(?<![a-z0-9])${escapeRegExp(loweredKeyword)}(?![a-z0-9])`);
    return pattern.test(text);
  }

  return text.includes(loweredKeyword);
}

function inferConfidence(companyName: string, summary: string, icp: string): CompanyConfidence {
  const loweredName = companyName.toLowerCase();
  const loweredSummary = summary.toLowerCase();
  const loweredIcp = icp.toLowerCase();

  if (companyName === "Unidentified Company" || loweredIcp === "unknown") {
    return "low";
  }

  if (AMBIGUOUS_MARKERS.some((marker) => loweredSummary.includes(marker) || loweredName.includes(marker) || loweredIcp.includes(marker))) {
    return "low";
  }

  return "high";
}

function estimateCompanySize(icp: string): number {
  const lowered = icp.toLowerCase();

  if (["multinacionais", "grandes", "large", "ceos", "middle-market"].some((token) => lowered.includes(token))) {
    return 5;
  }

  if (["medio", "mid-market", "small to medium", "pmes", "lojistas", "distribuidores", "operadores", "empresarios"].some((token) => lowered.includes(token))) {
    return 4;
  }

  if (["pequenas", "small", "empreendedores"].some((token) => lowered.includes(token))) {
    return 3;
  }

  if (lowered === "unknown") {
    return 1;
  }

  return 2;
}

function estimateStrategicWeight(category: string, icp: string, confidence: CompanyConfidence): number {
  let base = 60;

  if (["associacao", "financeiro", "logistica", "tech"].includes(category)) {
    base += 10;
  }

  if (["ceos", "lideres", "empresas", "empresarios", "corporativo", "industr", "hospitais", "lojistas", "marketplace", "operadores", "distribuidores"].some((token) => icp.toLowerCase().includes(token))) {
    base += 10;
  }

  if (confidence === "low") {
    base -= 20;
  }

  return Math.max(10, Math.min(100, base));
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}