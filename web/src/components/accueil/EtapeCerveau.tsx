/**
 * Étape 3 des premiers pas : « Son cerveau ». L'IA Mbiling d'abord (choisie par défaut, avec ses
 * modèles réglés dans Management), puis les fournisseurs proposés : clé API collée directement sous
 * le logo, abonnement ChatGPT par code à 8 caractères, et « Autre API » compatible.
 */
import { useEffect, useRef, useState } from "react";

import { api } from "@/lib/api";
import { accueilApi, remplir, type IdFournisseur, type ReglageAccueil } from "@/lib/accueil";
import { FICHES, LogoFournisseur } from "./LogosFournisseurs";

type Choix = "mbiling" | IdFournisseur | "autre";

interface EtatFournisseur {
  mode: "api" | "abonnement";
  cle: string;
  verifie: boolean;
  modeles: string[];
  modele: string;
  message: string;
  enCours: boolean;
  appareil?: { session: string; code: string; adresse: string; intervalle: number };
  guide: boolean;
}

const vide = (mode: "api" | "abonnement"): EtatFournisseur => ({
  mode, cle: "", verifie: false, modeles: [], modele: "", message: "", enCours: false, guide: false,
});

const erreurDe = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function EtapeCerveau({
  reglages,
  agent,
  retour,
  suivant,
}: {
  reglages: ReglageAccueil;
  agent: string;
  retour: () => void;
  suivant: () => void;
}) {
  const t = reglages.textes;
  const modelesMbiling = reglages.modeles_mbiling ?? [];
  const [choix, setChoix] = useState<Choix>("mbiling");
  const [modeleMbiling, setModeleMbiling] = useState(modelesMbiling[0]?.id ?? "");
  const [etats, setEtats] = useState<Record<string, EtatFournisseur>>(() =>
    Object.fromEntries(
      reglages.fournisseurs.map((f) => [f.id, vide(f.modes.includes("api") ? "api" : "abonnement")]),
    ),
  );
  const [autre, setAutre] = useState({ adresse: "", cle: "", nom: "", modeles: [] as string[], modele: "", message: "", enCours: false });
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState("");
  const sondage = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sessionAppareil = useRef<string | null>(null);

  const maj = (id: string, p: Partial<EtatFournisseur>) =>
    setEtats((e) => ({ ...e, [id]: { ...e[id], ...p } }));

  useEffect(
    () => () => {
      if (sondage.current) clearTimeout(sondage.current);
      if (sessionAppareil.current) void api.cancelOAuthSession(sessionAppareil.current).catch(() => undefined);
    },
    [],
  );

  const verifierCle = async (id: IdFournisseur) => {
    const e = etats[id];
    if (!e.cle.trim()) return;
    maj(id, { enCours: true, message: "", verifie: false, modeles: [], modele: "" });
    try {
      const r = await accueilApi.cerveau({ mode: "cle", fournisseur: id, cle: e.cle.trim() });
      if (!r.ok) {
        maj(id, { enCours: false, message: r.message || "Clé refusée." });
        return;
      }
      const modeles = r.modeles ?? [];
      maj(id, { enCours: false, verifie: true, cle: "", modeles, modele: modeles[0] ?? "", message: "" });
    } catch (err) {
      maj(id, { enCours: false, message: erreurDe(err) });
    }
  };

  const connecterAbonnement = async (id: IdFournisseur) => {
    maj(id, { enCours: true, message: "", appareil: undefined, verifie: false });
    try {
      const debut = await api.startOAuthLogin("openai-codex");
      if (debut.flow !== "device_code") throw new Error("Connexion par code indisponible.");
      sessionAppareil.current = debut.session_id;
      maj(id, {
        enCours: false,
        appareil: { session: debut.session_id, code: debut.user_code, adresse: debut.verification_url, intervalle: debut.poll_interval },
      });
      const sonder = async () => {
        try {
          const r = await api.pollOAuthSession("openai-codex", debut.session_id);
          if (r.status === "pending") {
            sondage.current = setTimeout(sonder, Math.max(3, debut.poll_interval) * 1000);
            return;
          }
          sessionAppareil.current = null;
          if (r.status !== "approved") {
            maj(id, { appareil: undefined, message: r.error_message || "Connexion refusée ou expirée. Réessayez." });
            return;
          }
          const m = await accueilApi.cerveau({ mode: "abonnement", fournisseur: id });
          const modeles = m.modeles ?? [];
          maj(id, { appareil: undefined, verifie: true, modeles, modele: modeles[0] ?? "" });
        } catch (err) {
          maj(id, { appareil: undefined, message: erreurDe(err) });
        }
      };
      sondage.current = setTimeout(sonder, Math.max(3, debut.poll_interval) * 1000);
    } catch (err) {
      maj(id, { enCours: false, message: erreurDe(err) });
    }
  };

  const listerAutre = async () => {
    setAutre((a) => ({ ...a, enCours: true, message: "", modeles: [], modele: "" }));
    try {
      const r = await accueilApi.cerveau({ mode: "autre", adresse: autre.adresse.trim(), cle: autre.cle.trim() });
      if (!r.ok) {
        setAutre((a) => ({ ...a, enCours: false, message: r.message || "Vérification impossible." }));
        return;
      }
      setAutre((a) => ({ ...a, enCours: false, adresse: r.adresse || a.adresse, modeles: r.modeles ?? [], modele: r.modeles?.[0] ?? "" }));
    } catch (err) {
      setAutre((a) => ({ ...a, enCours: false, message: erreurDe(err) }));
    }
  };

  const pret =
    choix === "mbiling"
      ? true
      : choix === "autre"
        ? !!autre.modele
        : !!etats[choix]?.verifie && !!etats[choix]?.modele;

  const continuer = async () => {
    setEnvoi(true);
    setErreur("");
    try {
      if (choix === "mbiling") {
        await accueilApi.cerveau({ mode: "mbiling", modele: modeleMbiling });
      } else if (choix === "autre") {
        await accueilApi.cerveau({ mode: "autre", adresse: autre.adresse.trim(), cle: autre.cle.trim(), modele: autre.modele, nom: autre.nom.trim() });
      } else {
        const e = etats[choix];
        await accueilApi.cerveau({ mode: e.mode === "api" ? "cle" : "abonnement", fournisseur: choix, modele: e.modele });
      }
      suivant();
    } catch (err) {
      setErreur(erreurDe(err));
    } finally {
      setEnvoi(false);
    }
  };

  return (
    <>
      <h1 className="acc-titre">{t.cerveau_titre}</h1>
      <p className="acc-aide">{remplir(t.cerveau_aide ?? "", { agent })}</p>

      <div
        className={`acc-heros${choix === "mbiling" ? " on" : ""}`}
        role="button"
        tabIndex={0}
        onClick={() => setChoix("mbiling")}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && setChoix("mbiling")}
      >
        <div className="acc-heros-tete">
          <div className="acc-spirale">M</div>
          <div>
            <b style={{ fontSize: 15 }}>{t.mbiling_libelle}</b>
            <p className="acc-aide" style={{ fontSize: 12 }}>{t.mbiling_aide}</p>
          </div>
        </div>
        {modelesMbiling.length > 1 && (
          <div className="acc-puces">
            {modelesMbiling.map((m) => (
              <button
                type="button"
                key={m.id}
                className={`acc-puce${choix === "mbiling" && modeleMbiling === m.id ? " on" : ""}`}
                onClick={(e) => {
                  e.stopPropagation();
                  setChoix("mbiling");
                  setModeleMbiling(m.id);
                }}
              >
                {m.libelle}
                {m.description && <small>{m.description}</small>}
              </button>
            ))}
          </div>
        )}
      </div>

      {(reglages.fournisseurs.length > 0 || reglages.autre_api) && <div className="acc-sep">ou connectez la vôtre</div>}

      {reglages.fournisseurs.map((f) => {
        const fiche = FICHES[f.id];
        const e = etats[f.id];
        if (!fiche || !e) return null;
        const actif = choix === f.id;
        const modes = f.modes.map((m) => (m === "api" ? "clé API" : `abonnement ${fiche.abonnement ?? ""}`.trim())).join(" · ");
        return (
          <div key={f.id} className={`acc-fourn ${f.id}${actif ? " on" : ""}`}>
            <button type="button" className="acc-fourn-haut" onClick={() => setChoix(f.id)} aria-expanded={actif}>
              <span className="acc-logo"><LogoFournisseur id={f.id} /></span>
              <span>
                <b>{fiche.nom}</b>
                <small>{e.verifie ? "✓ Connecté" : modes}</small>
              </span>
            </button>
            {actif && (
              <>
                {f.modes.length > 1 && !e.verifie && (
                  <div className="acc-modeles">
                    {f.modes.map((m) => (
                      <button key={m} type="button" className={`acc-modele${e.mode === m ? " on" : ""}`} onClick={() => maj(f.id, { mode: m, message: "" })}>
                        {m === "api" ? "Clé API" : `Mon abonnement ${fiche.abonnement ?? ""}`}
                      </button>
                    ))}
                  </div>
                )}
                {!e.verifie && e.mode === "api" && (
                  <>
                    <div className="acc-ligne">
                      <input
                        className="acc-input"
                        type="password"
                        autoComplete="off"
                        spellCheck={false}
                        placeholder={`Collez votre clé API (${fiche.exemple})`}
                        value={e.cle}
                        onChange={(ev) => maj(f.id, { cle: ev.target.value, message: "" })}
                        onKeyDown={(ev) => ev.key === "Enter" && void verifierCle(f.id)}
                      />
                      <button type="button" className="acc-petit" disabled={e.enCours || !e.cle.trim()} onClick={() => void verifierCle(f.id)}>
                        {e.enCours ? "…" : "Vérifier"}
                      </button>
                    </div>
                    <div className="acc-liens">
                      <a href={fiche.pageCles} target="_blank" rel="noreferrer">Créer une clé ↗</a>
                      <button type="button" onClick={() => maj(f.id, { guide: !e.guide })}>Comment faire ?</button>
                    </div>
                    {e.guide && (
                      <ol className="acc-etapes">
                        <li><span className="acc-pastille">1</span><span>Ouvrez la page des clés de {fiche.nom} (« Créer une clé ↗ ») et connectez-vous.</span></li>
                        <li><span className="acc-pastille">2</span><span>Créez une nouvelle clé, nommez-la « Mbiling », puis copiez-la : elle n'est montrée qu'une fois.</span></li>
                        <li><span className="acc-pastille">3</span><span>Collez-la ici et cliquez sur « Vérifier ». Elle est gardée dans votre espace, jamais affichée.</span></li>
                      </ol>
                    )}
                  </>
                )}
                {!e.verifie && e.mode === "abonnement" && (
                  <>
                    {!e.appareil ? (
                      <button type="button" className="acc-petit" disabled={e.enCours} onClick={() => void connecterAbonnement(f.id)}>
                        {e.enCours ? "…" : `Se connecter avec mon abonnement ${fiche.abonnement ?? ""}`}
                      </button>
                    ) : (
                      <>
                        <p className="acc-aide">Votre code de connexion :</p>
                        <div className="acc-code">{e.appareil.code}</div>
                        <a className="acc-petit" style={{ textAlign: "center", textDecoration: "none" }} href={e.appareil.adresse} target="_blank" rel="noreferrer">
                          Ouvrir la page OpenAI ↗
                        </a>
                        <div className="acc-attente"><span className="acc-rond" />En attente de votre autorisation…</div>
                      </>
                    )}
                    <ol className="acc-etapes">
                      <li><span className="acc-pastille">1</span><span>Mbiling affiche un code ; ouvrez la page OpenAI.</span></li>
                      <li><span className="acc-pastille">2</span><span>Connectez-vous avec le compte de votre abonnement, tapez le code et autorisez l'accès.</span></li>
                      <li><span className="acc-pastille">3</span><span>Revenez ici : la connexion est détectée toute seule.</span></li>
                    </ol>
                  </>
                )}
                {e.verifie && (
                  <>
                    <p className="acc-ok">✓ {e.mode === "api" ? "Clé valide" : "Abonnement connecté"} — choisissez le modèle :</p>
                    {e.modeles.length > 0 ? (
                      <div className="acc-modeles">
                        {e.modeles.map((m) => (
                          <button key={m} type="button" className={`acc-modele${e.modele === m ? " on" : ""}`} onClick={() => maj(f.id, { modele: m })}>{m}</button>
                        ))}
                      </div>
                    ) : (
                      <input className="acc-input" placeholder="Nom du modèle" value={e.modele} onChange={(ev) => maj(f.id, { modele: ev.target.value })} />
                    )}
                  </>
                )}
                {e.message && <p className="acc-erreur">{e.message}</p>}
              </>
            )}
          </div>
        );
      })}

      {reglages.autre_api && (
        <div className={`acc-fourn${choix === "autre" ? " on" : ""}`}>
          <button type="button" className="acc-fourn-haut" onClick={() => setChoix("autre")} aria-expanded={choix === "autre"}>
            <span className="acc-logo">+</span>
            <span>
              <b>Autre API</b>
              <small>Tout service compatible avec l'API d'OpenAI</small>
            </span>
          </button>
          {choix === "autre" && (
            <>
              <label className="acc-champ">Adresse de l'API
                <input className="acc-input" placeholder="https://api.exemple.com/v1" value={autre.adresse} onChange={(ev) => setAutre({ ...autre, adresse: ev.target.value, message: "" })} />
              </label>
              <label className="acc-champ">Clé API
                <input className="acc-input" type="password" autoComplete="off" value={autre.cle} onChange={(ev) => setAutre({ ...autre, cle: ev.target.value, message: "" })} />
              </label>
              <button type="button" className="acc-petit" disabled={autre.enCours || !autre.adresse.trim()} onClick={() => void listerAutre()}>
                {autre.enCours ? "…" : "Vérifier et lister les modèles"}
              </button>
              {autre.modeles.length > 0 && (
                <>
                  <p className="acc-ok">✓ Connexion réussie — {autre.modeles.length} modèle(s) :</p>
                  <div className="acc-modeles">
                    {autre.modeles.map((m) => (
                      <button key={m} type="button" className={`acc-modele${autre.modele === m ? " on" : ""}`} onClick={() => setAutre({ ...autre, modele: m })}>{m}</button>
                    ))}
                  </div>
                  <label className="acc-champ">Nom affiché
                    <input className="acc-input" placeholder="Mon API" maxLength={60} value={autre.nom} onChange={(ev) => setAutre({ ...autre, nom: ev.target.value })} />
                  </label>
                </>
              )}
              {autre.message && <p className="acc-erreur">{autre.message}</p>}
            </>
          )}
        </div>
      )}

      {erreur && <p className="acc-erreur">{erreur}</p>}
      <div className="acc-actions">
        <button type="button" className="acc-retour" onClick={retour}>← Retour</button>
        <button type="button" className="acc-btn" disabled={!pret || envoi} onClick={() => void continuer()}>
          {envoi ? "…" : "Continuer →"}
        </button>
      </div>
    </>
  );
}
