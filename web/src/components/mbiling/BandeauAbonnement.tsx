import { useEffect, useState } from "react";
import { AlertTriangle, Info, X } from "lucide-react";

import { ouvrirParametres } from "./ParametresCompte";

/**
 * Bandeau d'abonnement (1b.2) : état de l'abonnement de l'organisation du compte connecté, servi par
 * l'orchestrateur du Cloud (`/mbiling/abonnement`). Le texte est réglé dans Management →
 * Abonnements ; vide = pas de bandeau. Hors du Cloud (pas d'orchestrateur), rien ne s'affiche.
 * Le bandeau d'essai se ferme pour la session ; celui d'un impayé reste.
 */

interface EtatAbonnement {
  etat: string;
  echeance: number | null;
  bandeau: string;
  bloque: boolean;
}

const CLE_FERME = "mbilingBandeauAbonnementFerme";
const RYTHME_MS = 10 * 60 * 1000;

export function BandeauAbonnement() {
  const [etat, setEtat] = useState<EtatAbonnement | null>(null);
  const [ferme, setFerme] = useState<string | null>(() => {
    try {
      return sessionStorage.getItem(CLE_FERME);
    } catch {
      return null;
    }
  });

  useEffect(() => {
    let actif = true;
    const lire = async () => {
      try {
        const rep = await fetch("/mbiling/abonnement", { credentials: "include", cache: "no-store" });
        if (!rep.ok) return;
        const corps = (await rep.json()) as EtatAbonnement;
        if (actif && typeof corps?.bandeau === "string") setEtat(corps);
      } catch {
        /* hors du Cloud ou réseau coupé : pas de bandeau */
      }
    };
    void lire();
    const minuteur = window.setInterval(() => void lire(), RYTHME_MS);
    return () => {
      actif = false;
      window.clearInterval(minuteur);
    };
  }, []);

  if (!etat || !etat.bandeau) return null;
  const cle = `${etat.etat}:${etat.bandeau}`;
  const refermable = etat.etat === "essai" || etat.etat === "actif";
  if (refermable && ferme === cle) return null;
  const grave = etat.etat !== "essai" && etat.etat !== "actif";

  const fermer = () => {
    setFerme(cle);
    try {
      sessionStorage.setItem(CLE_FERME, cle);
    } catch {
      /* stockage indisponible : fermé pour cette page seulement */
    }
  };

  return (
    <div
      role={grave ? "alert" : "status"}
      data-testid="bandeau-abonnement"
      className={`flex items-center gap-2 border-b px-4 py-1.5 text-xs ${
        grave
          ? "border-amber-500/40 bg-amber-500/10 text-amber-300"
          : "border-sky-500/30 bg-sky-500/10 text-sky-200"
      }`}
    >
      {grave ? <AlertTriangle className="h-3.5 w-3.5 shrink-0" /> : <Info className="h-3.5 w-3.5 shrink-0" />}
      <span className="min-w-0 flex-1">{etat.bandeau}</span>
      <button
        type="button"
        onClick={() => ouvrirParametres("facturation")}
        className="shrink-0 font-medium underline underline-offset-2 opacity-90 hover:opacity-100"
      >
        Mon abonnement
      </button>
      {refermable && (
        <button type="button" aria-label="Fermer" onClick={fermer} className="shrink-0 opacity-70 hover:opacity-100">
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}
