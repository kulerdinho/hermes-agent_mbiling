/**
 * Après l'entretien : la tête de l'agent « réfléchit » pendant quelques secondes et une liste se
 * coche à mesure que l'espace se met en place (mission notée, tâches créées, agents proposés), puis
 * l'agent laisse la main au tableau de bord.
 */
import { useEffect, useRef, useState } from "react";

import { accueilApi, type Mission } from "@/lib/accueil";

interface Ligne {
  texte: string;
  detail?: string;
}

const PAS_MS = 900;

export function MiseEnPlace({
  agent,
  photo,
  phrase,
  bouton,
  mission,
  passe,
  organisation = "",
  termine,
}: {
  agent: string;
  photo: string | null;
  phrase: string;
  bouton: string;
  mission: Mission | null;
  passe: boolean;
  organisation?: string;
  termine: () => void;
}) {
  const [lignes, setLignes] = useState<Ligne[]>([]);
  const [visibles, setVisibles] = useState(0);
  const [pret, setPret] = useState(false);
  const [erreur, setErreur] = useState("");
  const lance = useRef(false);

  useEffect(() => {
    if (lance.current) return;
    lance.current = true;
    const prevues: Ligne[] = [];
    if (mission) prevues.push({ texte: "Mission notée", detail: mission.mission });
    const fin = accueilApi
      .terminer(
        passe
          ? { passe: true, organisation }
          : { mission: mission?.mission ?? "", taches: mission?.taches ?? [], agents: mission?.agents ?? [], organisation },
      )
      .then((r) => {
        const suite = [...prevues];
        r.taches.forEach((t) => suite.push({ texte: "Première tâche préparée", detail: `${t} — en attente de votre accord` }));
        (mission?.agents ?? []).forEach((a) =>
          suite.push({ texte: `Agent proposé : ${a.nom}`, detail: `${a.role ? `${a.role} — ` : ""}à créer quand vous voudrez dans « Agents »` }),
        );
        suite.push({ texte: "Ouverture du tableau de bord" });
        setLignes(suite);
      })
      .catch((e: unknown) => {
        setErreur(e instanceof Error ? e.message : String(e));
        setLignes([...prevues, { texte: "Ouverture du tableau de bord" }]);
      });
    setLignes([...prevues, { texte: "Préparation de votre espace" }]);
    void fin;
  }, [mission, passe]);

  useEffect(() => {
    if (visibles >= lignes.length) {
      if (lignes.length && lignes[lignes.length - 1].texte === "Ouverture du tableau de bord") setPret(true);
      return;
    }
    const minuteur = setTimeout(() => setVisibles((v) => v + 1), visibles === 0 ? 1200 : PAS_MS);
    return () => clearTimeout(minuteur);
  }, [visibles, lignes]);

  const initiale = (agent.trim()[0] ?? "A").toUpperCase();
  return (
    <>
      <div className={`acc-pensee-tete${pret ? " finie" : ""}`}>{photo ? <img src={photo} alt="" /> : initiale}</div>
      <p className="acc-pensee">
        {phrase}
        {!pret && <span className="acc-points"><span>.</span><span>.</span><span>.</span></span>}
      </p>
      <ul className="acc-liste">
        {lignes.map((l, i) => (
          <li key={`${l.texte}-${i}`} style={{ opacity: i <= visibles ? 1 : 0.35 }}>
            <span className={i < visibles ? "ok" : i === visibles ? "encours" : "attente"}>
              {i < visibles ? "✓" : i === visibles ? "◌" : "○"}
            </span>
            <span>
              {l.texte}
              {l.detail && <><br /><small>{l.detail}</small></>}
            </span>
          </li>
        ))}
      </ul>
      {erreur && <p className="acc-erreur">{erreur}</p>}
      <div className="acc-actions">
        <button type="button" className="acc-btn" disabled={!pret} onClick={termine}>{bouton}</button>
      </div>
    </>
  );
}
