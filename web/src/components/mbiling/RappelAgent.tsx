/**
 * Après l'accueil : un rappel qui clignote sur le tableau de bord tant que l'utilisateur n'a pas
 * ouvert la fiche de son agent principal (page Agents → « Modifier l'agent »). Textes et
 * activation réglés dans Management (Premiers pas → « Après l'accueil »).
 */
import { useNavigate } from "react-router";

import { remplir, useGardeAccueil } from "@/lib/accueil";
import "./rappel-agent.css";

export function RappelAgent() {
  const garde = useGardeAccueil();
  const navigate = useNavigate();
  if (!garde.rappel) return null;
  const valeurs = { agent: garde.agent || "votre agent" };
  const t = garde.textes;
  return (
    <aside className="rappel-agent" role="status" aria-live="polite">
      <span className="rappel-agent-point" aria-hidden />
      <div className="min-w-0">
        <p className="rappel-agent-titre">{remplir(t.rappel_titre || "Complétez votre agent principal", valeurs)}</p>
        <p className="rappel-agent-texte">{remplir(t.rappel_texte || "", valeurs)}</p>
        <button type="button" className="rappel-agent-bouton" onClick={() => navigate("/profiles/default?onglet=qui")}>
          {remplir(t.rappel_bouton || "Compléter {agent} →", valeurs)}
        </button>
      </div>
    </aside>
  );
}
