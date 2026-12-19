/**
 * La fenêtre du navigateur où l'agent travaille, dessinée comme l'écran d'un collègue : barre d'adresse
 * qui se tape quand il ouvre une page, images en fondu, curseur doré à son nom qui glisse jusqu'à son
 * clic, onde au clic, bulle de ce qu'il écrit, balayage quand il lit.
 */
import { Cloud, Loader2, Lock, Monitor } from "lucide-react";
import { useEffect, useState } from "react";

import { type Geste, positionCurseur, type Scene, valeurVisible } from "@mbiling/shared";
import { cn } from "@/lib/utils";

/** Le texte apparaît lettre par lettre, comme tapé. */
function TexteTape({ texte, vitesseMs = 38 }: { texte: string; vitesseMs?: number }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    setN(0);
    const minuteur = window.setInterval(() => setN((v) => (v >= texte.length ? v : v + 1)), vitesseMs);
    return () => window.clearInterval(minuteur);
  }, [texte, vitesseMs]);
  return (
    <>
      {texte.slice(0, n)}
      {n < texte.length && <span className="mb-ecran-caret" aria-hidden />}
    </>
  );
}

function Curseur({ nom, geste, scene, main }: { nom: string; geste: Geste | null; scene: Scene | null; main: boolean }) {
  const [pos, setPos] = useState<{ x: number; y: number; adresse: boolean }>({ x: 0.5, y: 0.45, adresse: false });
  useEffect(() => {
    const p = positionCurseur(geste, scene);
    if (p?.zone === "adresse") setPos({ x: 0.32, y: 0, adresse: true });
    else if (p) setPos({ x: p.x, y: p.y, adresse: false });
  }, [geste, scene]);
  if (!geste) return null;
  const valeur = valeurVisible(geste, scene);
  const style = {
    left: `${pos.x * 100}%`,
    top: pos.adresse ? "18px" : `calc(var(--mb-ecran-barre) + ${pos.y} * (100% - var(--mb-ecran-barre)))`,
  };
  return (
    <div className={cn("mb-ecran-curseur", main && "mb-ecran-curseur-observe")} style={style} aria-hidden>
      {geste.genre === "cliquer" && <span key={`onde-${geste.n}`} className="mb-ecran-onde" />}
      <svg width="22" height="24" viewBox="0 0 22 24" className="mb-ecran-fleche">
        <path d="M2 2 L2 19 L7 14.5 L10.5 22 L13.5 20.6 L10 13.4 L17 13.4 Z" fill="var(--mb-accent)" stroke="#141317" strokeWidth="1.6" strokeLinejoin="round" />
      </svg>
      <span className="mb-ecran-etiquette">
        {main ? `${nom} vous regarde` : nom}
        {geste.genre === "attendre" && <Loader2 className="ml-1 inline h-3 w-3 animate-spin" />}
      </span>
      {valeur && !main && (
        <span key={`bulle-${geste.n}`} className="mb-ecran-bulle">
          <TexteTape texte={valeur} />
        </span>
      )}
    </div>
  );
}

/** Deux couches d'image : la nouvelle apparaît en fondu sur l'ancienne, sans clignotement. */
function Images({ image, alt }: { image: string; alt: string }) {
  const [couches, setCouches] = useState({ dessous: image, dessus: image, numero: 0 });
  useEffect(() => {
    setCouches((c) => (c.dessus === image ? c : { dessous: c.dessus, dessus: image, numero: c.numero + 1 }));
  }, [image]);
  return (
    <>
      <img src={couches.dessous} alt="" className="block w-full select-none" draggable={false} />
      <img key={couches.numero} src={couches.dessus} alt={alt} draggable={false}
        className="mb-ecran-fondu absolute inset-0 block h-full w-full select-none"
        onAnimationEnd={() => setCouches((c) => (c.numero === couches.numero ? { ...c, dessous: c.dessus } : c))} />
    </>
  );
}

export function SceneNavigateur({
  scene,
  adresse,
  titre,
  nom,
  courant,
  main,
  enDirect,
  lieu = "",
  surClic,
  surDefiler,
  surTouche,
}: {
  scene: Scene | null;
  adresse: string;
  titre: string;
  nom: string;
  courant: Geste | null;
  main: boolean;
  enDirect: boolean;
  lieu?: "pc" | "nuage" | "";
  surClic: (x: number, y: number) => void;
  surDefiler: (x: number, y: number, dy: number) => void;
  surTouche: (e: React.KeyboardEvent<HTMLDivElement>) => void;
}) {
  const ouvre = courant?.genre === "ouvrir" && courant.adresse;
  const lit = courant && ["lire", "regarder", "reperer"].includes(courant.genre);
  const fraction = (e: React.MouseEvent<HTMLDivElement> | React.WheelEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  };

  return (
    <div className={cn("mb-ecran-fenetre", main && "mb-ecran-fenetre-main")}>
      <div className="mb-ecran-barre">
        <span className="mb-ecran-feux" aria-hidden>
          <i /> <i /> <i />
        </span>
        <span className="mb-ecran-adresse text-foreground" title={adresse}>
          <Lock className="h-3 w-3 shrink-0 opacity-60" />
          <span className="truncate">
            {ouvre ? <TexteTape key={`adr-${courant.n}`} texte={courant.adresse ?? ""} vitesseMs={22} /> : adresse || titre}
          </span>
        </span>
        {lieu && (
          <span
            className="mb-ecran-lieu"
            title={lieu === "nuage"
              ? "Aucun PC relié : l'agent travaille dans un navigateur du serveur, sans vos comptes ni vos fichiers."
              : "L'agent travaille dans le navigateur de votre PC."}
          >
            {lieu === "nuage" ? <Cloud className="h-3 w-3" /> : <Monitor className="h-3 w-3" />}
            {lieu === "nuage" ? "Dans le nuage" : "Sur votre PC"}
          </span>
        )}
        <span className={cn("mb-ecran-direct", !enDirect && "opacity-50")}>
          <span className="mb-ecran-point" /> {enDirect ? "En direct" : "Figé"}
        </span>
      </div>

      <div
        className={cn("mb-ecran-page", main && "cursor-crosshair")}
        tabIndex={main ? 0 : -1}
        onClick={(e) => {
          if (!main) return;
          const p = fraction(e);
          surClic(p.x, p.y);
        }}
        onWheel={(e) => {
          if (!main) return;
          const p = fraction(e);
          surDefiler(p.x, p.y, e.deltaY);
        }}
        onKeyDown={(e) => main && surTouche(e)}
      >
        {scene ? (
          <Images image={scene.image} alt={`Écran de ${nom} : ${titre || adresse}`} />
        ) : (
          <div className="flex aspect-video items-center justify-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Première image…
          </div>
        )}
        {lit && !main && <span key={`scan-${courant.n}`} className="mb-ecran-balayage" aria-hidden />}
      </div>

      <Curseur nom={nom} geste={courant} scene={scene} main={main} />
    </div>
  );
}
