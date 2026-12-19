/**
 * Étape 4 des premiers pas : un vrai petit chat avec l'agent principal. La consigne de l'entretien
 * (réglée dans Management) part en message caché ; l'agent pose ses questions une à une, puis
 * termine par un bloc ```mission``` que l'on cache et qui déclenche la mise en place.
 */
import { useCallback, useEffect, useRef, useState } from "react";

import { GatewayClient } from "@/lib/gatewayClient";
import { garderRelie } from "@/lib/reconnexion-chat";
import { lireMission, type Mission } from "@/lib/accueil";

interface Bulle {
  cle: string;
  role: "agent" | "moi" | "systeme";
  texte: string;
}

export function EntretienAgent({
  consigne,
  questions,
  agent,
  photo,
  titre,
  aide,
  texteBoutonPasser,
  fini,
  changerCerveau,
}: {
  consigne: string;
  questions: number;
  agent: string;
  photo: string | null;
  titre: string;
  aide: string;
  texteBoutonPasser: string;
  fini: (mission: Mission | null, passe: boolean) => void;
  changerCerveau: () => void;
}) {
  const [bulles, setBulles] = useState<Bulle[]>([]);
  const [saisie, setSaisie] = useState("");
  const [occupe, setOccupe] = useState(true);
  const [relie, setRelie] = useState(false);
  const [echec, setEchec] = useState(false);
  const [envoyes, setEnvoyes] = useState(0);
  const gwRef = useRef<GatewayClient | null>(null);
  const sessionRef = useRef<string | null>(null);
  const enCoursRef = useRef("");
  const lanceRef = useRef(false);
  const finiRef = useRef(fini);
  finiRef.current = fini;
  const finRef = useRef<HTMLDivElement | null>(null);

  const lancer = useCallback(async (gw: GatewayClient) => {
    if (lanceRef.current) return;
    lanceRef.current = true;
    try {
      const r = await gw.request<{ session_id: string }>("session.create", { source: "dashboard" });
      sessionRef.current = r.session_id;
      await gw.request("prompt.submit", { session_id: r.session_id, text: consigne, surface: "dashboard", display_kind: "hidden" });
    } catch (e) {
      lanceRef.current = false;
      setOccupe(false);
      setEchec(true);
      setBulles((b) => [...b, { cle: `e${Date.now()}`, role: "systeme", texte: e instanceof Error ? e.message : String(e) }]);
    }
  }, [consigne]);

  useEffect(() => {
    const gw = new GatewayClient();
    gwRef.current = gw;
    const ici = (ev: { session_id?: string }) => !ev.session_id || ev.session_id === sessionRef.current;
    const desabonner = [
      gw.on("message.start", (ev) => {
        if (!ici(ev)) return;
        enCoursRef.current = "";
        setOccupe(true);
      }),
      gw.on("message.delta", (ev) => {
        if (!ici(ev)) return;
        const morceau = ev.payload?.text ?? "";
        if (!morceau) return;
        enCoursRef.current += morceau;
        const visible = lireMission(enCoursRef.current).visible;
        setBulles((b) => {
          const dernier = b[b.length - 1];
          if (dernier?.cle === "en-cours") return [...b.slice(0, -1), { ...dernier, texte: visible }];
          return [...b, { cle: "en-cours", role: "agent", texte: visible }];
        });
      }),
      gw.on("message.complete", (ev) => {
        if (!ici(ev)) return;
        const final = typeof ev.payload?.text === "string" && ev.payload.text ? ev.payload.text : enCoursRef.current;
        const erreur = ev.payload?.error || ev.payload?.failure_reason;
        const { visible, mission } = lireMission(final);
        setBulles((b) => {
          const sans = b.filter((x) => x.cle !== "en-cours");
          const suite = visible ? [...sans, { cle: `a${Date.now()}`, role: "agent" as const, texte: visible }] : sans;
          return erreur ? [...suite, { cle: `e${Date.now()}`, role: "systeme" as const, texte: String(erreur) }] : suite;
        });
        enCoursRef.current = "";
        setOccupe(false);
        if (erreur) setEchec(true);
        if (mission) setTimeout(() => finiRef.current(mission, false), 900);
      }),
      // Pas d'outil pendant l'entretien : toute demande d'approbation est refusée.
      gw.onRequest((requete) => {
        if (requete.method !== "approval") return false;
        requete.respond({ choice: "deny" });
        return true;
      }),
    ];
    const arreter = garderRelie(gw, {
      ouvert: () => {
        setRelie(true);
        void lancer(gw);
      },
      coupe: () => setRelie(false),
    });
    return () => {
      arreter();
      desabonner.forEach((f) => f());
      gw.close();
      gwRef.current = null;
    };
  }, [lancer]);

  useEffect(() => {
    finRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [bulles, occupe]);

  const envoyer = async () => {
    const texte = saisie.trim();
    const gw = gwRef.current;
    if (!texte || !gw || !sessionRef.current || occupe) return;
    setSaisie("");
    setEchec(false);
    setBulles((b) => [...b, { cle: `u${Date.now()}`, role: "moi", texte }]);
    setOccupe(true);
    setEnvoyes((n) => n + 1);
    try {
      await gw.request("prompt.submit", { session_id: sessionRef.current, text: texte, surface: "dashboard" });
    } catch (e) {
      setOccupe(false);
      setEchec(true);
      setBulles((b) => [...b, { cle: `e${Date.now()}`, role: "systeme", texte: e instanceof Error ? e.message : String(e) }]);
    }
  };

  const initiale = (agent.trim()[0] ?? "A").toUpperCase();
  const peutTerminer = envoyes >= questions + 2 && !occupe;

  return (
    <>
      <div className="acc-agent">
        <div className="acc-avatar petit">{photo ? <img src={photo} alt="" /> : initiale}</div>
        <div>
          <b style={{ fontSize: 14 }}>{agent}</b>
          <p className="acc-aide" style={{ fontSize: 11.5 }}>Agent principal · {relie ? "en ligne" : "connexion…"}</p>
        </div>
      </div>
      <h1 className="acc-titre">{titre}</h1>
      <p className="acc-aide">{aide}</p>
      <div className="acc-fil" aria-live="polite">
        {bulles.map((b) => (
          <div key={b.cle} className={b.role === "moi" ? "acc-moi" : b.role === "systeme" ? "acc-systeme" : "acc-bulle"}>
            {b.texte}
          </div>
        ))}
        {occupe && bulles[bulles.length - 1]?.cle !== "en-cours" && (
          <div className="acc-bulle acc-ecrit" aria-label={`${agent} écrit`}><span /><span /><span /></div>
        )}
        <div ref={finRef} />
      </div>
      {echec && (
        <p className="acc-aide">
          {agent} n'a pas pu répondre. <button type="button" className="acc-lien" onClick={changerCerveau}>Changer de cerveau</button>
        </p>
      )}
      <div className="acc-saisie">
        <textarea
          className="acc-zone"
          rows={1}
          placeholder="Écrivez votre réponse…"
          value={saisie}
          onChange={(e) => setSaisie(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void envoyer();
            }
          }}
        />
        <button type="button" className="acc-envoi" aria-label="Envoyer" disabled={!saisie.trim() || occupe || !sessionRef.current} onClick={() => void envoyer()}>
          ↑
        </button>
      </div>
      <div className="acc-actions" style={{ justifyContent: "center", gap: 18 }}>
        {peutTerminer && (
          <button type="button" className="acc-lien" onClick={() => fini(null, false)}>Terminer l'entretien</button>
        )}
        <button type="button" className="acc-lien" onClick={() => fini(null, true)}>{texteBoutonPasser}</button>
      </div>
    </>
  );
}
