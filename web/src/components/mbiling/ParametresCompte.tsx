/**
 * Compte Mbiling dans Mbiling Web : le pied du menu de gauche (nom + offre), son menu, et la
 * fenêtre « Paramètres du compte » (Compte, Facturation, Utilisation).
 *
 * Données : `/mbiling/compte` (orchestrateur du Cloud : plan, droits, abonnement, crédits du mois)
 * et `/api/auth/me` (nom et adresse). Hors du Cloud, `/mbiling/compte` n'existe pas : le menu
 * garde le nom du compte et la fenêtre l'indique. Rien n'est écrit en dur : le nom de l'offre, son
 * prix et ses limites viennent de Management (écran Plans), le contact de l'écran Site public.
 */
import {
  ArrowUpRight,
  CircleHelp,
  CreditCard,
  Gauge,
  LogOut,
  RotateCw,
  Settings,
  ShieldCheck,
  Sparkles,
  UserRound,
  X,
  type LucideIcon,
  MonitorSmartphone,
  History,
  Wallet,
  ReceiptText,
  Database,
} from "lucide-react";
import { useNavigate } from "react-router";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

import { api } from "@/lib/api";
import type { AuthMeResponse } from "@/lib/api";
import { cn } from "@/lib/utils";

// --- Données ----------------------------------------------------------------------------------

export interface DroitCompte {
  cle: string;
  libelle: string;
  type: "limite" | "interrupteur" | "quota" | string;
  unite: string;
  valeur: number | boolean | null;
}

export interface CompteMbiling {
  nom: string;
  /** Le compte a un rôle de Management : le menu montre le lien vers la console. */
  management?: boolean;
  organisation: { nom: string; membres: number };
  plan: { id: string; libelle: string; prix?: number | null; prix_texte?: string; devise?: string; periode?: string } | null;
  droits: DroitCompte[];
  abonnement: { etat: string; libelle: string; echeance: number | null; bloque: boolean };
  consommation: { credits: number; quota: number | null; pourcent: number | null; atteint: boolean; mois: string | null };
}

interface Etat {
  moi: AuthMeResponse | null;
  compte: CompteMbiling | null;
  /** false tant que la première lecture n'a pas répondu ; « hors-cloud » si l'orchestrateur n'existe pas. */
  charge: boolean;
  horsCloud: boolean;
}

let etat: Etat = { moi: null, compte: null, charge: false, horsCloud: false };
const abonnes = new Set<() => void>();
let enCours: Promise<void> | null = null;
let derniere = 0;

function publier(suite: Partial<Etat>) {
  etat = { ...etat, ...suite };
  abonnes.forEach((f) => f());
}

/** Relit le compte (au plus une fois par minute, sauf `force`). */
export function rechargerCompte(force = false): Promise<void> {
  if (enCours) return enCours;
  if (!force && etat.charge && Date.now() - derniere < 60_000) return Promise.resolve();
  enCours = (async () => {
    const [moi, compte] = await Promise.all([
      api.getAuthMe().catch(() => null),
      fetch("/mbiling/compte", { credentials: "include", cache: "no-store" })
        .then(async (r) => (r.ok ? ((await r.json()) as CompteMbiling) : r.status === 404 ? "absent" : null))
        .catch(() => null),
    ]);
    derniere = Date.now();
    publier({
      moi: moi ?? etat.moi,
      compte: compte && compte !== "absent" ? compte : compte === "absent" ? null : etat.compte,
      horsCloud: compte === "absent",
      charge: true,
    });
  })().finally(() => {
    enCours = null;
  });
  return enCours;
}

export function useCompteMbiling(): Etat {
  const instantane = useSyncExternalStore(
    (f) => {
      abonnes.add(f);
      return () => abonnes.delete(f);
    },
    () => etat,
  );
  useEffect(() => {
    void rechargerCompte();
    const minuteur = window.setInterval(() => void rechargerCompte(true), 10 * 60 * 1000);
    return () => window.clearInterval(minuteur);
  }, []);
  return instantane;
}

// --- Mise en forme ------------------------------------------------------------------------------

export function initiales(nom: string): string {
  return (
    nom
      .split(/[\s@.]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((m) => m[0]?.toUpperCase() ?? "")
      .join("") || "M"
  );
}

export function prixPlan(plan: CompteMbiling["plan"]): string {
  if (!plan) return "";
  if (plan.prix === null || plan.prix === undefined) return plan.prix_texte || "";
  if (plan.prix === 0) return "Gratuit";
  let montant: string;
  try {
    montant = new Intl.NumberFormat("fr-FR", {
      style: "currency",
      currency: plan.devise || "XOF",
      maximumFractionDigits: Number.isInteger(plan.prix) ? 0 : 2,
    }).format(plan.prix);
  } catch {
    montant = `${plan.prix.toLocaleString("fr-FR")} ${plan.devise ?? ""}`.trim();
  }
  return plan.periode ? `${montant} / ${plan.periode}` : montant;
}

const DATE = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric" });

export function dateEcheance(secondes: number | null): string {
  return secondes ? DATE.format(new Date(secondes * 1000)) : "";
}

/** « 2026-12 » → « décembre 2026 » ; et le 1er du mois suivant, jour où les crédits repartent. */
export function moisLisible(mois: string | null): { mois: string; renouvellement: string } {
  const m = mois?.match(/^(\d{4})-(\d{2})$/);
  const debut = m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1)) : new Date();
  const suivant = new Date(Date.UTC(debut.getUTCFullYear(), debut.getUTCMonth() + 1, 1));
  const f = (d: Date, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("fr-FR", { ...o, timeZone: "UTC" }).format(d);
  return { mois: f(debut, { month: "long", year: "numeric" }), renouvellement: `1er ${f(suivant, { month: "long" })}` };
}

export function valeurDroit(d: DroitCompte): string {
  if (d.type === "interrupteur") return d.valeur ? "Inclus" : "Non inclus";
  if (d.valeur === null || d.valeur === undefined || d.valeur === false) return "Illimité";
  const n = Number(d.valeur).toLocaleString("fr-FR");
  if (d.type === "quota") return `${n}${d.unite ? ` ${d.unite}` : ""} par mois`;
  return n;
}

function libelleOffre(compte: CompteMbiling | null): string {
  if (!compte?.plan) return "";
  const essai = compte.abonnement.etat === "essai" ? " · Essai" : "";
  return `Offre ${compte.plan.libelle}${essai}`;
}

// --- Ouverture de la fenêtre --------------------------------------------------------------------

/** Rubriques de Mon compte (servies par /compte), affichées dans la fenêtre sans leur propre menu. */
const PAGES_COMPTE = ["appareils", "securite", "activite", "abonnement", "recus", "donnees"] as const;
type PageCompte = (typeof PAGES_COMPTE)[number];
export type Onglet = "compte" | "facturation" | "utilisation" | PageCompte;
const EVENEMENT = "mbiling:parametres-compte";

export function ouvrirParametres(onglet: Onglet = "compte") {
  window.dispatchEvent(new CustomEvent<Onglet>(EVENEMENT, { detail: onglet }));
}

// --- Menu du compte -----------------------------------------------------------------------------

function useClicDehors(ouvert: boolean, fermer: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ouvert) return;
    const surClic = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) fermer();
    };
    const surTouche = (e: KeyboardEvent) => {
      if (e.key === "Escape") fermer();
    };
    document.addEventListener("mousedown", surClic);
    document.addEventListener("keydown", surTouche);
    return () => {
      document.removeEventListener("mousedown", surClic);
      document.removeEventListener("keydown", surTouche);
    };
  }, [ouvert, fermer]);
  return ref;
}

function Pastille({ nom, grande = false }: { nom: string; grande?: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full font-semibold",
        "bg-[var(--mb-accent)] text-[var(--mb-accent-fg)]",
        grande ? "h-14 w-14 text-lg" : "h-8 w-8 text-[11px]",
      )}
    >
      {initiales(nom)}
    </span>
  );
}

function LigneMenu({
  icone: Icone,
  children,
  onClick,
  href,
  danger = false,
  externe = false,
}: {
  icone: LucideIcon;
  children: React.ReactNode;
  onClick?: () => void;
  href?: string;
  danger?: boolean;
  externe?: boolean;
}) {
  const classes = cn(
    "flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm hover:bg-raised",
    danger && "text-[var(--mb-danger)]",
  );
  const contenu = (
    <>
      <Icone className={cn("h-4 w-4 shrink-0", !danger && "text-muted-foreground")} strokeWidth={1.8} />
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {externe && <ArrowUpRight className="h-3.5 w-3.5 text-muted-foreground" />}
    </>
  );
  return href ? (
    <a role="menuitem" href={href} className={classes} {...(externe ? { target: "_blank", rel: "noreferrer" } : {})}>
      {contenu}
    </a>
  ) : (
    <button role="menuitem" type="button" onClick={onClick} className={classes}>
      {contenu}
    </button>
  );
}

function ContenuMenu({ fermer, redemarrer }: { fermer: () => void; redemarrer?: () => void }) {
  const { moi, compte } = useCompteMbiling();
  const naviguer = useNavigate();
  const puis = (f: () => void) => () => {
    fermer();
    f();
  };
  return (
    <>
      <div className="border-b border-border px-3 pb-2 pt-1.5">
        <p className="truncate text-xs text-muted-foreground">{moi?.email || moi?.display_name || "Compte Mbiling"}</p>
        {compte && (
          <p className="mt-1 flex items-center gap-1.5 truncate text-xs">
            <span className="truncate text-foreground">{compte.organisation.nom}</span>
            {compte.plan && (
              <span className="shrink-0 rounded-full bg-[var(--mb-accent-soft)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--mb-accent-text)]">
                {compte.plan.libelle}
              </span>
            )}
          </p>
        )}
      </div>
      <div className="flex flex-col py-1">
        <LigneMenu icone={Settings} onClick={puis(() => ouvrirParametres("compte"))}>
          Paramètres du compte
        </LigneMenu>
        <LigneMenu icone={CreditCard} onClick={puis(() => ouvrirParametres("facturation"))}>
          Abonnement et facturation
        </LigneMenu>
        <LigneMenu icone={Gauge} onClick={puis(() => ouvrirParametres("utilisation"))}>
          Utilisation
        </LigneMenu>
      </div>
      <div className="flex flex-col border-t border-border py-1">
        <LigneMenu icone={UserRound} onClick={puis(() => ouvrirParametres("appareils"))}>
          Mes appareils et ma sécurité
        </LigneMenu>
        {compte?.management && (
          <LigneMenu icone={ShieldCheck} onClick={puis(() => naviguer("/administration"))}>
            Management
          </LigneMenu>
        )}
        <LigneMenu icone={Sparkles} href="/tarifs" externe>
          Voir les offres
        </LigneMenu>
        <LigneMenu icone={CircleHelp} href="/site/#faq" externe>
          Aide
        </LigneMenu>
        {redemarrer && (
          <LigneMenu icone={RotateCw} onClick={puis(redemarrer)}>
            Redémarrer la passerelle
          </LigneMenu>
        )}
      </div>
      {moi && (
        <div className="border-t border-border pt-1">
          <LigneMenu icone={LogOut} danger onClick={() => void api.logout()}>
            Se déconnecter
          </LigneMenu>
        </div>
      )}
    </>
  );
}

/** Pied du menu de gauche : pastille, nom et offre ; le menu s'ouvre au-dessus. */
export function PiedCompte({ deplie, redemarrer }: { deplie: boolean; redemarrer?: () => void }) {
  const { moi, compte } = useCompteMbiling();
  const [ouvert, setOuvert] = useState(false);
  const fermer = useCallback(() => setOuvert(false), []);
  const ref = useClicDehors(ouvert, fermer);
  const nom = moi?.display_name || moi?.email || compte?.nom || "";
  const offre = libelleOffre(compte);
  return (
    <div ref={ref} className={cn("relative mt-2 border-t border-border pt-2", deplie ? "w-full" : "flex justify-center")}>
      <button
        type="button"
        onClick={() => setOuvert((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={ouvert}
        aria-label="Mon compte"
        title={deplie ? undefined : [nom, offre].filter(Boolean).join(" — ")}
        data-testid="pied-compte"
        className={cn(
          "flex items-center rounded-xl text-left transition-colors hover:bg-raised",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          deplie ? "w-full gap-2.5 px-2 py-2" : "h-10 w-10 justify-center",
          ouvert && "bg-raised",
        )}
      >
        <Pastille nom={nom} />
        {deplie && (
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-medium text-foreground">{nom || "Mon compte"}</span>
            {offre && <span className="block truncate text-[11.5px] text-muted-foreground">{offre}</span>}
          </span>
        )}
      </button>
      {ouvert && (
        <div
          role="menu"
          className={cn(
            "absolute bottom-full z-50 mb-2 w-64 rounded-2xl border border-border bg-popover p-2 shadow-2xl",
            deplie ? "left-0" : "left-0",
          )}
        >
          <ContenuMenu fermer={fermer} redemarrer={redemarrer} />
        </div>
      )}
    </div>
  );
}

/** Pastille de la barre du haut (écrans étroits, où le menu de gauche est replié) : même menu, vers le bas. */
export function BoutonCompte({ redemarrer, className }: { redemarrer?: () => void; className?: string }) {
  const { moi, compte } = useCompteMbiling();
  const [ouvert, setOuvert] = useState(false);
  const fermer = useCallback(() => setOuvert(false), []);
  const ref = useClicDehors(ouvert, fermer);
  return (
    <div ref={ref} className={cn("relative", className)}>
      <button
        type="button"
        onClick={() => setOuvert((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={ouvert}
        aria-label="Mon compte"
        className="flex h-9 w-9 items-center justify-center rounded-full hover:opacity-90"
      >
        <Pastille nom={moi?.display_name || moi?.email || compte?.nom || ""} />
      </button>
      {ouvert && (
        <div role="menu" className="absolute right-0 top-11 z-50 w-64 rounded-2xl border border-border bg-popover p-2 shadow-2xl">
          <ContenuMenu fermer={fermer} redemarrer={redemarrer} />
        </div>
      )}
    </div>
  );
}

// --- Fenêtre « Paramètres du compte » --------------------------------------------------------------

const ONGLETS: { id: Onglet; libelle: string; icone: LucideIcon }[] = [
  { id: "compte", libelle: "Compte", icone: UserRound },
  { id: "facturation", libelle: "Facturation", icone: CreditCard },
  { id: "utilisation", libelle: "Utilisation", icone: Gauge },
];

const ONGLETS_SECURITE: { id: PageCompte; libelle: string; icone: LucideIcon }[] = [
  { id: "appareils", libelle: "Mes appareils", icone: MonitorSmartphone },
  { id: "securite", libelle: "Sécurité", icone: ShieldCheck },
  { id: "activite", libelle: "Activité", icone: History },
  { id: "abonnement", libelle: "Mon abonnement", icone: Wallet },
  { id: "recus", libelle: "Mes reçus", icone: ReceiptText },
  { id: "donnees", libelle: "Mes données", icone: Database },
];

function estPageCompte(o: Onglet): o is PageCompte {
  return (PAGES_COMPTE as readonly string[]).includes(o);
}

function BoutonOnglet({ o, actif, choisir }: { o: { id: Onglet; libelle: string; icone: LucideIcon }; actif: boolean; choisir: (o: Onglet) => void }) {
  const Icone = o.icone;
  return (
    <button
      type="button"
      onClick={() => choisir(o.id)}
      aria-current={actif ? "page" : undefined}
      className={cn(
        "flex shrink-0 items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm transition-colors",
        actif ? "bg-raised font-medium text-foreground" : "text-muted-foreground hover:bg-raised hover:text-foreground",
      )}
    >
      <Icone className="h-4 w-4" strokeWidth={1.8} />
      {o.libelle}
    </button>
  );
}

function Section({ titre, children, aide }: { titre: string; children: React.ReactNode; aide?: string }) {
  return (
    <section className="border-b border-border py-5 first:pt-0 last:border-b-0">
      <h3 className="text-[15px] font-semibold text-foreground">{titre}</h3>
      {aide && <p className="mt-1 text-[13px] text-muted-foreground">{aide}</p>}
      <div className="mt-3">{children}</div>
    </section>
  );
}

function Ligne({ libelle, children }: { libelle: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 py-2 text-sm">
      <span className="text-muted-foreground">{libelle}</span>
      <span className="min-w-0 truncate text-right text-foreground">{children}</span>
    </div>
  );
}

function BoutonLien({ href, children, principal = false, externe = false }: {
  href: string;
  children: React.ReactNode;
  principal?: boolean;
  externe?: boolean;
}) {
  return (
    <a
      href={href}
      {...(externe ? { target: "_blank", rel: "noreferrer" } : {})}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors",
        principal
          ? "bg-[var(--mb-accent)] text-[var(--mb-accent-fg)] hover:opacity-90"
          : "border border-border bg-raised text-foreground hover:border-[var(--mb-accent)]",
      )}
    >
      {children}
      {externe && <ArrowUpRight className="h-3.5 w-3.5" />}
    </a>
  );
}

/** Ouvre une rubrique de Mon compte dans cette même fenêtre. */
function BoutonOngletCompte({ onglet, children }: { onglet: PageCompte; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={() => ouvrirParametres(onglet)}
      className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-raised px-3.5 py-2 text-sm font-medium text-foreground transition-colors hover:border-[var(--mb-accent)]"
    >
      {children}
    </button>
  );
}

function Barre({ pourcent, alerte = false }: { pourcent: number; alerte?: boolean }) {
  const p = Math.max(0, Math.min(100, pourcent));
  return (
    <div
      role="progressbar"
      aria-valuenow={Math.round(p)}
      aria-valuemin={0}
      aria-valuemax={100}
      className="h-2 w-full overflow-hidden rounded-full bg-[var(--mb-line)]"
    >
      <div
        className="h-full rounded-full transition-[width] duration-500"
        style={{ width: `${p}%`, background: alerte ? "var(--mb-danger)" : "var(--mb-accent)" }}
      />
    </div>
  );
}

function HorsCloud() {
  return (
    <p className="rounded-xl border border-border bg-raised p-4 text-sm text-muted-foreground">
      Cet écran montre l'abonnement d'un espace Mbiling dans le Cloud. Ce Mbiling n'est pas relié au Cloud : il
      n'a ni offre ni facturation.
    </p>
  );
}

function OngletCompte({ e }: { e: Etat }) {
  const nom = e.moi?.display_name || e.compte?.nom || "";
  const max = e.compte?.droits.find((d) => d.cle === "utilisateurs_max")?.valeur;
  return (
    <>
      <Section titre="Profil" aide="Votre nom et votre adresse se modifient dans votre compte Mbiling.">
        <div className="flex items-center gap-4">
          <Pastille nom={nom || e.moi?.email || ""} grande />
          <div className="min-w-0">
            <p className="truncate text-base font-semibold text-foreground">{nom || "Compte Mbiling"}</p>
            {e.moi?.email && <p className="truncate text-sm text-muted-foreground">{e.moi.email}</p>}
          </div>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <BoutonOngletCompte onglet="appareils">Mes appareils</BoutonOngletCompte>
          <BoutonOngletCompte onglet="securite">Sécurité</BoutonOngletCompte>
          <BoutonOngletCompte onglet="donnees">Mes données</BoutonOngletCompte>
        </div>
      </Section>
      {e.compte && (
        <Section titre="Organisation">
          <Ligne libelle="Espace">{e.compte.organisation.nom}</Ligne>
          <Ligne libelle="Membres">
            {e.compte.organisation.membres.toLocaleString("fr-FR")}
            {typeof max === "number" ? ` sur ${max.toLocaleString("fr-FR")}` : ""}
          </Ligne>
        </Section>
      )}
      {e.moi && (
        <Section titre="Session" aide="Vous fermez la session de ce navigateur ; vos appareils restent reliés.">
          <button
            type="button"
            onClick={() => void api.logout()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3.5 py-2 text-sm font-medium text-[var(--mb-danger)] hover:bg-raised"
          >
            <LogOut className="h-4 w-4" /> Se déconnecter
          </button>
        </Section>
      )}
    </>
  );
}

const TEINTES_ETAT: Record<string, string> = {
  actif: "var(--mb-ok)",
  essai: "var(--mb-info)",
  impaye: "var(--mb-warn)",
  suspendu: "var(--mb-danger)",
  resilie: "var(--mb-danger)",
};

function useContact(): string {
  const [contact, setContact] = useState("");
  useEffect(() => {
    fetch("/site/donnees.json", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setContact(typeof d?.site?.contact_email === "string" ? d.site.contact_email : ""))
      .catch(() => setContact(""));
  }, []);
  return contact;
}

function OngletFacturation({ e }: { e: Etat }) {
  const contact = useContact();
  if (e.horsCloud) return <HorsCloud />;
  const c = e.compte;
  if (!c) return <p className="text-sm text-muted-foreground">Lecture de votre abonnement…</p>;
  const ab = c.abonnement;
  const echeance = dateEcheance(ab.echeance);
  const phraseEcheance = echeance
    ? ab.etat === "essai"
      ? `Essai jusqu'au ${echeance}`
      : ab.etat === "impaye"
        ? `Paiement attendu depuis le ${echeance}`
        : ab.etat === "actif"
          ? `Prochaine échéance le ${echeance}`
          : `Depuis le ${echeance}`
    : "";
  const prix = prixPlan(c.plan);
  return (
    <>
      <Section titre="Votre offre">
        <div className="mb-card flex flex-wrap items-center gap-4 p-4">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--mb-accent-soft)] text-[var(--mb-accent-text)]">
            <Sparkles className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-2 text-base font-semibold text-foreground">
              {c.plan ? `Offre ${c.plan.libelle}` : "Aucune offre attribuée"}
              <span
                className="rounded-full px-2 py-0.5 text-[11px] font-medium"
                style={{
                  color: TEINTES_ETAT[ab.etat] ?? "var(--mb-muted)",
                  background: `color-mix(in srgb, ${TEINTES_ETAT[ab.etat] ?? "var(--mb-muted)"} 14%, transparent)`,
                }}
              >
                {ab.libelle}
              </span>
            </p>
            <p className="mt-0.5 text-sm text-muted-foreground">
              {[prix, phraseEcheance].filter(Boolean).join(" · ") ||
                (c.plan ? "" : "L'équipe Mbiling attribue l'offre de votre espace.")}
            </p>
          </div>
          <BoutonLien href="/tarifs" principal externe>
            Changer d'offre
          </BoutonLien>
        </div>
      </Section>
      <Section titre="Moyen de paiement" aide="Le paiement en ligne par mobile money arrive bientôt.">
        <p className="text-sm text-muted-foreground">
          D'ici là, l'équipe Mbiling convient avec vous du règlement de votre abonnement.
        </p>
      </Section>
      <Section titre="Factures">
        <p className="text-sm text-muted-foreground">Aucune facture pour l'instant.</p>
      </Section>
      <Section titre="Arrêter l'abonnement">
        <p className="text-sm text-muted-foreground">
          {contact ? (
            <>
              Écrivez à{" "}
              <a className="text-[var(--mb-accent-text)] underline" href={`mailto:${contact}`}>
                {contact}
              </a>{" "}
              : l'équipe Mbiling arrête votre abonnement et vous aide à récupérer vos données.
            </>
          ) : (
            "Contactez l'équipe Mbiling : elle arrête votre abonnement et vous aide à récupérer vos données."
          )}
        </p>
      </Section>
    </>
  );
}

function OngletUtilisation({ e }: { e: Etat }) {
  if (e.horsCloud) return <HorsCloud />;
  const c = e.compte;
  if (!c) return <p className="text-sm text-muted-foreground">Lecture de votre utilisation…</p>;
  const conso = c.consommation;
  const { mois, renouvellement } = moisLisible(conso.mois);
  const pourcent = conso.pourcent ?? (conso.quota ? (conso.credits / conso.quota) * 100 : 0);
  const membres = c.droits.find((d) => d.cle === "utilisateurs_max");
  const limites = c.droits.filter((d) => d.cle !== "credits_ia_mois" && d.cle !== "utilisateurs_max");
  return (
    <>
      <Section titre="Crédits d'IA" aide={`Mois de ${mois}. Vos crédits repartent à zéro le ${renouvellement}.`}>
        <div className="flex items-baseline justify-between gap-3 text-sm">
          <span className="text-foreground">
            <strong className="text-lg font-semibold">{conso.credits.toLocaleString("fr-FR")}</strong>
            {conso.quota !== null ? ` sur ${conso.quota.toLocaleString("fr-FR")} crédits` : " crédits utilisés"}
          </span>
          <span className="text-muted-foreground">
            {conso.quota !== null ? `${Math.round(pourcent)} % utilisés` : "Sans limite dans votre offre"}
          </span>
        </div>
        {conso.quota !== null && (
          <div className="mt-2">
            <Barre pourcent={pourcent} alerte={conso.atteint || pourcent >= 90} />
          </div>
        )}
        {conso.atteint && (
          <p className="mt-2 text-sm text-[var(--mb-danger)]">
            Le quota du mois est atteint : vos agents ne lancent plus de nouvelle demande jusqu'au {renouvellement}.
          </p>
        )}
      </Section>
      {membres && (
        <Section titre="Membres de l'équipe">
          <div className="flex items-baseline justify-between text-sm">
            <span className="text-foreground">
              {c.organisation.membres.toLocaleString("fr-FR")}
              {typeof membres.valeur === "number" ? ` sur ${membres.valeur.toLocaleString("fr-FR")}` : ""}
            </span>
            {typeof membres.valeur !== "number" && <span className="text-muted-foreground">Sans limite</span>}
          </div>
          {typeof membres.valeur === "number" && (
            <div className="mt-2">
              <Barre pourcent={(c.organisation.membres / Math.max(1, membres.valeur)) * 100} />
            </div>
          )}
        </Section>
      )}
      <Section titre="Ce que comprend votre offre">
        {limites.map((d) => (
          <Ligne key={d.cle} libelle={d.libelle}>
            <span className={cn(d.type === "interrupteur" && !d.valeur && "text-muted-foreground")}>{valeurDroit(d)}</span>
          </Ligne>
        ))}
        <div className="mt-3">
          <BoutonLien href="/tarifs" externe>
            Comparer les offres
          </BoutonLien>
        </div>
      </Section>
    </>
  );
}

/** Fenêtre montée une fois (dans la barre du haut) ; s'ouvre avec `ouvrirParametres(onglet)`. */
export function FenetreParametres() {
  const [onglet, setOnglet] = useState<Onglet | null>(null);
  const e = useCompteMbiling();
  const panneau = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const ouvrir = (ev: Event) => {
      setOnglet((ev as CustomEvent<Onglet>).detail ?? "compte");
      void rechargerCompte(true);
    };
    window.addEventListener(EVENEMENT, ouvrir);
    return () => window.removeEventListener(EVENEMENT, ouvrir);
  }, []);

  useEffect(() => {
    if (!onglet) return;
    const avant = document.activeElement as HTMLElement | null;
    panneau.current?.focus();
    const touche = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") setOnglet(null);
    };
    document.addEventListener("keydown", touche);
    const debordement = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", touche);
      document.body.style.overflow = debordement;
      avant?.focus?.();
    };
  }, [onglet !== null]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!onglet) return null;
  const actif = [...ONGLETS, ...ONGLETS_SECURITE].find((o) => o.id === onglet) ?? ONGLETS[0];
  const cadre = estPageCompte(actif.id);
  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-0 sm:p-6">
      <button type="button" aria-label="Fermer" onClick={() => setOnglet(null)} className="absolute inset-0 bg-black/60" />
      <div
        ref={panneau}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="titre-parametres-compte"
        className={cn(
          "relative flex h-full w-full flex-col overflow-hidden border-border bg-popover text-foreground shadow-2xl outline-none",
          "sm:h-[min(760px,92vh)] sm:max-w-5xl sm:flex-row sm:rounded-2xl sm:border",
        )}
      >
        <aside className="flex shrink-0 flex-col gap-1 border-b border-border p-3 sm:w-52 sm:border-b-0 sm:border-r">
          <div className="mb-2 flex items-center justify-between px-2 pt-1">
            <h2 id="titre-parametres-compte" className="text-[15px] font-semibold">
              Paramètres du compte
            </h2>
            <button
              type="button"
              onClick={() => setOnglet(null)}
              aria-label="Fermer"
              className="rounded-lg p-1.5 text-muted-foreground hover:bg-raised sm:hidden"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <nav aria-label="Rubriques" className="flex gap-1 overflow-x-auto sm:flex-col sm:overflow-visible">
            {ONGLETS.map((o) => (
              <BoutonOnglet key={o.id} o={o} actif={o.id === actif.id} choisir={setOnglet} />
            ))}
            <p className="mt-3 hidden px-3 pb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground sm:block">
              Appareils et sécurité
            </p>
            {ONGLETS_SECURITE.map((o) => (
              <BoutonOnglet key={o.id} o={o} actif={o.id === actif.id} choisir={setOnglet} />
            ))}
          </nav>
        </aside>
        <div className={cn("relative flex min-h-0 flex-1 flex-col overflow-y-auto px-5 py-5 sm:px-8 sm:py-7", cadre && "sm:pb-4")}>
          <button
            type="button"
            onClick={() => setOnglet(null)}
            aria-label="Fermer"
            className="absolute right-4 top-4 hidden rounded-lg p-1.5 text-muted-foreground hover:bg-raised hover:text-foreground sm:block"
          >
            <X className="h-4 w-4" />
          </button>
          <h2 className="mb-5 text-xl font-semibold">{actif.libelle}</h2>
          {actif.id === "compte" && <OngletCompte e={e} />}
          {actif.id === "facturation" && <OngletFacturation e={e} />}
          {actif.id === "utilisation" && <OngletUtilisation e={e} />}
          {cadre && (
            // Page de Mon compte : dans un cadre, elle cache son menu (la fenêtre en tient lieu).
            <iframe key={actif.id} title={actif.libelle} src={`/compte/${actif.id}`} className="min-h-[60vh] w-full flex-1 border-0 bg-transparent"
              // Même schéma de couleurs que la page : le cadre reste transparent (fond de la fenêtre).
              style={{ colorScheme: "dark" }}
            />
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
