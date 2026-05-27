import { checkIn, createSession } from "@/lib/table-matcher/session";

const rawCompanies = [
  {
    company_id: 325,
    company_name: "Associacao Comercial de Sorocaba",
    summary: "Entidade de networking e desenvolvimento empresarial regional.",
    icp: "Empresarios de diversos setores da economia.",
  },
  {
    company_id: 403,
    company_name: "R3 Sistemas",
    summary: "Software WMS para operadores logisticos.",
    icp: "Operadores logisticos e distribuidores que precisam de automacao.",
  },
  {
    company_id: null,
    company_name: "123Log",
    summary: "Fulfillment e logistica terceirizada para e-commerce.",
    icp: "E-commerces e sellers que precisam terceirizar logistica.",
  },
  {
    company_id: 342,
    company_name: "Funmark Digital",
    summary: "Consultoria de crescimento com marketing, CRM e vendas.",
    icp: "Empresas que precisam escalar receita com processos comerciais.",
  },
  {
    company_id: 346,
    company_name: "WEKE",
    summary: "Consultoria estrategica para e-commerce e marketplace.",
    icp: "Lojistas que precisam escalar vendas em grandes marketplaces.",
  },
  {
    company_id: null,
    company_name: "OBD Prime",
    summary: "Estruturacao de credito corporativo e capital de giro.",
    icp: "Empresas middle-market com necessidade de liquidez.",
  },
  {
    company_id: 277,
    company_name: "GC Gestao Contabil Empresarial",
    summary: "Contabilidade consultiva para PMEs.",
    icp: "PMEs que buscam contabilidade consultiva.",
  },
  {
    company_id: null,
    company_name: "Grupo Silva",
    summary: "Nome generico sem contexto setorial suficiente.",
    icp: null,
  },
];

describe("table matcher session", () => {
  it("reallocates using only present companies and locks a strong full table", () => {
    let session = createSession(rawCompanies, {
      totalRounds: 3,
      maxTables: 10,
      seatsPerTable: 6,
    });

    session = checkIn(session, "Associacao Comercial de Sorocaba", 8);
    session = checkIn(session, "R3 Sistemas", 8);
    session = checkIn(session, "123Log", 7);
    session = checkIn(session, "Funmark Digital", 6);
    session = checkIn(session, "WEKE", 5);
    session = checkIn(session, "OBD Prime", 4);

    expect(session.currentSnapshot.round).toBe(1);
    expect(session.currentSnapshot.mode).toBe("locked");
    expect(session.currentSnapshot.tables).toHaveLength(1);
    expect(session.currentSnapshot.waitingPool).toEqual([]);
    expect(session.currentSnapshot.checkedInCompanies).toEqual(
      expect.arrayContaining(["325", "403", "temp:001:123log", "342", "346", "temp:002:obd-prime"]),
    );

    const lockedTable = session.currentSnapshot.tables[0];

    expect(lockedTable.seatsFilled).toBe(6);
    expect(lockedTable.tableScore).toBeGreaterThanOrEqual(75);
    expect(lockedTable.companies).not.toContain("277");
    expect(JSON.stringify(session.currentSnapshot)).not.toContain("Grupo Silva");
  });
});