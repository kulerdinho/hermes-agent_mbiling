/**
 * Carte « Installer ? » : une fonction demandée par l'utilisateur a besoin d'une extension absente
 * (le moteur l'a notée au lieu de l'installer en silence). L'utilisateur installe ou refuse ; un refus
 * est retenu par l'espace. Pendant l'installation, la carte suit son avancement ; ensuite l'espace
 * redémarre de lui-même quelques secondes pour charger l'extension.
 */
import { useCallback, useEffect, useRef, useState } from "react";

import { apiExtensions, type Extension } from "@/lib/extensions";
import "./proposition-extensions.css";

/** Rythme des nouvelles demandes, et pendant une installation. */
const RYTHME_MS = 20_000;
const RYTHME_INSTALLATION_MS = 3_000;

export function PropositionExtensions() {
  const [extensions, setExtensions] = useState<Extension[]>([]);
  // Installations lancées depuis cette page : leur fin (réussie ou non) reste affichée.
  const [suivies, setSuivies] = useState<string[]>([]);
  const [masquees, setMasquees] = useState<string[]>([]);
  const [occupe, setOccupe] = useState<string | null>(null);
  const actif = useRef(true);

  const charger = useCallback(async () => {
    try {
      const liste = await apiExtensions.liste();
      if (actif.current) setExtensions(liste.actif ? liste.extensions : []);
    } catch {
      /* espace qui redémarre, hors ligne : on réessaiera */
    }
  }, []);

  const enCours = extensions.some((e) => e.etat === "installation");
  useEffect(() => {
    actif.current = true;
    void charger();
    const minuterie = window.setInterval(() => void charger(), enCours ? RYTHME_INSTALLATION_MS : RYTHME_MS);
    const auRetour = () => void charger();
    window.addEventListener("focus", auRetour);
    return () => {
      actif.current = false;
      window.clearInterval(minuterie);
      window.removeEventListener("focus", auRetour);
    };
  }, [charger, enCours]);

  const agir = async (e: Extension, action: "installer" | "refuser") => {
    setOccupe(e.id);
    try {
      const nouvel = await apiExtensions[action](e.id);
      if (action === "installer") setSuivies((s) => (s.includes(e.id) ? s : [...s, e.id]));
      setExtensions((liste) => liste.map((x) => (x.id === e.id ? { ...x, ...nouvel } : x)));
      setMasquees((m) => m.filter((id) => id !== e.id));
    } catch {
      setExtensions((liste) =>
        liste.map((x) => (x.id === e.id ? { ...x, etat: "echec", erreur: "Le serveur n'a pas répondu." } : x)),
      );
      setSuivies((s) => (s.includes(e.id) ? s : [...s, e.id]));
    } finally {
      setOccupe(null);
    }
  };

  const visibles = extensions.filter(
    (e) =>
      !masquees.includes(e.id) &&
      (e.etat === "demandee" ||
        e.etat === "installation" ||
        (suivies.includes(e.id) && (e.etat === "installee" || e.etat === "echec"))),
  );
  if (!visibles.length) return null;

  const masquer = (id: string) => setMasquees((m) => [...m, id]);
  return (
    <div className="proposition-extensions" role="region" aria-label="Extensions à installer">
      {visibles.map((e) => (
        <aside key={e.id} className="proposition-extension" role="status" aria-live="polite">
          <p className="proposition-extension-titre">
            {e.libelle}
            <span className={e.gratuit ? "proposition-extension-gratuit" : "proposition-extension-payant"}>
              {e.gratuit ? "Gratuit" : "Payant"}
            </span>
          </p>
          {e.etat === "demandee" && (
            <>
              <p className="proposition-extension-texte">
                Ce que vous avez demandé a besoin de cette extension, qui n'est pas encore installée.
                {e.description ? ` ${e.description}` : ""}
                {!e.gratuit && " Elle demande un compte payant chez son fournisseur."}
              </p>
              <div className="proposition-extension-actions">
                <button type="button" disabled={occupe === e.id} onClick={() => void agir(e, "installer")}>
                  Installer
                </button>
                <button
                  type="button"
                  className="secondaire"
                  disabled={occupe === e.id}
                  onClick={() => void agir(e, "refuser")}
                >
                  Non merci
                </button>
              </div>
            </>
          )}
          {e.etat === "installation" && (
            <p className="proposition-extension-texte">Installation en cours… cela peut prendre une minute.</p>
          )}
          {e.etat === "installee" && (
            <>
              <p className="proposition-extension-texte">
                C'est installé. Votre espace redémarre quelques secondes pour l'utiliser, puis redemandez à votre agent.
              </p>
              <div className="proposition-extension-actions">
                <button type="button" onClick={() => masquer(e.id)}>
                  OK
                </button>
              </div>
            </>
          )}
          {e.etat === "echec" && (
            <>
              <p className="proposition-extension-texte">
                L'installation n'a pas abouti{e.erreur ? ` : ${e.erreur}` : "."}
              </p>
              <div className="proposition-extension-actions">
                <button type="button" disabled={occupe === e.id} onClick={() => void agir(e, "installer")}>
                  Réessayer
                </button>
                <button type="button" className="secondaire" onClick={() => masquer(e.id)}>
                  Fermer
                </button>
              </div>
            </>
          )}
        </aside>
      ))}
    </div>
  );
}
