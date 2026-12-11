/**
 * Garde la discussion de Mbiling Web reliée à l'agent : si la liaison tombe (cellule redémarrée
 * après une mise à jour ou l'installation d'un module, réseau coupé, PC en veille) ou ne s'ouvre
 * pas, on recommence seul, avec l'attente croissante partagée par tous les clients Mbiling
 * (`reconnectBackoffDelayMs`), et tout de suite quand le réseau revient ou que l'onglet redevient
 * visible. Sans cela, la page restait sur « Connexion à l'agent… » jusqu'à un rechargement.
 */
import { isStableOpen, reconnectBackoffDelayMs, type ConnectionState } from "@mbiling/shared";

export interface ClientReconnectable {
  connect(): Promise<void>;
  onState(handler: (state: ConnectionState) => void): () => void;
  readonly connectionState: ConnectionState;
}

export interface RappelsReconnexion {
  /** Liaison ouverte ; `reprise` vaut vrai à partir de la deuxième ouverture. */
  ouvert?: (reprise: boolean) => void;
  /** Liaison perdue, ou tentative manquée : une nouvelle tentative est prévue. */
  coupe?: () => void;
}

export interface OptionsReconnexion {
  /** Attente avant la première nouvelle tentative (ms), doublée ensuite jusqu'au plafond. */
  attenteMs?: number;
  plafondMs?: number;
  /** Fenêtre et document à écouter (réseau revenu, onglet visible) ; remplacés dans les tests. */
  fenetre?: Ecoute;
  document?: Ecoute & { readonly visibilityState: DocumentVisibilityState };
}

interface Ecoute {
  addEventListener(type: string, rappel: () => void): void;
  removeEventListener(type: string, rappel: () => void): void;
}

/** Ouvre la liaison et la rouvre chaque fois qu'elle tombe. Renvoie la fonction qui arrête tout. */
export function garderRelie(
  client: ClientReconnectable,
  rappels: RappelsReconnexion = {},
  options: OptionsReconnexion = {},
): () => void {
  const fenetre = options.fenetre ?? (typeof window === "undefined" ? undefined : window);
  const doc = options.document ?? (typeof document === "undefined" ? undefined : document);
  let arrete = false;
  let tentative = 0;
  let minuteur: ReturnType<typeof setTimeout> | null = null;
  let ouvertA: number | null = null;
  let dejaOuvert = false;

  const essayer = () => {
    minuteur = null;
    if (arrete) return;
    client.connect().catch(() => {
      if (arrete) return;
      rappels.coupe?.();
      planifier();
    });
  };

  const planifier = () => {
    if (arrete || minuteur !== null) return;
    const attente = reconnectBackoffDelayMs(tentative, { baseDelayMs: options.attenteMs ?? 500, capMs: options.plafondMs ?? 15_000 });
    tentative += 1;
    minuteur = setTimeout(essayer, attente);
  };

  const desabonner = client.onState((etat) => {
    if (arrete) return;
    if (etat === "open") {
      ouvertA = Date.now();
      rappels.ouvert?.(dejaOuvert);
      dejaOuvert = true;
      return;
    }
    if (etat !== "closed" && etat !== "error") return;
    if (ouvertA !== null) {
      // Une liaison qui s'ouvre puis tombe aussitôt compte comme un échec : l'attente continue de croître.
      if (isStableOpen(ouvertA)) tentative = 0;
      ouvertA = null;
      rappels.coupe?.();
    }
    planifier();
  });

  // Réseau revenu, onglet de nouveau affiché : inutile d'attendre la fin du délai.
  const maintenant = () => {
    if (arrete || client.connectionState === "open" || client.connectionState === "connecting") return;
    if (minuteur !== null) clearTimeout(minuteur);
    essayer();
  };
  const siVisible = () => {
    if (doc?.visibilityState === "visible") maintenant();
  };
  fenetre?.addEventListener("online", maintenant);
  doc?.addEventListener("visibilitychange", siVisible);

  essayer();

  return () => {
    arrete = true;
    if (minuteur !== null) clearTimeout(minuteur);
    minuteur = null;
    desabonner();
    fenetre?.removeEventListener("online", maintenant);
    doc?.removeEventListener("visibilitychange", siVisible);
  };
}
