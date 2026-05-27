import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { within } from "@testing-library/react";

import CheckInPage from "@/app/checkin/page";

const initialCompaniesResponse = {
  items: [
    {
      id: "1",
      companyId: "325",
      companyName: "Associacao Comercial de Sorocaba",
      status: "expected",
      category: "associacao",
      confidence: "high",
    },
    {
      id: "2",
      companyId: "346",
      companyName: "WEKE",
      status: "checked_in",
      category: "tech",
      confidence: "high",
    },
    {
      id: "3",
      companyId: "temp:001:123log",
      companyName: "123Log",
      status: "expected",
      category: "logistica",
      confidence: "high",
    },
  ],
  total: 3,
  counts: {
    expected: 2,
    checkedIn: 1,
    noShow: 0,
    excluded: 0,
  },
};

const checkedCompaniesResponse = {
  ...initialCompaniesResponse,
  items: initialCompaniesResponse.items.map((company) =>
    company.companyId === "325" ? { ...company, status: "checked_in" } : company,
  ),
  counts: {
    expected: 1,
    checkedIn: 2,
    noShow: 0,
    excluded: 0,
  },
};

describe("CheckInPage", () => {
  beforeEach(() => {
    vi.spyOn(global, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);

      if (url.includes("/api/companies") && (!init || !init.method || init.method === "GET")) {
        return {
          ok: true,
          json: async () => initialCompaniesResponse,
        } as Response;
      }

      if (url.includes("/api/checkin") && init?.method === "POST") {
        const body = JSON.parse(String(init.body));

        return {
          ok: true,
          json: async () => (body.checked ? checkedCompaniesResponse : initialCompaniesResponse),
        } as Response;
      }

      throw new Error(`Unexpected fetch call: ${url}`);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders companies from the api with a single checkbox and fixed search field", async () => {
    const { container } = render(<CheckInPage />);

    expect(screen.getByRole("heading", { name: /check-in/i })).toBeInTheDocument();
    expect(await screen.findByText(/3 empresas/i)).toBeInTheDocument();
    expect(screen.getByRole("searchbox", { name: /buscar empresa/i })).toBeInTheDocument();
    expect(screen.getByText("Associacao Comercial de Sorocaba")).toBeInTheDocument();
    expect(screen.getByText("WEKE")).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getAllByRole("checkbox")).toHaveLength(3);
    expect(screen.getByRole("checkbox", { name: /confirmar Associacao Comercial de Sorocaba/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /marcar nao/i })).not.toBeInTheDocument();
    expect(container.querySelector(".checkin-route__toolbar")).toBeInTheDocument();
  });

  it("shows checked-in companies as confirmed and checked", async () => {
    render(<CheckInPage />);

    const checkedCheckbox = await screen.findByRole("checkbox", { name: /confirmar WEKE/i });
    const checkedCompanyItem = checkedCheckbox.closest("li");

    expect(checkedCompanyItem).not.toBeNull();
    expect(within(checkedCompanyItem as HTMLElement).getByText(/confirmado/i)).toBeInTheDocument();
    expect(checkedCheckbox).toBeChecked();
  });

  it("filters the company list by name", async () => {
    render(<CheckInPage />);

    await screen.findByText("WEKE");

    fireEvent.change(screen.getByRole("searchbox", { name: /buscar empresa/i }), {
      target: { value: "WEKE" },
    });

    expect(screen.getByText("WEKE")).toBeInTheDocument();
    expect(screen.queryByText("Associacao Comercial de Sorocaba")).not.toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
  });
});