"use client";

import { useEffect, useEffectEvent, useState } from "react";

type CompanyListResponse = {
  items: Array<{
    id: string;
    companyId: string;
    companyName: string;
    status: "expected" | "checked_in" | "late" | "no_show" | "excluded";
    category: string;
    confidence: string;
  }>;
  total: number;
  counts: {
    expected: number;
    checkedIn: number;
    noShow: number;
    excluded: number;
  };
};

export default function CheckInPage() {
  const [searchQuery, setSearchQuery] = useState("");
  const [payload, setPayload] = useState<CompanyListResponse | null>(null);
  const [requestError, setRequestError] = useState<string | null>(null);
  const [isMutating, setIsMutating] = useState(false);

  const loadCompanies = useEffectEvent(async () => {
    try {
      const response = await fetch("/api/companies", { cache: "no-store" });

      if (!response.ok) {
        throw new Error("Nao foi possivel carregar as empresas.");
      }

      const nextPayload = (await response.json()) as CompanyListResponse;

      setPayload(nextPayload);
      setRequestError(null);
    } catch (reason) {
      setRequestError(reason instanceof Error ? reason.message : "Erro ao carregar as empresas.");
    }
  });

  useEffect(() => {
    void loadCompanies();
  }, [loadCompanies]);

  const filteredCompanies = (payload?.items ?? []).filter((company) =>
    company.companyName.toLowerCase().includes(searchQuery.trim().toLowerCase()),
  );

  const toggleCompany = async (companyId: string, checked: boolean) => {
    setPayload((currentPayload) => updateCompanyPayload(currentPayload, companyId, checked ? "checked_in" : "expected"));
    setIsMutating(true);

    try {
      const response = await fetch("/api/checkin", {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({ companyId, checked }),
      });

      if (!response.ok) {
        throw new Error("Nao foi possivel atualizar o check-in.");
      }

      const nextPayload = (await response.json()) as CompanyListResponse;

      setPayload(nextPayload);
      setRequestError(null);
    } catch (reason) {
      setRequestError(reason instanceof Error ? reason.message : "Erro ao atualizar o check-in.");
      void loadCompanies();
    } finally {
      setIsMutating(false);
    }
  };

  return (
    <main className="checkin-route">
      <section className="checkin-route__shell">
        <div className="checkin-route__toolbar">
          <header className="checkin-route__header">
            <div>
              <p className="checkin-route__eyebrow">Check-in</p>
              <h1 className="checkin-route__title">Check-in</h1>
            </div>

            <p className="checkin-route__count">{payload?.total ?? 0} empresas</p>
          </header>

          <label className="checkin-route__search-field">
            <span className="checkin-route__search-label">Buscar empresa</span>
            <input
              className="checkin-route__search-input"
              type="search"
              role="searchbox"
              aria-label="Buscar empresa"
              placeholder="Buscar por nome"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
            />
          </label>
        </div>

        {requestError ? <p className="checkin-route__count">{requestError}</p> : null}

        <ul className="checkin-route__list">
          {filteredCompanies.map((company) => {
            const isChecked = company.status === "checked_in" || company.status === "late";
            const statusLabel = company.status === "excluded" ? "Excluido" : company.status === "no_show" ? "Ausente" : isChecked ? "Confirmado" : "Pendente";

            return (
              <li key={company.companyId} className="checkin-route__item">
                <div className="checkin-route__company-block">
                  <span className="checkin-route__company">{company.companyName}</span>
                  <span className={`checkin-route__status ${isChecked ? "checkin-route__status--sim" : ""}`}>
                    {statusLabel}
                  </span>
                </div>

                <button
                  className={`checkin-route__checkbox ${isChecked ? "checkin-route__checkbox--checked" : ""}`}
                  type="button"
                  role="checkbox"
                  aria-checked={isChecked}
                  aria-label={`Confirmar ${company.companyName}`}
                  disabled={company.status === "excluded"}
                  onClick={() => void toggleCompany(company.companyId, !isChecked)}
                >
                  <span className="checkin-route__checkbox-mark" aria-hidden="true">
                    <CheckIcon />
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>
    </main>
  );
}

function CheckIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path d="M4.75 10.25L8.25 13.75L15.25 6.75" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" />
    </svg>
  );
}

function updateCompanyPayload(
  currentPayload: CompanyListResponse | null,
  companyId: string,
  nextStatus: CompanyListResponse["items"][number]["status"],
) {
  if (!currentPayload) {
    return currentPayload;
  }

  const items = currentPayload.items.map((company) =>
    company.companyId === companyId ? { ...company, status: nextStatus } : company,
  );

  return {
    ...currentPayload,
    items,
    counts: {
      expected: items.filter((company) => company.status === "expected").length,
      checkedIn: items.filter((company) => company.status === "checked_in" || company.status === "late").length,
      noShow: items.filter((company) => company.status === "no_show").length,
      excluded: items.filter((company) => company.status === "excluded").length,
    },
  };
}