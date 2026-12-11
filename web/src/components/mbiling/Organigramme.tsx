/**
 * Organigramme de l'équipe d'agents : « Vous » en haut, l'agent principal, puis chaque équipe en arbre.
 * Un clic sur une carte ouvre la page de l'agent ; « + » ajoute un agent dans l'équipe d'un responsable.
 */
import { useMemo, useState } from "react";
import { Maximize2, Minimize2, Minus, Plus } from "lucide-react";

import type { ProfileInfo } from "@/lib/api";
import { enfantsParResponsable, type Equipe, type MembreEquipe } from "@/lib/equipe";
import { PhotoAgent } from "./PhotoAgent";
import "./equipe.css";

const ZOOMS = [0.6, 0.75, 0.9, 1, 1.15];

function etatDe(profil: ProfileInfo | undefined): { classe: string; libelle: string } {
  if (!profil) return { classe: "repos", libelle: "Au repos" };
  if (!profil.model) return { classe: "erreur", libelle: "Sans cerveau" };
  return { classe: "", libelle: "Prêt" };
}

function Carte({
  membre,
  profil,
  chef,
  ouvrir,
}: {
  membre: MembreEquipe;
  profil?: ProfileInfo;
  chef?: boolean;
  ouvrir: (agent: string) => void;
}) {
  const etat = etatDe(profil);
  return (
    <button type="button" className={`eq-carte${chef ? " chef" : ""}`} onClick={() => ouvrir(membre.agent)}>
      <span className="haut">
        <span className="eq-photo">
          <PhotoAgent agent={membre.agent} nom={membre.nom} photo={membre.photo} taille={chef ? 50 : 40} />
          <span className={`eq-point ${etat.classe}`} title={etat.libelle} aria-label={etat.libelle} />
        </span>
        <span>
          <span className="nom block">{membre.nom}</span>
          <span className="role block">{membre.role || "Rôle à préciser"}</span>
        </span>
      </span>
      <span className="eq-puces">
        {chef && <span className="eq-puce or">Agent principal</span>}
        {profil?.model ? <span className="eq-puce">{profil.model}</span> : <span className="eq-puce">{etat.libelle}</span>}
      </span>
    </button>
  );
}

export function Organigramme({
  equipe,
  profils,
  utilisateur,
  ouvrir,
  ajouter,
  proposer,
}: {
  equipe: Equipe;
  profils: ProfileInfo[];
  utilisateur?: string;
  ouvrir: (agent: string) => void;
  ajouter: (responsable: string) => void;
  proposer: (nom: string, role: string) => void;
}) {
  const [zoom, setZoom] = useState(3);
  const [plein, setPlein] = useState(false);
  const enfants = useMemo(() => enfantsParResponsable(equipe.agents), [equipe.agents]);
  const parNom = useMemo(() => new Map(profils.map((p) => [p.name, p])), [profils]);

  const noeud = (membre: MembreEquipe, chef = false) => {
    const equipeDe = enfants.get(membre.agent) ?? [];
    return (
      <div className="eq-noeud" key={membre.agent}>
        <Carte membre={membre} profil={parNom.get(membre.agent)} chef={chef} ouvrir={ouvrir} />
        {/* « + » sous l'agent principal et sous ceux qui ont déjà une équipe ; pour les autres, le
            bouton est dans leur page (l'arbre reste lisible). */}
        {(chef || equipeDe.length > 0) && (
          <div className="eq-enfants">
            {equipeDe.map((m) => noeud(m))}
            <div className="eq-noeud">
              <button type="button" className="eq-ajout" onClick={() => ajouter(membre.agent)}>
                <span>
                  <b>+</b>Ajouter dans l'équipe
                  <br />
                  de {membre.nom}
                </span>
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  const racines = enfants.get(null) ?? [];

  return (
    <div className="eq">
      <div className={`eq-orga${plein ? " plein" : ""}`}>
        <div className="eq-zoom">
          <button type="button" aria-label="Agrandir" onClick={() => setZoom((z) => Math.min(ZOOMS.length - 1, z + 1))}>
            <Plus size={14} />
          </button>
          <button type="button" aria-label="Réduire" onClick={() => setZoom((z) => Math.max(0, z - 1))}>
            <Minus size={14} />
          </button>
          <button type="button" aria-label={plein ? "Quitter le plein écran" : "Plein écran"} onClick={() => setPlein((p) => !p)}>
            {plein ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>
        </div>
        <div className="eq-arbre" style={{ transform: `scale(${ZOOMS[zoom]})` }}>
          <div className="eq-noeud">
            <span className="eq-vous">{utilisateur ? `Vous · ${utilisateur}` : "Vous"}</span>
            <div className="eq-tige" />
            {racines.map((m) => noeud(m, m.agent === equipe.principal))}
          </div>
        </div>
      </div>
      {equipe.proposes.length > 0 && (
        <div className="eq-proposes">
          Proposés pendant l'accueil :
          {equipe.proposes.map((p) => (
            <button key={p.nom} type="button" className="eq-propose" onClick={() => proposer(p.nom, p.role ?? "")}>
              + {p.nom}
              {p.role ? ` · ${p.role}` : ""}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
