"use client";

import Image from "next/image";
import { startTransition, useEffect, useEffectEvent, useState } from "react";

import { partnerLogos } from "@/app/event-data";

const timerDurationSeconds = 6 * 60;
const autoScrollDelayMs = 6000;
const autoScrollDurationMs = 6000;
const autoScrollStepMs = 16;

type DashboardResponse = {
  event: {
    currentRound: number;
    totalRounds: number;
    seatsPerTable: number;
  };
  snapshot: {
    mode: "draft" | "locked";
    checkedInCompanies: string[];
    waitingPool: string[];
    tables: Array<{
      tableNumber: number;
      seatsFilled: number;
      tableScore: number;
      explanation: string;
      companies: string[];
    }>;
  };
  counts: {
    checkedIn: number;
    excluded: number;
  };
  companyLookup: Record<string, string>;
};

export default function Home() {
  const [remainingSeconds, setRemainingSeconds] = useState(timerDurationSeconds);
  const [isTimerRunning, setIsTimerRunning] = useState(true);
  const [dashboard, setDashboard] = useState<DashboardResponse | null>(null);
  const [dashboardError, setDashboardError] = useState<string | null>(null);
  const [isAdvancingRound, setIsAdvancingRound] = useState(false);

  const heroLogos = partnerLogos.slice(0, 2);
  const poweredByLogo = partnerLogos[2];
  const rounds = buildRoundLabels(dashboard?.event.totalRounds ?? 3);

  const loadDashboard = useEffectEvent(async () => {
    try {
      const response = await fetch("/api/dashboard", { cache: "no-store" });

      if (!response.ok) {
        throw new Error("Nao foi possivel carregar o dashboard.");
      }

      const payload = (await response.json()) as DashboardResponse;

      startTransition(() => {
        setDashboard(payload);
        setDashboardError(null);
      });
    } catch (reason) {
      startTransition(() => {
        setDashboardError(reason instanceof Error ? reason.message : "Erro ao carregar o dashboard.");
      });
    }
  });

  useEffect(() => {
    if (!isTimerRunning) {
      return undefined;
    }

    const intervalId = window.setInterval(() => {
      setRemainingSeconds((currentSeconds) => {
        if (currentSeconds <= 1) {
          window.clearInterval(intervalId);
          setIsTimerRunning(false);

          return 0;
        }

        return currentSeconds - 1;
      });
    }, 1000);

    return () => window.clearInterval(intervalId);
  }, [isTimerRunning]);

  useEffect(() => {
    const timeoutIds: number[] = [];
    const intervalIds: number[] = [];

    const applyScrollPosition = (nextTop: number) => {
      document.documentElement.scrollTop = nextTop;
      document.body.scrollTop = nextTop;
      window.scrollTo(0, nextTop);
    };

    const animateScroll = (startTop: number, targetTop: number, onComplete?: () => void) => {
      const totalSteps = Math.max(1, Math.ceil(autoScrollDurationMs / autoScrollStepMs));
      let currentStep = 0;

      const intervalId = window.setInterval(() => {
        currentStep += 1;

        const progress = Math.min(currentStep / totalSteps, 1);
        const easedProgress = easeInOutSine(progress);
        const nextTop = startTop + (targetTop - startTop) * easedProgress;

        applyScrollPosition(nextTop);

        if (progress === 1) {
          window.clearInterval(intervalId);

          if (onComplete) {
            const nextTimeoutId = window.setTimeout(onComplete, autoScrollStepMs);
            timeoutIds.push(nextTimeoutId);
          }
        }
      }, autoScrollStepMs);

      intervalIds.push(intervalId);
    };

    const startAutoScrollTimeoutId = window.setTimeout(() => {
      const finalScrollTop = document.documentElement.scrollHeight;

      animateScroll(0, finalScrollTop, () => {
        animateScroll(finalScrollTop, 0);
      });
    }, autoScrollDelayMs);

    timeoutIds.push(startAutoScrollTimeoutId);

    return () => {
      timeoutIds.forEach((timeoutId) => window.clearTimeout(timeoutId));
      intervalIds.forEach((intervalId) => window.clearInterval(intervalId));
    };
  }, []);

  useEffect(() => {
    void loadDashboard();

    const intervalId = window.setInterval(() => {
      void loadDashboard();
    }, 2000);

    return () => window.clearInterval(intervalId);
  }, [loadDashboard]);

  const timerLabel = formatRemainingTime(remainingSeconds);
  const timerStatusLabel = remainingSeconds === 0 ? "Troca de mesa" : isTimerRunning ? "Rodada em andamento" : "Timer pausado";

  const resetTimer = () => {
    setRemainingSeconds(timerDurationSeconds);
    setIsTimerRunning(true);
  };

  const advanceRound = async () => {
    setIsAdvancingRound(true);

    try {
      const response = await fetch("/api/advance-round", {
        method: "POST",
      });

      if (!response.ok) {
        throw new Error("Nao foi possivel avancar a rodada.");
      }

      const payload = (await response.json()) as DashboardResponse;

      startTransition(() => {
        setDashboard(payload);
        setDashboardError(null);
      });
    } catch (reason) {
      startTransition(() => {
        setDashboardError(reason instanceof Error ? reason.message : "Erro ao avancar a rodada.");
      });
    } finally {
      setIsAdvancingRound(false);
    }
  };

  const eventTables = dashboard?.snapshot.tables ?? [];
  const checkedInCount = dashboard?.counts.checkedIn ?? 0;
  const waitingPoolCount = dashboard?.snapshot.waitingPool.length ?? 0;
  const companyLookup = dashboard?.companyLookup ?? {};
  const currentRound = dashboard?.event.currentRound ?? 1;

  return (
    <main className="dashboard-shell">
      <section className="timer-panel" aria-label="Temporizador da rodada">
        <p className="timer-panel__badge">{timerStatusLabel}</p>
        <p className="timer-panel__value" aria-live="polite">
          {timerLabel}
        </p>

        <div className="timer-panel__actions">
          <button
            className="timer-panel__button"
            type="button"
            aria-label={isTimerRunning ? "Pausar timer" : "Retomar timer"}
            onClick={() => setIsTimerRunning((currentValue) => !currentValue)}
            disabled={remainingSeconds === 0}
          >
            {isTimerRunning ? "Pausar timer" : "Retomar timer"}
          </button>

          <button
            className="timer-panel__button timer-panel__button--secondary"
            type="button"
            aria-label="Reiniciar timer"
            onClick={resetTimer}
          >
            Reiniciar timer
          </button>

          <button
            className="timer-panel__button timer-panel__button--secondary"
            type="button"
            aria-label="Avancar rodada"
            onClick={() => void advanceRound()}
            disabled={isAdvancingRound}
          >
            {isAdvancingRound ? "Avancando..." : "Avancar rodada"}
          </button>
        </div>
      </section>

      <header className="hero">
        <div className="hero__content">
          <div className="hero__row hero__row--top">
            <div className="brand-strip" aria-label="Marcas principais do evento">
              {heroLogos.map((logo) => (
                <article key={logo.name} className="brand-strip__logo">
                  <Image
                    className="brand-strip__image"
                    src={logo.src}
                    alt={`Logo ${logo.name}`}
                    width={logo.width}
                    height={logo.height}
                    unoptimized
                  />
                </article>
              ))}
            </div>
          </div>

          <div className="hero__row hero__row--bottom">
            <nav className="rounds-nav" aria-label="Rodadas do evento">
              {rounds.map((round, index) => (
                <button
                  key={round}
                  className={`rounds-nav__button ${index + 1 === currentRound ? "rounds-nav__button--active" : ""}`}
                  type="button"
                  aria-pressed={index + 1 === currentRound}
                >
                  <span className="rounds-nav__icon" aria-hidden="true">
                    <PlayIcon />
                  </span>
                  <span>{round}</span>
                </button>
              ))}
            </nav>
          </div>
        </div>
      </header>

      <section className="dashboard-content">
        <section className="tables-panel" aria-labelledby="tables-heading">
          <div className="section-heading">
            <p className="section-heading__eyebrow">Operacao do evento</p>
            <h2 id="tables-heading" className="section-heading__title">
              Mesas do evento
            </h2>
            <p className="table-card__meta">{checkedInCount} check-ins · {waitingPoolCount} na fila</p>
          </div>

          {dashboardError ? <p className="table-card__meta">{dashboardError}</p> : null}

          <div className="tables-grid" aria-label="Mesas do evento">
            {eventTables.map((eventTable, tableIndex) => (
              <article
                key={eventTable.tableNumber}
                className="table-card"
                style={{ animationDelay: `${tableIndex * 45}ms` }}
              >
                <div className="table-card__header">
                  <div className="table-card__heading">
                    <span className="table-card__icon" aria-hidden="true">
                      <TableIcon />
                    </span>

                    <div>
                      <h3 className="table-card__title">Mesa {eventTable.tableNumber}</h3>
                      <p className="table-card__meta">{eventTable.seatsFilled}/{dashboard?.event.seatsPerTable ?? 6} lugares</p>
                    </div>
                  </div>

                  <span className="table-card__badge">{dashboard?.snapshot.mode === "locked" ? "Travada" : "Rascunho"}</span>
                </div>

                <div className="table-card__separator" />

                <ol className="table-card__list">
                  {eventTable.companies.map((companyId, companyIndex) => (
                    <li key={companyId} className="table-card__item">
                      <span className="table-card__index" aria-hidden="true">
                        {companyIndex + 1}
                      </span>
                      <span className="table-card__company">{companyLookup[companyId] ?? companyId}</span>
                    </li>
                  ))}
                </ol>
              </article>
            ))}

            {eventTables.length === 0 && !dashboardError ? (
              <article className="table-card">
                <div className="table-card__header">
                  <div className="table-card__heading">
                    <span className="table-card__icon" aria-hidden="true">
                      <TableIcon />
                    </span>

                    <div>
                      <h3 className="table-card__title">Aguardando check-ins</h3>
                      <p className="table-card__meta">As mesas aparecem conforme a presenca confirmada.</p>
                    </div>
                  </div>
                </div>
              </article>
            ) : null}
          </div>
        </section>
      </section>

      <footer className="page-footer">
        <div className="page-footer__signature">
          <span className="page-footer__label">Powered by</span>
          <Image
            className="page-footer__logo"
            src={poweredByLogo.src}
            alt={`Logo ${poweredByLogo.name}`}
            width={poweredByLogo.width}
            height={poweredByLogo.height}
            unoptimized
          />
        </div>
      </footer>
    </main>
  );
}

function formatRemainingTime(totalSeconds: number) {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;

  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function easeInOutSine(progress: number) {
  return -(Math.cos(Math.PI * progress) - 1) / 2;
}

function buildRoundLabels(totalRounds: number) {
  return Array.from({ length: totalRounds }, (_, index) => `Rodada ${index + 1}`);
}

function TableIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path d="M7 10.25C8.24264 10.25 9.25 9.24264 9.25 8C9.25 6.75736 8.24264 5.75 7 5.75C5.75736 5.75 4.75 6.75736 4.75 8C4.75 9.24264 5.75736 10.25 7 10.25Z" stroke="currentColor" strokeWidth="1.5" />
      <path d="M17 10.25C18.2426 10.25 19.25 9.24264 19.25 8C19.25 6.75736 18.2426 5.75 17 5.75C15.7574 5.75 14.75 6.75736 14.75 8C14.75 9.24264 15.7574 10.25 17 10.25Z" stroke="currentColor" strokeWidth="1.5" />
      <path d="M8.5 14H15.5M12 11.75V17.75M5.5 18.25V14.5C5.5 13.6716 6.17157 13 7 13H8.5M18.5 18.25V14.5C18.5 13.6716 17.8284 13 17 13H15.5" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" />
    </svg>
  );
}

function PlayIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path d="M6 4.75V15.25L14.75 10L6 4.75Z" fill="currentColor" />
    </svg>
  );
}
