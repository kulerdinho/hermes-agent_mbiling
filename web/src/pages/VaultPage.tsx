/**
 * Mbiling — Vault : identifiants, cartes et adresses de la personne connectée.
 *
 * Parle à la passerelle (/api/ws) avec les mêmes méthodes que le Desktop : vault.list, vault.add,
 * vault.remove, vault.sources. Dans une cellule du Cloud, le serveur choisit le Vault d'après
 * l'identité vérifiée de la connexion (agent/vault_utilisateurs.py) : chaque personne ne voit que
 * le sien, et la page n'envoie jamais d'identifiant d'utilisateur.
 *
 * Les secrets ne repartent jamais vers la page : la liste ne contient que des métadonnées, et le
 * formulaire d'ajout est vidé dès l'envoi.
 */
import { CreditCard, KeyRound, Loader2, Lock, MapPin, Plus, ShieldCheck, Trash2 } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { Button } from "@nous-research/ui/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@nous-research/ui/ui/components/dialog";
import { Input } from "@nous-research/ui/ui/components/input";
import { Label } from "@nous-research/ui/ui/components/label";
import { Select, SelectOption } from "@nous-research/ui/ui/components/select";

import { usePageHeader } from "@/contexts/usePageHeader";
import { GatewayClient } from "@/lib/gatewayClient";
import { cn } from "@/lib/utils";

type Nature = "login" | "payment" | "address";
type Filtre = "tous" | Nature;

interface Element {
  id: string;
  kind: Nature;
  label: string;
  origin?: string | null;
  created_at?: string;
  identifier?: string | null;
  identifier_type?: string | null;
  has_otp?: boolean;
  backend?: string;
}

const FILTRES: { valeur: Filtre; libelle: string }[] = [
  { valeur: "tous", libelle: "Tous" },
  { valeur: "login", libelle: "Identifiants" },
  { valeur: "payment", libelle: "Cartes" },
  { valeur: "address", libelle: "Adresses" },
];

const ICONES = { login: KeyRound, payment: CreditCard, address: MapPin } as const;

const VIDE = {
  label: "",
  origin: "",
  identifier_type: "email",
  identifier: "",
  password: "",
  otp_secret: "",
  card_number: "",
  cardholder_name: "",
  exp_month: "",
  exp_year: "",
  cvc: "",
  address_line1: "",
  address_line2: "",
  city: "",
  postal_code: "",
  country: "",
};
type Formulaire = typeof VIDE;

function hote(origin?: string | null): string {
  return (origin ?? "").replace(/^https?:\/\//, "").replace(/\/$/, "");
}

function detail(e: Element): string {
  const site = hote(e.origin);
  if (e.kind === "login") return [site, e.identifier].filter(Boolean).join(" · ");
  if (e.kind === "payment") return site ? `Carte · ${site}` : "Carte de paiement";
  return "Adresse";
}

/** Le contenu secret envoyé au serveur pour une nature donnée (champs vides retirés). */
function secretDe(nature: Nature, f: Formulaire): Record<string, string> {
  const champs: (keyof Formulaire)[] =
    nature === "login"
      ? ["identifier_type", "identifier", "password", "otp_secret"]
      : nature === "payment"
        ? ["card_number", "cardholder_name", "exp_month", "exp_year", "cvc"]
        : ["address_line1", "address_line2", "city", "postal_code", "country"];
  const sortie: Record<string, string> = {};
  for (const c of champs) if (f[c].trim()) sortie[c] = f[c].trim();
  return sortie;
}

function manquant(nature: Nature, f: Formulaire): string | null {
  if (!f.label.trim()) return "Donnez un nom à cet élément.";
  if (nature === "login") {
    if (!f.origin.trim()) return "Indiquez le site (par exemple https://www.amazon.fr).";
    if (!f.identifier.trim() || !f.password) return "L'identifiant et le mot de passe sont obligatoires.";
  }
  if (nature === "payment" && (!f.card_number.trim() || !f.exp_month.trim() || !f.exp_year.trim() || !f.cvc.trim()))
    return "Le numéro, la date d'expiration et le code de sécurité sont obligatoires.";
  if (nature === "address" && (!f.address_line1.trim() || !f.city.trim() || !f.postal_code.trim() || !f.country.trim()))
    return "L'adresse, la ville, le code postal et le pays sont obligatoires.";
  return null;
}

export default function VaultPage() {
  const { setAfterTitle } = usePageHeader();
  const gwRef = useRef<GatewayClient | null>(null);
  const [connecte, setConnecte] = useState(false);
  const [elements, setElements] = useState<Element[] | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [filtre, setFiltre] = useState<Filtre>("tous");
  const [ajoutOuvert, setAjoutOuvert] = useState(false);
  const [aSupprimer, setASupprimer] = useState<Element | null>(null);

  const requete = useCallback(async <T,>(methode: string, params: Record<string, unknown> = {}) => {
    const gw = gwRef.current;
    if (!gw) throw new Error("non connecté");
    if (gw.connectionState !== "open") await gw.connect();
    return gw.request<T>(methode, params);
  }, []);

  const charger = useCallback(async () => {
    try {
      const r = await requete<{ items: Element[] }>("vault.list");
      setElements(r.items ?? []);
      setErreur(null);
    } catch (e) {
      setElements([]);
      setErreur(`Le Vault n'a pas pu être chargé : ${e instanceof Error ? e.message : String(e)}`);
    }
  }, [requete]);

  useEffect(() => {
    const gw = new GatewayClient();
    gwRef.current = gw;
    let vivant = true;
    gw.connect()
      .then(() => vivant && setConnecte(true))
      .catch((e: unknown) => vivant && setErreur(e instanceof Error ? e.message : String(e)));
    return () => {
      vivant = false;
      gw.close();
      gwRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (connecte) void charger();
  }, [connecte, charger]);

  const nombres = useMemo(() => {
    const n: Record<Filtre, number> = { tous: 0, login: 0, payment: 0, address: 0 };
    for (const e of elements ?? []) {
      n.tous += 1;
      n[e.kind] += 1;
    }
    return n;
  }, [elements]);

  useLayoutEffect(() => {
    setAfterTitle(
      <div className="flex shrink-0 flex-nowrap items-center gap-2">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-accent-strong/15 px-2.5 py-0.5 text-xs font-semibold text-accent-strong">
          <Lock className="h-3 w-3" aria-hidden />
          Visible par vous seul
        </span>
        <nav className="flex shrink-0 flex-nowrap items-center gap-1" aria-label="Filtrer le Vault">
          {FILTRES.map((f) => (
            <button
              key={f.valeur}
              type="button"
              aria-pressed={filtre === f.valeur}
              onClick={() => setFiltre(f.valeur)}
              className={cn(
                "shrink-0 cursor-pointer border px-2 py-0.5 text-xs tracking-wider transition-colors",
                filtre === f.valeur
                  ? "border-foreground/30 text-foreground"
                  : "border-border/50 text-text-secondary hover:border-foreground/30 hover:text-foreground",
              )}
            >
              {f.libelle} <span className="opacity-60">{nombres[f.valeur]}</span>
            </button>
          ))}
        </nav>
      </div>,
    );
    return () => setAfterTitle(null);
  }, [setAfterTitle, filtre, nombres]);

  const visibles = (elements ?? []).filter((e) => filtre === "tous" || e.kind === filtre);

  const supprimer = async () => {
    if (!aSupprimer) return;
    const cible = aSupprimer;
    setASupprimer(null);
    try {
      await requete("vault.remove", { id: cible.id });
      await charger();
    } catch (e) {
      setErreur(`Suppression impossible : ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  return (
    <div className="flex flex-col gap-5 p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-3xl text-sm text-text-secondary">
          Vos identifiants, cartes et adresses, chiffrés sur le serveur Mbiling. L'agent s'en sert pour vous
          connecter ou remplir un formulaire, sans jamais voir un mot de passe. Les clés d'API restent dans
          « Clés et secrets ».
        </p>
        <Button onClick={() => setAjoutOuvert(true)} disabled={!connecte}>
          <Plus className="mr-1.5 h-4 w-4" aria-hidden />
          Ajouter
        </Button>
      </div>

      {erreur && (
        <div role="alert" className="border border-destructive/40 bg-destructive/10 px-4 py-2.5 text-sm">
          {erreur}
        </div>
      )}

      <div className="flex flex-wrap items-start gap-5">
        <section aria-label="Éléments du Vault" className="flex min-w-0 flex-[999_1_480px] flex-col gap-2">
          {elements === null ? (
            <div className="flex items-center gap-2 py-8 text-sm text-text-secondary">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Chargement du Vault…
            </div>
          ) : visibles.length === 0 ? (
            <div className="border border-dashed border-border px-6 py-10 text-center text-sm text-text-secondary">
              {elements.length === 0
                ? "Votre Vault est vide. Ajoutez un identifiant pour que l'agent puisse se connecter à votre place."
                : "Rien dans cette catégorie."}
            </div>
          ) : (
            visibles.map((e) => {
              const Icone = ICONES[e.kind] ?? KeyRound;
              return (
                <div
                  key={e.id}
                  className="flex min-w-0 items-center gap-3 border border-border/50 px-4 py-3 transition-colors hover:border-border"
                >
                  <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-accent-strong/15 text-accent-strong">
                    <Icone className="h-4 w-4" aria-hidden />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold">{e.label}</span>
                      {e.has_otp && (
                        <span className="rounded-full bg-accent-strong/15 px-2 py-px text-[10.5px] font-bold text-accent-strong">
                          2FA auto
                        </span>
                      )}
                    </div>
                    <div className="truncate text-xs text-text-secondary">{detail(e)}</div>
                  </div>
                  <span className="hidden shrink-0 text-xs text-text-tertiary md:block">
                    {e.created_at ? `Ajouté le ${new Date(e.created_at).toLocaleDateString("fr-FR")}` : ""}
                  </span>
                  <Button
                    ghost
                    size="icon"
                    aria-label={`Supprimer ${e.label}`}
                    onClick={() => setASupprimer(e)}
                    className="shrink-0 text-destructive"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden />
                  </Button>
                </div>
              );
            })
          )}
          <p className="mt-1 text-xs text-text-tertiary">
            Les mots de passe ne s'affichent jamais. Pour en changer un, supprimez l'élément et ajoutez-le de nouveau.
          </p>
        </section>

        <aside className="flex max-w-sm flex-[1_1_280px] flex-col gap-3">
          <section className="flex flex-col gap-2.5 border border-border/50 p-4 text-sm">
            <h2 className="flex items-center gap-2 font-bold">
              <ShieldCheck className="h-4 w-4 text-accent-strong" aria-hidden /> Sécurité
            </h2>
            {[
              "Personnel : aucun autre utilisateur, administrateur compris, n'y a accès",
              "Chiffré avec une clé qui n'appartient qu'à vous",
              "Rempli par le serveur, jamais par l'IA",
              "Site vérifié avant chaque remplissage",
            ].map((ligne) => (
              <div key={ligne} className="flex gap-2 text-text-secondary">
                <span className="font-bold text-success" aria-hidden>
                  ✓
                </span>
                {ligne}
              </div>
            ))}
          </section>
        </aside>
      </div>

      <AjoutDialog
        ouvert={ajoutOuvert}
        onFermer={() => setAjoutOuvert(false)}
        onAjoute={async () => {
          setAjoutOuvert(false);
          await charger();
        }}
        requete={requete}
      />

      <Dialog open={aSupprimer !== null} onOpenChange={(o: boolean) => !o && setASupprimer(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Supprimer « {aSupprimer?.label} » ?</DialogTitle>
            <DialogDescription>
              L'élément est effacé de votre Vault. L'agent ne pourra plus s'en servir. Cette action est définitive.
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2 p-4">
            <Button outlined onClick={() => setASupprimer(null)}>
              Annuler
            </Button>
            <Button destructive onClick={() => void supprimer()}>
              Supprimer
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Champ({
  id,
  libelle,
  facultatif,
  children,
}: {
  id: string;
  libelle: string;
  facultatif?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>
        {libelle}
        {facultatif && <span className="font-normal text-text-tertiary"> · facultatif</span>}
      </Label>
      {children}
    </div>
  );
}

function AjoutDialog({
  ouvert,
  onFermer,
  onAjoute,
  requete,
}: {
  ouvert: boolean;
  onFermer: () => void;
  onAjoute: () => Promise<void>;
  requete: <T>(methode: string, params?: Record<string, unknown>) => Promise<T>;
}) {
  const [nature, setNature] = useState<Nature>("login");
  const [f, setF] = useState<Formulaire>(VIDE);
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);

  // Rien ne reste en mémoire de la page une fois la fenêtre fermée.
  useEffect(() => {
    if (!ouvert) {
      setF(VIDE);
      setErreur(null);
      setNature("login");
    }
  }, [ouvert]);

  const champ = (c: keyof Formulaire) => ({
    id: `vault-${c}`,
    value: f[c],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setF((p) => ({ ...p, [c]: e.target.value })),
  });

  const enregistrer = async () => {
    const probleme = manquant(nature, f);
    if (probleme) {
      setErreur(probleme);
      return;
    }
    setEnvoi(true);
    try {
      await requete("vault.add", {
        kind: nature,
        label: f.label.trim(),
        ...(f.origin.trim() ? { origin: f.origin.trim() } : {}),
        secret: secretDe(nature, f),
      });
      setF(VIDE);
      await onAjoute();
    } catch (e) {
      setErreur(e instanceof Error ? e.message : String(e));
    } finally {
      setEnvoi(false);
    }
  };

  return (
    <Dialog open={ouvert} onOpenChange={(o: boolean) => !o && onFermer()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Ajouter au Vault</DialogTitle>
          <DialogDescription>
            Saisie privée : chiffrée dès l'envoi, pour vous seul. Ni l'IA, ni la discussion, ni les journaux, ni un
            autre utilisateur ne la voient.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 p-4">
        <div className="flex gap-1" role="radiogroup" aria-label="Nature de l'élément">
          {(["login", "payment", "address"] as Nature[]).map((n) => (
            <button
              key={n}
              type="button"
              role="radio"
              aria-checked={nature === n}
              onClick={() => setNature(n)}
              className={cn(
                "border px-3 py-1 text-xs font-semibold transition-colors",
                nature === n
                  ? "border-accent-strong bg-accent-strong/15 text-accent-strong"
                  : "border-border/50 text-text-secondary hover:text-foreground",
              )}
            >
              {FILTRES.find((x) => x.valeur === n)?.libelle.replace(/s$/, "")}
            </button>
          ))}
        </div>

        <form
          className="grid gap-3"
          autoComplete="off"
          onSubmit={(e) => {
            e.preventDefault();
            void enregistrer();
          }}
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Champ id="vault-label" libelle="Nom">
              <Input {...champ("label")} placeholder={nature === "login" ? "Amazon" : nature === "payment" ? "Carte pro" : "Bureau"} />
            </Champ>
            <Champ id="vault-origin" libelle="Site" facultatif={nature !== "login"}>
              <Input {...champ("origin")} placeholder="https://www.exemple.com" inputMode="url" />
            </Champ>
          </div>

          {nature === "login" && (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-[140px_1fr]">
                <Champ id="vault-identifier_type" libelle="Type">
                  <Select
                    id="vault-identifier_type"
                    value={f.identifier_type}
                    onValueChange={(v: string) => setF((p) => ({ ...p, identifier_type: v }))}
                  >
                    <SelectOption value="email">E-mail</SelectOption>
                    <SelectOption value="username">Nom d'utilisateur</SelectOption>
                    <SelectOption value="phone">Téléphone</SelectOption>
                  </Select>
                </Champ>
                <Champ id="vault-identifier" libelle="Identifiant">
                  <Input {...champ("identifier")} autoComplete="off" />
                </Champ>
              </div>
              <Champ id="vault-password" libelle="Mot de passe">
                <Input {...champ("password")} type="password" autoComplete="new-password" />
              </Champ>
              <Champ id="vault-otp_secret" libelle="Clé d'authentificateur (2FA)" facultatif>
                <Input
                  {...champ("otp_secret")}
                  type="password"
                  autoComplete="off"
                  placeholder="Clé de configuration ou lien otpauth://"
                />
              </Champ>
            </>
          )}

          {nature === "payment" && (
            <>
              <Champ id="vault-card_number" libelle="Numéro de carte">
                <Input {...champ("card_number")} inputMode="numeric" autoComplete="off" />
              </Champ>
              <Champ id="vault-cardholder_name" libelle="Titulaire" facultatif>
                <Input {...champ("cardholder_name")} autoComplete="off" />
              </Champ>
              <div className="grid grid-cols-3 gap-3">
                <Champ id="vault-exp_month" libelle="Mois">
                  <Input {...champ("exp_month")} placeholder="MM" inputMode="numeric" />
                </Champ>
                <Champ id="vault-exp_year" libelle="Année">
                  <Input {...champ("exp_year")} placeholder="AAAA" inputMode="numeric" />
                </Champ>
                <Champ id="vault-cvc" libelle="Code">
                  <Input {...champ("cvc")} type="password" inputMode="numeric" autoComplete="off" />
                </Champ>
              </div>
            </>
          )}

          {nature === "address" && (
            <>
              <Champ id="vault-address_line1" libelle="Adresse">
                <Input {...champ("address_line1")} />
              </Champ>
              <Champ id="vault-address_line2" libelle="Complément" facultatif>
                <Input {...champ("address_line2")} />
              </Champ>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <Champ id="vault-postal_code" libelle="Code postal">
                  <Input {...champ("postal_code")} />
                </Champ>
                <Champ id="vault-city" libelle="Ville">
                  <Input {...champ("city")} />
                </Champ>
                <Champ id="vault-country" libelle="Pays">
                  <Input {...champ("country")} />
                </Champ>
              </div>
            </>
          )}

          {erreur && (
            <p role="alert" className="text-sm text-destructive">
              {erreur}
            </p>
          )}

          <div className="mt-1 flex justify-end gap-2">
            <Button type="button" outlined onClick={onFermer}>
              Annuler
            </Button>
            <Button type="submit" disabled={envoi}>
              {envoi && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden />}
              Enregistrer
            </Button>
          </div>
        </form>
        </div>
      </DialogContent>
    </Dialog>
  );
}
