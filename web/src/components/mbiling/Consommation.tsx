/**
 * Dashboard usage block: tokens per provider and per model (rings), then breakdown tables
 * per provider, per model and per agent (runs, input, output, total, cost, share).
 * Data: /api/analytics/models (models carry their provider), once per agent for the
 * per-agent table.
 */
import { useEffect, useMemo, useState } from "react";

import { api } from "@/lib/api";
import type { ModelsAnalyticsResponse, ProfileInfo } from "@/lib/api";
import { cn } from "@/lib/utils";

const COULEURS = ["#e3ad6a", "#60a5fa", "#34d399", "#c084fc", "#f472b6", "#2dd4bf", "#fb923c", "#a3e635"];
const PERIODES = [7, 30, 90] as const;

interface Ligne {
  nom: string;
  executions: number | null;
  entree: number;
  sortie: number;
  cout: number;
}

const total = (l: Ligne) => l.entree + l.sortie;

export function abrege(n: number): string {
  const f = (v: number, s: string) => `${v.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} ${s}`;
  if (n >= 1e9) return f(n / 1e9, "G");
  if (n >= 1e6) return f(n / 1e6, "M");
  if (n >= 1e3) return f(n / 1e3, "K");
  return n.toLocaleString("fr-FR");
}

function cout(v: number): string {
  return v > 0 ? `${v.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} $` : "—";
}

function Anneau({ titre, lignes }: { titre: string; lignes: Ligne[] }) {
  const somme = lignes.reduce((n, l) => n + total(l), 0);
  const r = 52;
  const circonference = 2 * Math.PI * r;
  let decalage = 0;
  return (
    <section className="mb-card flex flex-col p-5">
      <h2 className="mb-4 text-[14px] font-semibold text-foreground">{titre}</h2>
      {somme === 0 ? (
        <p className="py-6 text-sm text-muted-foreground">Aucune consommation sur la période.</p>
      ) : (
        <div className="flex flex-wrap items-center gap-6">
          <div className="relative h-36 w-36 shrink-0">
            <svg viewBox="0 0 128 128" className="h-full w-full -rotate-90" aria-hidden>
              <circle cx="64" cy="64" r={r} fill="none" stroke="var(--mb-raised)" strokeWidth="16" />
              {lignes.map((l, i) => {
                const part = total(l) / somme;
                const trait = part * circonference;
                const el = (
                  <circle
                    key={l.nom}
                    cx="64"
                    cy="64"
                    r={r}
                    fill="none"
                    stroke={COULEURS[i % COULEURS.length]}
                    strokeWidth="16"
                    strokeDasharray={`${trait} ${circonference - trait}`}
                    strokeDashoffset={-decalage}
                  />
                );
                decalage += trait;
                return el;
              })}
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-[11px] text-muted-foreground">Total</span>
              <span className="text-[17px] font-semibold text-foreground">{abrege(somme)}</span>
            </div>
          </div>
          <ul className="flex min-w-0 flex-1 flex-col gap-2">
            {lignes.map((l, i) => (
              <li key={l.nom} className="flex min-w-0 items-center gap-2.5 whitespace-nowrap text-[13px]" title={l.nom}>
                <span className="mb-dot" style={{ background: COULEURS[i % COULEURS.length] }} />
                <span className="min-w-0 flex-1 truncate text-foreground">{l.nom}</span>
                <span className="shrink-0 whitespace-nowrap font-medium tabular-nums text-foreground">{abrege(total(l))}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function Tableau({ titre, lignes, executions = true }: { titre: string; lignes: Ligne[]; executions?: boolean }) {
  const somme = lignes.reduce((n, l) => n + total(l), 0);
  // The cost column only shows when the server actually knows a cost (many providers report none).
  const avecCout = lignes.some((l) => l.cout > 0);
  return (
    <section className="mb-card p-5">
      <h2 className="mb-3 text-[14px] font-semibold text-foreground">{titre}</h2>
      {lignes.length === 0 ? (
        <p className="py-4 text-sm text-muted-foreground">Aucune consommation sur la période.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-[13px]">
            <thead>
              <tr className="border-b border-border text-xs text-muted-foreground">
                <th className="py-2.5 pr-3 text-left font-medium">Nom</th>
                {executions && <th className="px-3 text-right font-medium">Exécutions</th>}
                <th className="px-3 text-right font-medium">Entrée</th>
                <th className="px-3 text-right font-medium">Sortie</th>
                <th className="px-3 text-right font-medium">Total</th>
                {avecCout && <th className="px-3 text-right font-medium">Coût</th>}
                <th className="pl-3 text-right font-medium">Part</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {lignes.map((l, i) => {
                const part = somme ? (total(l) / somme) * 100 : 0;
                const couleur = COULEURS[i % COULEURS.length];
                return (
                  <tr key={l.nom} className="border-b border-border last:border-0">
                    <td className="py-2.5 pr-3">
                      <span className="flex items-center gap-2.5 font-medium text-foreground">
                        <span className="mb-dot" style={{ background: couleur }} />
                        <span className="truncate">{l.nom}</span>
                      </span>
                    </td>
                    {executions && <td className="px-3 text-right text-foreground">{l.executions == null ? "—" : l.executions.toLocaleString("fr-FR")}</td>}
                    <td className="px-3 text-right" style={{ color: "var(--mb-danger)" }}>{abrege(l.entree)}</td>
                    <td className="px-3 text-right" style={{ color: "var(--mb-ok)" }}>{abrege(l.sortie)}</td>
                    <td className="px-3 text-right font-semibold text-foreground">{abrege(total(l))}</td>
                    {avecCout && (
                      <td className="px-3 text-right" style={{ color: "var(--mb-accent-text)" }}>{cout(l.cout)}</td>
                    )}
                    <td className="pl-3">
                      <span className="flex items-center justify-end gap-2">
                        <span className="h-1.5 w-14 overflow-hidden rounded-full bg-raised">
                          <span className="block h-full rounded-full" style={{ width: `${part}%`, background: couleur }} />
                        </span>
                        <span className="w-12 text-right text-foreground">
                          {part.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} %
                        </span>
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function Consommation({ profils }: { profils: ProfileInfo[] }) {
  const [jours, setJours] = useState<(typeof PERIODES)[number]>(30);
  const [global, setGlobal] = useState<ModelsAnalyticsResponse | null>(null);
  const [parAgent, setParAgent] = useState<Ligne[]>([]);
  const [erreur, setErreur] = useState(false);
  const nomsAgents = profils.map((p) => p.name).join(",");

  useEffect(() => {
    let vivant = true;
    setErreur(false);
    api
      .getModelsAnalytics(jours, "default")
      .then((r) => vivant && setGlobal(r))
      .catch(() => vivant && setErreur(true));
    const agents = nomsAgents ? nomsAgents.split(",") : [];
    Promise.all(
      agents.map((nom) =>
        api
          .getModelsAnalytics(jours, nom)
          .then((r): Ligne => ({
            nom: nom === "default" ? "Agent principal" : profils.find((p) => p.name === nom)?.display_name || nom,
            executions: r.totals.total_api_calls,
            entree: r.totals.total_input,
            sortie: r.totals.total_output,
            cout: r.totals.total_actual_cost || r.totals.total_estimated_cost,
          }))
          .catch(() => null),
      ),
    ).then((lignes) => {
      if (vivant) setParAgent(lignes.filter((l): l is Ligne => l !== null && total(l) > 0).sort((a, b) => total(b) - total(a)));
    });
    return () => {
      vivant = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jours, nomsAgents]);

  const parModele = useMemo<Ligne[]>(
    () =>
      (global?.models ?? [])
        .map((m) => ({
          nom: m.model || "inconnu",
          executions: m.api_calls,
          entree: m.input_tokens,
          sortie: m.output_tokens,
          cout: m.actual_cost || m.estimated_cost,
        }))
        .sort((a, b) => total(b) - total(a)),
    [global],
  );

  const parFournisseur = useMemo<Ligne[]>(() => {
    const m = new Map<string, Ligne>();
    for (const x of global?.models ?? []) {
      const nom = x.provider || "inconnu";
      const l = m.get(nom) ?? { nom, executions: 0, entree: 0, sortie: 0, cout: 0 };
      l.executions = (l.executions ?? 0) + x.api_calls;
      l.entree += x.input_tokens;
      l.sortie += x.output_tokens;
      l.cout += x.actual_cost || x.estimated_cost;
      m.set(nom, l);
    }
    return [...m.values()].sort((a, b) => total(b) - total(a));
  }, [global]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-[16px] font-semibold text-foreground">Consommation</h2>
        <div className="flex gap-1 rounded-xl border border-border bg-card p-1" role="tablist" aria-label="Période">
          {PERIODES.map((p) => (
            <button
              key={p}
              type="button"
              role="tab"
              aria-selected={jours === p}
              onClick={() => setJours(p)}
              className={cn("mb-tab")}
            >
              {p} j
            </button>
          ))}
        </div>
      </div>
      {erreur ? (
        <p className="mb-card p-5 text-sm text-muted-foreground">La consommation n'a pas pu être chargée. Réessayez dans un instant.</p>
      ) : (
        <>
          <div className="grid gap-4 lg:grid-cols-2">
            <Anneau titre="Jetons par fournisseur" lignes={parFournisseur} />
            <Anneau titre="Jetons par modèle" lignes={parModele} />
          </div>
          <Tableau titre="Répartition par fournisseur" lignes={parFournisseur} />
          <Tableau titre="Répartition par modèle" lignes={parModele} />
          <Tableau titre="Consommation par agent" lignes={parAgent} executions={false} />
        </>
      )}
    </div>
  );
}
