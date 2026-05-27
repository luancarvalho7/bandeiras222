export type EventTable = {
  id: number;
  companies: string[];
};

export type PartnerLogo = {
  name: string;
  src: string;
  width: number;
  height: number;
};

export const rounds = ["Rodada 1", "Rodada 2", "Rodada 3"] as const;

export const partnerLogos: PartnerLogo[] = [
  {
    name: "Conecta Negocios",
    src: "https://lionsoft.ia.br/assets/uploads/uploads/de91db1e-bb5a-4c83-b2c0-0455f1fb56bf.png",
    width: 228,
    height: 68,
  },
  {
    name: "Bandeiras",
    src: "https://lionsoft.ia.br/assets/uploads/uploads/7f0be161-28e8-4947-869c-87d3d2aafd9a.png",
    width: 300,
    height: 72,
  },
  {
    name: "Lionsoft",
    src: "https://lionsoftuploads.vercel.app/uploads/669672be-087e-4bed-a179-ef25a25d22be.png",
    width: 256,
    height: 72,
  },
];

export const eventTables: EventTable[] = [
  {
    id: 1,
    companies: [
      "Keller Williams (Real Estate)",
      "KW Ventures",
      "Bloombox360 (Cloud Infra)",
      "Fintech Payments",
      "Coliving Platform",
      "Workez AI (Recruitment AI)",
    ],
  },
  {
    id: 2,
    companies: ["RD Station", "Pipefy", "Conta Azul", "Bling", "Omie", "Tiny ERP"],
  },
  {
    id: 3,
    companies: ["Totvs", "Senior Sistemas", "Sankhya", "Linx", "Alterdata", "Fortes Tecnologia"],
  },
  {
    id: 4,
    companies: ["Google Cloud", "AWS", "Microsoft Azure", "Oracle Cloud", "IBM Cloud", "Red Hat"],
  },
  {
    id: 5,
    companies: ["Ambev Tech", "iFood", "Stone", "PagSeguro", "Cielo", "Mercado Pago"],
  },
  {
    id: 6,
    companies: ["Natura &Co", "L'Oréal", "Unilever", "Grupo Boticario", "Grupo DPSP", "Riachuelo"],
  },
  {
    id: 7,
    companies: ["Embraer", "WEG", "Siemens", "Bosch", "Eaton", "Schneider Electric"],
  },
  {
    id: 8,
    companies: ["Localiza&Co", "Raizen", "BRF", "JBS", "Marfrig", "Minerva Foods"],
  },
  {
    id: 9,
    companies: ["VTEX", "MadeiraMadeira", "Magazine Luiza", "B2W Digital", "Mercado Livre", "Shopee"],
  },
  {
    id: 10,
    companies: ["QI Tech", "PagBank", "Neon", "Nubank", "C6 Bank", "Banco Inter"],
  },
];

export const allCompanies = eventTables.flatMap((eventTable) => eventTable.companies);