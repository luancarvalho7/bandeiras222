import { act, fireEvent, render, screen } from "@testing-library/react";

import Home from "@/app/page";

const dashboardResponse = {
  event: {
    id: "e0de147c-f944-4ec8-a1d2-7f0680b2b439",
    name: "Bandeiras Conecta",
    status: "live",
    currentRound: 2,
    totalRounds: 3,
    maxTables: 10,
    seatsPerTable: 6,
    minPartialTableSize: 3,
    minLockScore: 75,
  },
  snapshot: {
    round: 2,
    generatedAt: "2026-05-27T12:00:00.000Z",
    mode: "locked",
    focus: "ecosystem_complementarity",
    checkedInCompanies: ["325", "403", "temp:001:123log", "342", "346", "temp:002:obd-prime"],
    waitingPool: [],
    excludedCount: 1,
    warningCount: 0,
    tables: [
      {
        tableNumber: 1,
        round: 2,
        seatsFilled: 6,
        tableScore: 82,
        explanation: "Mesa focada em cadeia de valor e complementaridade entre associacao, financeiro, logistica, marketing, tech.",
        strongestEdges: [],
        companies: ["325", "403", "temp:001:123log", "342", "346", "temp:002:obd-prime"],
      },
    ],
  },
  counts: {
    expected: 37,
    checkedIn: 6,
    noShow: 0,
    excluded: 1,
  },
  companyLookup: {
    "325": "Associacao Comercial de Sorocaba",
    "403": "R3 Sistemas",
    "temp:001:123log": "123Log",
    "342": "Funmark Digital",
    "346": "WEKE",
    "temp:002:obd-prime": "OBD Prime",
  },
};

describe("Home", () => {
  beforeEach(() => {
    vi.spyOn(global, "fetch").mockResolvedValue({
      ok: true,
      json: async () => dashboardResponse,
    } as Response);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("starts a 6 minute timer and lets the user pause and reset it", () => {
    vi.useFakeTimers();

    render(<Home />);

    expect(screen.getByText("06:00")).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1000);
    });

    expect(screen.getByText("05:59")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /pausar timer/i }));

    act(() => {
      vi.advanceTimersByTime(2000);
    });

    expect(screen.getByText("05:59")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /reiniciar timer/i }));

    expect(screen.getByText("06:00")).toBeInTheDocument();
  });

  it("keeps the brand layout and renders tables from the dashboard api", async () => {
    const { container } = render(<Home />);

    expect(screen.getByRole("img", { name: /logo conecta negocios/i })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /logo bandeiras/i })).toBeInTheDocument();
    expect(screen.getByText(/powered by/i)).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /logo lionsoft/i })).toBeInTheDocument();
    expect(container.querySelector(".page-footer__signature")).toBeInTheDocument();
    expect(await screen.findByText("Associacao Comercial de Sorocaba")).toBeInTheDocument();
    expect(screen.getByText("123Log")).toBeInTheDocument();
    expect(screen.getByText(/6 check-ins/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Mesa \d+/i)).toHaveLength(1);
    expect(container.querySelectorAll(".rounds-nav__button svg")).toHaveLength(3);
    expect(screen.getByRole("button", { name: /rodada 2/i })).toHaveAttribute("aria-pressed", "true");
  });

  it("waits 6 seconds, scrolls slowly to the bottom, and then returns to the top", () => {
    vi.useFakeTimers();

    const scrollToMock = vi.fn();

    Object.defineProperty(window, "scrollTo", {
      configurable: true,
      writable: true,
      value: scrollToMock,
    });

    Object.defineProperty(document.documentElement, "scrollHeight", {
      configurable: true,
      value: 2400,
    });

    render(<Home />);

    act(() => {
      vi.advanceTimersByTime(5999);
    });

    expect(scrollToMock).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(17);
    });

    expect(scrollToMock).toHaveBeenCalled();
    expect(scrollToMock.mock.calls.at(-1)?.[1]).toBeGreaterThan(0);

    act(() => {
      vi.advanceTimersByTime(6000);
    });

    expect(scrollToMock.mock.calls.at(-1)?.[1]).toBeCloseTo(2400, 0);

    act(() => {
      vi.advanceTimersByTime(6000);
    });

    expect(scrollToMock.mock.calls.at(-1)?.[1]).toBe(0);
  });
});