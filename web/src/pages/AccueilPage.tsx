/**
 * Premiers pas d'un nouvel espace Mbiling (lot 2), plein écran, avant le premier tableau de bord :
 * 1. Votre organisation · 2. Votre agent principal · 3. Son cerveau · 4. Discussion avec l'agent,
 * puis la mise en place. Textes, agent proposé, modèles, fournisseurs et consigne viennent de
 * Management (`GET /api/accueil`).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";

import "./accueil.css";
import { api } from "@/lib/api";
import {
  accueilApi,
  adressePhoto,
  ecrireBrouillon,
  lireBrouillon,
  lireOrganisation,
  marquerAccueilFait,
  nommerOrganisation,
  oublierBrouillon,
  reduirePhoto,
  remplir,
  type EtatAccueil,
  type Mission,
} from "@/lib/accueil";
import { EtapeCerveau } from "@/components/accueil/EtapeCerveau";
import { EntretienAgent } from "@/components/accueil/EntretienAgent";
import { MiseEnPlace } from "@/components/accueil/MiseEnPlace";

const AUTRE_ROLE = "__autre__";
const INSTRUCTIONS_MAX = 4000;
/** Toutes les combien de secondes la page relit l'avancement gardé par l'espace (autre navigateur). */
const RELECTURE_MS = 10_000;
const REPRISE_DEFAUT = "Vous avez avancé depuis un autre navigateur ou appareil : on reprend à l'étape {etape}.";

const etapeServeur = (e: EtatAccueil) => Math.min(Math.max(Number(e.etape) || 1, 1), 4);

export default function AccueilPage() {
  const navigate = useNavigate();
  const brouillon = useMemo(lireBrouillon, []);
  const [etat, setEtat] = useState<EtatAccueil | null>(null);
  const [erreurChargement, setErreurChargement] = useState("");
  const [etape, setEtape] = useState(Math.min(Math.max(brouillon.etape ?? 1, 1), 3));
  const [organisation, setOrganisation] = useState(brouillon.organisation ?? "");
  const [utilisateur, setUtilisateur] = useState("");
  const [nom, setNom] = useState(brouillon.nom ?? "");
  const [roleChoisi, setRoleChoisi] = useState(brouillon.role ?? "");
  const [roleLibre, setRoleLibre] = useState("");
  const [instructions, setInstructions] = useState(brouillon.instructions ?? "");
  const [photo, setPhoto] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState("");
  const [fin, setFin] = useState<{ mission: Mission | null; passe: boolean } | null>(null);
  const [reprise, setReprise] = useState(0);
  const champPhoto = useRef<HTMLInputElement | null>(null);
  // Dernière étape connue de l'espace : seule une avance faite ailleurs fait sauter cette page.
  const vuServeur = useRef(1);
  const etapeIci = useRef(etape);
  etapeIci.current = etape;
  const envoiIci = useRef(false);
  envoiIci.current = envoi;

  /** Reprend les valeurs déjà enregistrées par l'espace (nom de l'organisation, fiche de l'agent). */
  const reprendre = async (e: EtatAccueil, serveur: number) => {
    const [org, fiche] = await Promise.all([
      serveur > 1 ? lireOrganisation() : Promise.resolve(null),
      serveur > 2 ? accueilApi.fiche("default").catch(() => null) : Promise.resolve(null),
    ]);
    if (org?.nom) setOrganisation(org.nom);
    if (fiche) {
      if (fiche.nom) setNom(fiche.nom);
      if (fiche.role) setRoleChoisi(fiche.role);
      if (fiche.instructions) setInstructions(fiche.instructions);
    }
    if (e.agent?.photo) setPhoto(adressePhoto("default", Date.now()));
  };

  const avancerIci = (n: number) => {
    vuServeur.current = Math.max(vuServeur.current, n);
    setEtape(n);
  };

  useEffect(() => {
    let vivant = true;
    Promise.all([accueilApi.etat(), lireOrganisation(), api.getAuthMe().catch(() => null)])
      .then(([e, org, moi]) => {
        if (!vivant) return;
        if (!e.actif || !e.reglages) {
          navigate("/", { replace: true });
          return;
        }
        setEtat(e);
        const r = e.reglages;
        setOrganisation((o) => o || org?.nom || "");
        const qui = (moi as { display_name?: string } | null)?.display_name || org?.utilisateur || "";
        setUtilisateur(qui.split(" ")[0] || qui);
        setNom((n) => n || e.agent?.nom || r.agent.nom);
        setRoleChoisi((x) => x || e.agent?.role || r.agent.role);
        setInstructions((x) => x || remplir(r.agent.instructions, { organisation: org?.nom || "" }));
        if (e.agent?.photo) setPhoto(adressePhoto("default", Date.now()));
        const serveur = etapeServeur(e);
        vuServeur.current = serveur;
        if (serveur > etapeIci.current) {
          // Le parcours a déjà avancé ailleurs (autre navigateur, autre appareil) : on y reprend.
          void reprendre(e, serveur).finally(() => {
            if (!vivant) return;
            setEtape(serveur);
            setReprise(serveur);
          });
        }
      })
      .catch((err: unknown) => vivant && setErreurChargement(err instanceof Error ? err.message : String(err)));
    return () => {
      vivant = false;
    };
  }, [navigate]);

  // Tant que la page est ouverte, elle relit l'avancement (minuterie, retour sur l'onglet) : ce qui est
  // fait dans un autre navigateur la fait avancer, et un parcours terminé ailleurs mène au tableau de bord.
  const charge = !!etat;
  const termine = !!fin;
  useEffect(() => {
    if (!charge || termine) return;
    let vivant = true;
    const relire = async () => {
      if (document.visibilityState === "hidden" || envoiIci.current) return;
      let e: EtatAccueil;
      try {
        e = await accueilApi.etat();
      } catch {
        return; // coupure passagère : la prochaine relecture rattrapera
      }
      if (!vivant) return;
      if (!e.actif || e.fait) {
        oublierBrouillon();
        marquerAccueilFait();
        navigate("/", { replace: true });
        return;
      }
      const serveur = etapeServeur(e);
      if (serveur <= vuServeur.current) return;
      vuServeur.current = serveur;
      if (serveur <= etapeIci.current) return;
      await reprendre(e, serveur);
      if (!vivant) return;
      setErreur("");
      setEtape(serveur);
      setReprise(serveur);
    };
    const minuterie = window.setInterval(() => void relire(), RELECTURE_MS);
    const auRetour = () => void relire();
    window.addEventListener("focus", auRetour);
    document.addEventListener("visibilitychange", auRetour);
    return () => {
      vivant = false;
      window.clearInterval(minuterie);
      window.removeEventListener("focus", auRetour);
      document.removeEventListener("visibilitychange", auRetour);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `reprendre` ne lit que des setters stables
  }, [charge, termine, navigate]);

  useEffect(() => {
    ecrireBrouillon({ etape, organisation, nom, role: roleChoisi === AUTRE_ROLE ? roleLibre : roleChoisi, instructions });
  }, [etape, organisation, nom, roleChoisi, roleLibre, instructions]);

  if (erreurChargement) {
    return (
      <div className="acc">
        <div className="acc-carte">
          <h1 className="acc-titre">Un instant…</h1>
          <p className="acc-aide">Votre espace ne répond pas encore ({erreurChargement}).</p>
          <div className="acc-actions">
            <button type="button" className="acc-btn" onClick={() => window.location.reload()}>Réessayer</button>
          </div>
        </div>
      </div>
    );
  }
  if (!etat?.reglages) {
    return (
      <div className="acc">
        <div className="acc-attente" style={{ marginTop: "30vh" }}><span className="acc-rond" />Préparation de votre espace…</div>
      </div>
    );
  }

  const r = etat.reglages;
  const t = r.textes;
  const roles = r.agent.roles.includes(roleChoisi) || !roleChoisi || roleChoisi === AUTRE_ROLE ? r.agent.roles : [roleChoisi, ...r.agent.roles];
  const role = roleChoisi === AUTRE_ROLE ? roleLibre.trim() : roleChoisi;
  const valeurs = { organisation, agent: nom, role, utilisateur: utilisateur || "l'utilisateur", questions: Number(r.entretien.questions) || 4 };
  const initiale = (nom.trim()[0] ?? "A").toUpperCase();

  const etapeOrganisation = async () => {
    const propre = organisation.trim().replace(/\s+/g, " ");
    if (propre.length < 2 || propre.length > 60) {
      setErreur("Le nom doit faire entre 2 et 60 caractères.");
      return;
    }
    setEnvoi(true);
    setErreur("");
    try {
      setOrganisation(await nommerOrganisation(propre));
      // L'organisation vit hors de la cellule : on dit à l'espace que l'étape 1 est faite.
      void accueilApi.noterEtape(2).catch(() => undefined);
      avancerIci(2);
    } catch (e) {
      setErreur(e instanceof Error ? e.message : String(e));
    } finally {
      setEnvoi(false);
    }
  };

  const etapeAgent = async () => {
    if (!nom.trim() || !role) {
      setErreur("Donnez un nom et un rôle à votre agent.");
      return;
    }
    setEnvoi(true);
    setErreur("");
    try {
      await accueilApi.agent({ nom: nom.trim(), role, instructions: instructions.trim() });
      avancerIci(3);
    } catch (e) {
      setErreur(e instanceof Error ? e.message : String(e));
    } finally {
      setEnvoi(false);
    }
  };

  const choisirPhoto = async (fichier: File | undefined) => {
    if (!fichier) return;
    setErreur("");
    try {
      const image = await reduirePhoto(fichier);
      await accueilApi.poserPhoto(image);
      setPhoto(adressePhoto("default", Date.now()));
    } catch (e) {
      setErreur(e instanceof Error ? e.message : String(e));
    }
  };

  const retirerPhoto = async () => {
    try {
      await accueilApi.retirerPhoto();
      setPhoto(null);
    } catch (e) {
      setErreur(e instanceof Error ? e.message : String(e));
    }
  };

  const terminer = () => {
    oublierBrouillon();
    marquerAccueilFait();
    navigate("/", { replace: true });
  };

  const barre = (n: number) => (
    <div className="acc-barre" aria-hidden>
      {[1, 2, 3, 4].map((i) => <i key={i} className={i <= n ? "on" : ""} />)}
    </div>
  );

  return (
    <div className="acc">
      <div className="acc-tete-page"><img src="/mbiling-logo.png" alt="" />Mbiling</div>
      {reprise > 0 && !fin && (
        <p className="acc-reprise" role="status">{remplir(t.reprise ?? REPRISE_DEFAUT, { etape: reprise })}</p>
      )}

      {fin ? (
        <div className="acc-carte">
          <MiseEnPlace
            agent={nom}
            photo={photo}
            phrase={remplir(t.mise_en_place ?? "", valeurs)}
            bouton={t.pret ?? "Continuer →"}
            mission={fin.mission}
            passe={fin.passe}
            organisation={organisation}
            termine={terminer}
          />
        </div>
      ) : etape === 1 ? (
        <form className="acc-carte" onSubmit={(e) => { e.preventDefault(); void etapeOrganisation(); }}>
          {barre(1)}
          <div className="acc-num">Étape 1 sur 4</div>
          <h1 className="acc-titre">{t.organisation_titre}</h1>
          <p className="acc-aide">{remplir(t.organisation_aide ?? "", valeurs)}</p>
          <label className="acc-champ">Nom de l'organisation
            <input className="acc-input" autoFocus maxLength={60} value={organisation} onChange={(e) => setOrganisation(e.target.value)} />
          </label>
          {erreur && <p className="acc-erreur">{erreur}</p>}
          <div className="acc-actions">
            <button type="submit" className="acc-btn" disabled={envoi || organisation.trim().length < 2}>{envoi ? "…" : "Continuer →"}</button>
          </div>
        </form>
      ) : etape === 2 ? (
        <form className="acc-carte" onSubmit={(e) => { e.preventDefault(); void etapeAgent(); }}>
          {barre(2)}
          <div className="acc-num">Étape 2 sur 4</div>
          <h1 className="acc-titre">{t.agent_titre}</h1>
          <p className="acc-aide">{remplir(t.agent_aide ?? "", valeurs)}</p>
          <div className="acc-agent">
            <div className="acc-avatar">{photo ? <img src={photo} alt="" /> : initiale}</div>
            <div className="acc-photo-actions">
              <span className="acc-etiquette">Agent principal</span>
              <button type="button" className="acc-lien" onClick={() => champPhoto.current?.click()}>
                {photo ? "Changer la photo" : "Ajouter une photo (facultatif)"}
              </button>
              {photo && <button type="button" className="acc-lien" onClick={() => void retirerPhoto()}>Retirer</button>}
              <input
                ref={champPhoto}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                hidden
                onChange={(e) => {
                  void choisirPhoto(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
            </div>
          </div>
          <label className="acc-champ">Nom
            <input className="acc-input" maxLength={64} value={nom} onChange={(e) => setNom(e.target.value)} />
          </label>
          <label className="acc-champ">Rôle
            <select className="acc-select" value={roleChoisi} onChange={(e) => setRoleChoisi(e.target.value)}>
              {roles.map((x) => <option key={x} value={x}>{x}</option>)}
              <option value={AUTRE_ROLE}>Autre rôle…</option>
            </select>
          </label>
          {roleChoisi === AUTRE_ROLE && (
            <input className="acc-input" autoFocus maxLength={120} placeholder="Décrivez son rôle" value={roleLibre} onChange={(e) => setRoleLibre(e.target.value)} />
          )}
          <label className="acc-champ">Instructions
            <textarea className="acc-zone" maxLength={INSTRUCTIONS_MAX} value={instructions} onChange={(e) => setInstructions(e.target.value)} />
          </label>
          <div className="acc-compteur">{instructions.length} / {INSTRUCTIONS_MAX}</div>
          {erreur && <p className="acc-erreur">{erreur}</p>}
          <div className="acc-actions">
            <button type="button" className="acc-retour" onClick={() => { setErreur(""); setEtape(1); }}>← Retour</button>
            <button type="submit" className="acc-btn" disabled={envoi || !nom.trim() || !role}>{envoi ? "…" : "Continuer →"}</button>
          </div>
        </form>
      ) : etape === 3 ? (
        <div className="acc-carte">
          {barre(3)}
          <div className="acc-num">Étape 3 sur 4</div>
          <EtapeCerveau reglages={r} agent={nom} retour={() => setEtape(2)} suivant={() => avancerIci(4)} />
        </div>
      ) : (
        <div className="acc-carte large">
          {barre(4)}
          <div className="acc-num">Étape 4 sur 4</div>
          <EntretienAgent
            consigne={remplir(r.entretien.consigne, valeurs)}
            questions={valeurs.questions}
            agent={nom}
            photo={photo}
            titre={remplir(t.entretien_titre ?? "", valeurs)}
            aide={remplir(t.entretien_aide ?? "", valeurs)}
            texteBoutonPasser={t.passer ?? "Passer pour l'instant"}
            fini={(mission, passe) => setFin({ mission, passe })}
            changerCerveau={() => setEtape(3)}
          />
        </div>
      )}
    </div>
  );
}
