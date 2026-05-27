import type { MatchArtifacts, MatchEdge, NormalizedCompany } from "@/lib/table-matcher/types";

const STOPWORDS = new Set([
  "a",
  "as",
  "ao",
  "com",
  "da",
  "das",
  "de",
  "do",
  "dos",
  "e",
  "em",
  "no",
  "nos",
  "o",
  "os",
  "para",
  "por",
  "que",
  "se",
  "um",
  "uma",
  "their",
  "the",
  "and",
  "for",
]);

const RELATED_CATEGORY_TAGS: Record<string, Set<string>> = {
  tech: new Set(["software", "ia", "dados", "bi", "erp", "crm", "automacao", "logistica", "e-commerce"]),
  marketing: new Set(["marketing", "branding", "crm", "e-commerce", "midia", "empresas"]),
  juridico: new Set(["juridico", "contratos", "tributario", "licitacao"]),
  contabil: new Set(["contabilidade", "tributario", "financeiro"]),
  logistica: new Set(["logistica", "fulfillment", "wms", "transporte", "rastreamento"]),
  imobiliario: new Set(["imoveis", "arquitetura", "decor", "construcao"]),
  saude: new Set(["saude", "clinica", "hospital"]),
  industria: new Set(["industria", "engenharia", "manutencao", "quimica"]),
  varejo: new Set(["varejo", "e-commerce", "moda", "cosmeticos"]),
  financeiro: new Set(["credito", "seguros", "financeiro", "fintech", "empresas"]),
  educacao: new Set(["educacao", "treinamento", "cursos"]),
  associacao: new Set(["networking", "representatividade", "relacionamento", "empresas"]),
  hospitalidade: new Set(["hotelaria", "eventos", "hospitalidade"]),
};

export function buildMatchArtifacts(companies: NormalizedCompany[]): MatchArtifacts {
  const matchMatrix: MatchArtifacts["matchMatrix"] = {};
  const competitorMatrix: MatchArtifacts["competitorMatrix"] = {};

  for (const company of companies) {
    matchMatrix[company.companyId] = {};
    competitorMatrix[company.companyId] = {};
  }

  for (const provider of companies) {
    for (const buyer of companies) {
      if (provider.companyId === buyer.companyId) {
        continue;
      }

      const edge = scoreCompanyPair(provider, buyer);
      matchMatrix[provider.companyId][buyer.companyId] = edge;
      competitorMatrix[provider.companyId][buyer.companyId] = edge.forbidden;
    }
  }

  return { matchMatrix, competitorMatrix };
}

export function scoreCompanyPair(provider: NormalizedCompany, buyer: NormalizedCompany): MatchEdge {
  if (areCompetitors(provider, buyer)) {
    return {
      provider: provider.companyId,
      buyer: buyer.companyId,
      score: 0,
      type: "supplier_to_client",
      reason: "Concorrentes diretos com mesma categoria e oferta sobreposta.",
      forbidden: true,
      breakdown: {
        supplierBuyerFit: 0,
        painIntensity: 0,
        ticketPotential: 0,
        sectorComplementarity: 0,
        networkLeverage: 0,
        dataConfidence: 0,
        competitorPenalty: -100,
        repeatedTablePenalty: 0,
      },
    };
  }

  const targetTokens = new Set([...buyer.offerTags, ...buyer.buyerTags, buyer.category]);
  const providerTokens = new Set([...provider.offerTags, ...(RELATED_CATEGORY_TAGS[provider.category] ?? new Set<string>())]);
  const fitHits = [...providerTokens].filter((token) => token && targetTokens.has(token)).sort();

  const supplierBuyerFit = Math.min(35, 20 * fitHits.length + (categorySupportsBuyer(provider, buyer) ? 10 : 0));
  const painIntensity = Math.min(20, 8 * fitHits.length + (icpSupportsFit(provider, buyer) ? 8 : 0));
  const ticketPotential = Math.min(15, Math.trunc((provider.companySizeScore + buyer.companySizeScore) * 1.5));
  const sectorComplementarity = provider.category !== buyer.category ? 15 : 6;
  const networkLeverage = Math.min(10, Math.round((provider.strategicWeight + buyer.strategicWeight) / 20));
  const dataConfidence = confidencePoints(provider.confidence, buyer.confidence);

  let total = supplierBuyerFit + painIntensity + ticketPotential + sectorComplementarity + networkLeverage + dataConfidence;
  total = Math.max(0, Math.min(100, total));

  const reason = fitHits.length > 0
    ? `Fornecedor com aderencia operacional para ${buyer.companyName} via ${fitHits.join(", ")}.`
    : categorySupportsBuyer(provider, buyer)
      ? `Fornecedor complementar para a categoria ${buyer.category} de ${buyer.companyName}.`
      : `Aderencia comercial limitada entre ${provider.companyName} e ${buyer.companyName}.`;

  return {
    provider: provider.companyId,
    buyer: buyer.companyId,
    score: total,
    type: "supplier_to_client",
    reason,
    forbidden: false,
    breakdown: {
      supplierBuyerFit,
      painIntensity,
      ticketPotential,
      sectorComplementarity,
      networkLeverage,
      dataConfidence,
      competitorPenalty: 0,
      repeatedTablePenalty: 0,
    },
  };
}

function areCompetitors(companyA: NormalizedCompany, companyB: NormalizedCompany): boolean {
  if (companyA.category !== companyB.category) {
    return false;
  }

  const offerOverlap = companyA.offerTags.some((tag) => companyB.offerTags.includes(tag));
  const buyerOverlap = companyA.buyerTags.some((tag) => companyB.buyerTags.includes(tag));
  const icpOverlap = sharedIcpTerms(companyA.icp, companyB.icp);

  return offerOverlap && (buyerOverlap || icpOverlap >= 2);
}

function categorySupportsBuyer(provider: NormalizedCompany, buyer: NormalizedCompany): boolean {
  const providerCategoryTokens = RELATED_CATEGORY_TAGS[provider.category] ?? new Set<string>();
  const buyerTokens = new Set([...buyer.offerTags, ...buyer.buyerTags, buyer.category]);

  return [...providerCategoryTokens].some((token) => buyerTokens.has(token));
}

function icpSupportsFit(provider: NormalizedCompany, buyer: NormalizedCompany): boolean {
  const buyerIcp = buyer.icp.toLowerCase();

  return provider.offerTags.some((tag) => buyerIcp.includes(tag.toLowerCase())) || buyerIcp.includes(provider.category);
}

function sharedIcpTerms(icpA: string, icpB: string): number {
  const tokensA = tokenizeIcp(icpA);
  const tokensB = tokenizeIcp(icpB);

  return [...tokensA].filter((token) => tokensB.has(token)).length;
}

function tokenizeIcp(icp: string): Set<string> {
  return new Set(
    icp
      .toLowerCase()
      .replace(/[,\.]/g, " ")
      .split(/\s+/)
      .map((piece) => piece.trim())
      .filter((piece) => piece.length > 2 && !STOPWORDS.has(piece)),
  );
}

function confidencePoints(providerConfidence: string, buyerConfidence: string): number {
  if (providerConfidence === "high" && buyerConfidence === "high") {
    return 5;
  }

  if (providerConfidence === "low" || buyerConfidence === "low") {
    return 1;
  }

  return 3;
}