/**
 * « Ce qu'il sait de vous » (USER.md) et « Sa mémoire » (MEMORY.md) : un souvenir par ligne, à corriger,
 * ajouter ou retirer. Même format que l'outil mémoire du moteur (entrées séparées par « § »), même limite.
 */
import { useEffect, useState } from "react";
import { Plus, X } from "lucide-react";

import { SEPARATEUR_MEMOIRE, equipeApi, type Fichier } from "@/lib/equipe";
import { INFOS_FICHIERS } from "./EditeurFichier";

export function MemoireAgent({
  agent,
  cle,
  enregistre,
}: {
  agent: string;
  cle: "utilisateur" | "memoire";
  enregistre?: (f: Fichier) => void;
}) {
  const [fichier, setFichier] = useState<Fichier | null>(null);
  const [entrees, setEntrees] = useState<string[]>([]);
  const [erreur, setErreur] = useState("");
  const [envoi, setEnvoi] = useState(false);
  const info = INFOS_FICHIERS[cle];

  const decouper = (contenu: string) =>
    contenu
      .split(SEPARATEUR_MEMOIRE)
      .map((e) => e.trim())
      .filter(Boolean);

  useEffect(() => {
    let vivant = true;
    equipeApi
      .fichier(agent, cle)
      .then((f) => {
        if (!vivant) return;
        setFichier(f);
        setEntrees(decouper(f.contenu));
      })
      .catch((e: unknown) => vivant && setErreur(e instanceof Error ? e.message : String(e)));
    return () => {
      vivant = false;
    };
  }, [agent, cle]);

  const propres = entrees.map((e) => e.trim()).filter(Boolean);
  const total = propres.join(SEPARATEUR_MEMOIRE).length;
  const limite = fichier?.limite ?? 0;
  const modifie = fichier !== null && propres.join(SEPARATEUR_MEMOIRE) !== decouper(fichier.contenu).join(SEPARATEUR_MEMOIRE);

  const enregistrer = async () => {
    setEnvoi(true);
    setErreur("");
    try {
      const f = await equipeApi.ecrire(agent, cle, propres.join(SEPARATEUR_MEMOIRE));
      setFichier(f);
      setEntrees(decouper(f.contenu));
      enregistre?.(f);
    } catch (e) {
      setErreur(e instanceof Error ? e.message : String(e));
    } finally {
      setEnvoi(false);
    }
  };

  return (
    <div className="eq-editeur">
      <div className="eq-ed-haut">
        <b>
          {info.icone} {fichier?.titre ?? "…"}
        </b>
        <span style={{ color: "var(--eq-doux)" }}>{info.aide}</span>
      </div>
      <div className="eq-souvenirs" style={{ padding: 14 }}>
        {fichier === null && !erreur && <p style={{ color: "var(--eq-doux)" }}>Chargement…</p>}
        {fichier !== null && entrees.length === 0 && (
          <p style={{ color: "var(--eq-doux)", fontSize: 13 }}>Rien pour l'instant. Ajoutez ce qu'il doit savoir, une idée par ligne.</p>
        )}
        {entrees.map((e, i) => (
          <div className="eq-souvenir" key={i}>
            <textarea
              value={e}
              aria-label={`Souvenir ${i + 1}`}
              placeholder={info.exemple}
              onChange={(ev) => setEntrees((liste) => liste.map((x, j) => (j === i ? ev.target.value : x)))}
            />
            <button type="button" aria-label="Retirer" onClick={() => setEntrees((liste) => liste.filter((_, j) => j !== i))}>
              <X size={16} />
            </button>
          </div>
        ))}
        <button type="button" className="eq-bouton" style={{ justifySelf: "start" }} onClick={() => setEntrees((l) => [...l, ""])}>
          <Plus size={14} /> Ajouter
        </button>
      </div>
      <div className="eq-ed-bas">
        <span style={{ color: total > limite && limite > 0 ? "var(--eq-erreur)" : undefined }}>
          {total} / {limite || "…"} caractères · <code>{fichier?.fichier}</code>
        </span>
        <span className="espace" />
        {erreur && <span className="eq-erreur">{erreur}</span>}
        <button
          type="button"
          className="eq-bouton"
          disabled={!modifie || envoi}
          onClick={() => setEntrees(decouper(fichier?.contenu ?? ""))}
        >
          Annuler
        </button>
        <button
          type="button"
          className="eq-bouton-or"
          disabled={!modifie || envoi || (limite > 0 && total > limite)}
          onClick={() => void enregistrer()}
        >
          {envoi ? "…" : "Enregistrer"}
        </button>
      </div>
    </div>
  );
}
