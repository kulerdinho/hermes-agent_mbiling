/**
 * Éditeur d'un fichier de l'agent (Identité, Personnalité, Règles de travail…) : modes Écrire, Aperçu
 * et Fichier brut, compteur, « Remettre le modèle Mbiling », Annuler / Enregistrer sur une ligne.
 */
import { useEffect, useState } from "react";

import { Markdown } from "@/components/Markdown";
import { equipeApi, type CleFichier, type Fichier } from "@/lib/equipe";

type Mode = "ecrire" | "apercu" | "brut";

export const INFOS_FICHIERS: Record<CleFichier, { icone: string; aide: string; exemple: string }> = {
  identite: {
    icone: "🪪",
    aide: "Son nom, son rôle, à qui il rend compte et sa façon de se présenter.",
    exemple: "Tu t'appelles…, ton rôle est…, tu te présentes en une phrase…",
  },
  ame: {
    icone: "✨",
    aide: "Comment il pense, parle et décide. Il le relit au début de chaque conversation.",
    exemple: "Ce qu'il doit faire, comment travailler, ce qu'il ne doit jamais faire…",
  },
  regles: {
    icone: "🤝",
    aide: "Comment il travaille avec l'équipe : qui fait quoi, quand demander votre accord.",
    exemple: "- Demande mon accord avant toute dépense…",
  },
  outils: {
    icone: "🧰",
    aide: "Notes sur ses outils et accès : comptes, dossiers, habitudes à respecter.",
    exemple: "- Les devis sont dans le dossier Clients/Devis…",
  },
  utilisateur: {
    icone: "👤",
    aide: "Ce qu'il sait de vous : nom, préférences, façon de travailler. Il l'apprend aussi en discutant.",
    exemple: "Kule préfère des réponses courtes, en français.",
  },
  memoire: {
    icone: "🧠",
    aide: "Ce qu'il a retenu de votre organisation : clients, outils, décisions.",
    exemple: "Le client principal est…",
  },
  routine: {
    icone: "💓",
    aide: "Ce qu'il relit et fait à intervalle régulier.",
    exemple: "- Regarde les tâches en retard et relance l'agent concerné.",
  },
  demarrage: {
    icone: "🚀",
    aide: "Ce qu'il fait quand votre espace redémarre (après une mise à jour).",
    exemple: "- Vérifie que les tâches en cours ont repris.",
  },
  premiere_rencontre: {
    icone: "👋",
    aide: "Ce qu'il fait lors de sa toute première conversation, une seule fois.",
    exemple: "Présente-toi et demande par quoi commencer.",
  },
};

function quand(horodatage: number | null): string {
  if (!horodatage) return "Jamais enregistré";
  const minutes = Math.round((Date.now() / 1000 - horodatage) / 60);
  if (minutes < 1) return "Enregistré à l'instant";
  if (minutes < 60) return `Enregistré il y a ${minutes} min`;
  return `Enregistré le ${new Date(horodatage * 1000).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}`;
}

export function EditeurFichier({
  agent,
  cle,
  enregistre,
}: {
  agent: string;
  cle: CleFichier;
  enregistre?: (f: Fichier) => void;
}) {
  const [fichier, setFichier] = useState<Fichier | null>(null);
  const [texte, setTexte] = useState("");
  const [mode, setMode] = useState<Mode>("ecrire");
  const [erreur, setErreur] = useState("");
  const [envoi, setEnvoi] = useState(false);
  const info = INFOS_FICHIERS[cle];

  useEffect(() => {
    let vivant = true;
    setFichier(null);
    setErreur("");
    equipeApi
      .fichier(agent, cle)
      .then((f) => {
        if (!vivant) return;
        setFichier(f);
        setTexte(f.contenu);
      })
      .catch((e: unknown) => vivant && setErreur(e instanceof Error ? e.message : String(e)));
    return () => {
      vivant = false;
    };
  }, [agent, cle]);

  const modifie = fichier !== null && texte !== fichier.contenu;

  const enregistrer = async () => {
    setEnvoi(true);
    setErreur("");
    try {
      const f = await equipeApi.ecrire(agent, cle, texte);
      setFichier(f);
      setTexte(f.contenu);
      enregistre?.(f);
    } catch (e) {
      setErreur(e instanceof Error ? e.message : String(e));
    } finally {
      setEnvoi(false);
    }
  };

  const remettreModele = async () => {
    setErreur("");
    try {
      const m = await equipeApi.modele(agent, cle);
      if (m.contenu) setTexte(m.contenu);
    } catch (e) {
      setErreur(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="eq-editeur">
      <div className="eq-ed-haut">
        <b>
          {info.icone} {fichier?.titre ?? "…"}
        </b>
        <span className="eq-modes" role="group" aria-label="Affichage">
          {(
            [
              ["ecrire", "Écrire"],
              ["apercu", "Aperçu"],
              ["brut", "Fichier brut"],
            ] as Array<[Mode, string]>
          ).map(([m, libelle]) => (
            <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)}>
              {libelle}
            </button>
          ))}
        </span>
        {fichier?.modele && (
          <button type="button" className="lien-or" onClick={() => void remettreModele()}>
            ✦ Remettre le modèle Mbiling
          </button>
        )}
      </div>
      {fichier === null && !erreur ? (
        <p className="eq-apercu" style={{ color: "var(--eq-doux)" }}>
          Chargement…
        </p>
      ) : mode === "apercu" ? (
        <div className="eq-apercu">
          {texte.trim() ? <Markdown content={texte} /> : <p style={{ color: "var(--eq-doux)" }}>Rien d'écrit pour l'instant.</p>}
        </div>
      ) : (
        <textarea
          className={`eq-zone${mode === "brut" ? " brut" : ""}`}
          value={texte}
          spellCheck={mode === "ecrire"}
          placeholder={info.exemple}
          aria-label={fichier?.titre ?? "Contenu"}
          onChange={(e) => setTexte(e.target.value)}
        />
      )}
      <div className="eq-ed-bas">
        <span>
          {quand(fichier?.modifie_le ?? null)} · {texte.trim().length} / {fichier?.limite ?? "…"} caractères ·{" "}
          <code>{fichier?.fichier}</code>
        </span>
        <span className="espace" />
        {erreur && <span className="eq-erreur">{erreur}</span>}
        <button type="button" className="eq-bouton" disabled={!modifie || envoi} onClick={() => setTexte(fichier?.contenu ?? "")}>
          Annuler
        </button>
        <button type="button" className="eq-bouton-or" disabled={!modifie || envoi} onClick={() => void enregistrer()}>
          {envoi ? "…" : "Enregistrer"}
        </button>
      </div>
    </div>
  );
}
