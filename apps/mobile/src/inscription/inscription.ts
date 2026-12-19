/**
 * Inscription à Mbiling depuis l'application : la même suite d'étapes que le site public
 * (site/assets/site.js, dessinerInscription), avec les mêmes questions, contrôles, messages,
 * adresses et corps de requête. Les réglages viennent du serveur (Management → Inscription) ;
 * le serveur revérifie tout à la création du compte. Fonctions pures, réseau injecté.
 */
import { t, type CleTexte } from '@/i18n';

export type Mode = 'email' | 'telephone' | 'identifiant';
export type RegleChamp = 'obligatoire' | 'facultatif' | 'masque';
export type Pays = { code: string; nom: string; indicatif: string };

export type Configuration = {
  ouverte: boolean;
  modes: Mode[];
  google: boolean;
  indicatif_defaut: string;
  mot_de_passe_min: number;
  code_minutes: number;
  champs: Partial<Record<'pays' | 'ville' | 'telephone', RegleChamp>>;
  pays_defaut: string;
  pays: Pays[];
};

export type Etape = 'nom' | 'lieu' | 'identite' | 'telephone' | 'mdp';

export type NomChamp =
  | 'nom'
  | 'pays'
  | 'ville'
  | 'email'
  | 'telephone'
  | 'code'
  | 'identifiant'
  | 'indicatif'
  | 'telephone_contact'
  | 'mot_de_passe'
  | 'confirmation';

export type Saisie = Record<NomChamp | 'site_web', string>;

/** Message sous un champ : rien, vert (ok) ou rouge (erreur). */
export type EtatChamp = { classe: '' | 'ok' | 'erreur'; texte: string };
export type Etats = Partial<Record<NomChamp, EtatChamp>>;

/** Réponse de /management/public/inscription/disponible (null : pas de réponse lisible). */
export type Disponibilite = {
  disponible?: boolean;
  format?: boolean;
  message?: string;
  erreur?: string;
} | null;

export type Requete = (url: string, init?: RequestInit) => Promise<Response>;

const MODES_CONNUS: Mode[] = ['email', 'telephone', 'identifiant'];
const REGLES: RegleChamp[] = ['obligatoire', 'facultatif', 'masque'];
const texte = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');

/** Remplace {cle} dans un texte traduit. */
export function remplir(modele: string, valeurs: Record<string, string | number>): string {
  return modele.replace(/\{(\w+)\}/g, (tout, cle: string) => (cle in valeurs ? String(valeurs[cle]) : tout));
}

/** « Créons votre [espace] » → morceaux, le texte entre crochets s'affiche en or. */
export function morceauxOr(modele: string): { texte: string; or: boolean }[] {
  return modele
    .split(/(\[[^\]]*\])/)
    .filter((m) => m !== '')
    .map((m) => (m.startsWith('[') && m.endsWith(']') ? { texte: m.slice(1, -1), or: true } : { texte: m, or: false }));
}

// --- Configuration ------------------------------------------------------------------------------

export function lireConfiguration(corps: unknown): Configuration | null {
  if (!corps || typeof corps !== 'object') return null;
  const b = corps as Record<string, unknown>;
  const champsBruts = (b.champs && typeof b.champs === 'object' ? b.champs : {}) as Record<string, unknown>;
  const champs: Configuration['champs'] = {};
  for (const k of ['pays', 'ville', 'telephone'] as const) {
    const v = champsBruts[k];
    if (REGLES.includes(v as RegleChamp)) champs[k] = v as RegleChamp;
  }
  const min = Number(b.mot_de_passe_min);
  return {
    ouverte: b.ouverte === true,
    modes: (Array.isArray(b.modes) ? b.modes : []).filter((m): m is Mode => MODES_CONNUS.includes(m as Mode)),
    google: b.google === true,
    indicatif_defaut: texte(b.indicatif_defaut),
    // Comme le site : `c.mot_de_passe_min || 8`.
    mot_de_passe_min: Number.isFinite(min) && min > 0 ? min : 8,
    code_minutes: Number(b.code_minutes) || 10,
    champs,
    pays_defaut: texte(b.pays_defaut),
    pays: (Array.isArray(b.pays) ? b.pays : [])
      .filter((p): p is Record<string, unknown> => !!p && typeof p === 'object')
      .map((p) => ({ code: texte(p.code), nom: texte(p.nom), indicatif: texte(p.indicatif) }))
      .filter((p) => p.code !== ''),
  };
}

export const estDemande = (c: Configuration, k: 'pays' | 'ville' | 'telephone') => !!c.champs[k] && c.champs[k] !== 'masque';
export const estObligatoire = (c: Configuration, k: 'pays' | 'ville' | 'telephone') => c.champs[k] === 'obligatoire';
export const estFacultatif = (c: Configuration, k: 'pays' | 'ville' | 'telephone') => c.champs[k] === 'facultatif';

export function paysDefaut(c: Configuration): Pays | undefined {
  return c.pays.find((p) => p.code === c.pays_defaut);
}

/** Code pays de départ : celui du pays par défaut, sinon l'indicatif par défaut des réglages. */
export function indicatifDefaut(c: Configuration): string {
  const p = paysDefaut(c);
  return p ? p.indicatif : c.indicatif_defaut || '';
}

export function saisieInitiale(c: Configuration): Saisie {
  const indicatif = indicatifDefaut(c);
  return {
    nom: '',
    pays: paysDefaut(c) ? c.pays_defaut : '',
    ville: '',
    email: '',
    telephone: '',
    code: '',
    identifiant: '',
    indicatif: indicatif ? `+${indicatif}` : '',
    telephone_contact: '',
    mot_de_passe: '',
    confirmation: '',
    site_web: '',
  };
}

// --- Étapes -------------------------------------------------------------------------------------

export function etapesVisibles(c: Configuration, mode: Mode | undefined): Etape[] {
  return [
    'nom',
    ...(estDemande(c, 'pays') || estDemande(c, 'ville') ? (['lieu'] as Etape[]) : []),
    'identite',
    ...(estDemande(c, 'telephone') && mode !== 'telephone' ? (['telephone'] as Etape[]) : []),
    'mdp',
  ];
}

/** Premier mot du nom saisi (30 caractères au plus). */
export function prenom(nom: string): string {
  return (nom.trim().split(/\s+/)[0] || '').slice(0, 30);
}

/** Ce que Mbiling demande à chaque étape, et une ligne d'aide. */
export function question(etape: Etape, nom: string, minimum: number): [string, string] {
  const p = prenom(nom);
  switch (etape) {
    case 'nom':
      return [t('inscription.question.nom'), t('inscription.aide.nom')];
    case 'lieu':
      return [p ? remplir(t('inscription.question.lieuPrenom'), { prenom: p }) : t('inscription.question.lieu'), t('inscription.aide.lieu')];
    case 'identite':
      return [t('inscription.question.identite'), t('inscription.aide.identite')];
    case 'telephone':
      return [p ? remplir(t('inscription.question.telephonePrenom'), { prenom: p }) : t('inscription.question.telephone'), t('inscription.aide.telephone')];
    case 'mdp':
      return [t('inscription.question.mdp'), remplir(t('inscription.aide.mdp'), { min: minimum })];
  }
}

const sansAccents = (v: string) => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

/** Recherche dans la liste des pays : nom (sans tenir compte des accents), code ou indicatif. */
export function filtrerPays(pays: Pays[], recherche: string): Pays[] {
  const r = sansAccents(recherche).replace(/^\+/, '');
  if (!r) return pays;
  return pays.filter((p) => sansAccents(p.nom).includes(r) || p.code.toLowerCase() === r || p.indicatif.startsWith(r));
}

/** Code pays retenu : celui saisi, sinon celui du pays choisi. */
export function indicatifChoisi(c: Configuration, s: Saisie): string {
  const saisi = s.indicatif.trim();
  if (saisi) return saisi;
  const p = c.pays.find((x) => x.code === s.pays);
  return p?.indicatif ? `+${p.indicatif}` : '';
}

/** Changer de pays met à jour le code pays (qui reste modifiable). */
export function choisirPays(c: Configuration, s: Saisie, code: string): Saisie {
  const p = c.pays.find((x) => x.code === code);
  return { ...s, pays: code, ...(p?.indicatif ? { indicatif: `+${p.indicatif}` } : {}) };
}

/** Exemple affiché dans le champ téléphone de l'étape « identité ». */
export function exempleTelephone(c: Configuration, s: Saisie): string {
  const p = c.pays.find((x) => x.code === s.pays);
  return `+${p ? p.indicatif : indicatifDefaut(c)} 07 00 00 00 00`;
}

/** Réponse déjà donnée à une étape, en pastille (vide : pas de pastille). */
export function reponseDe(etape: Etape, c: Configuration, mode: Mode | undefined, s: Saisie): string {
  if (etape === 'nom') return s.nom.trim();
  if (etape === 'lieu') {
    const p = estDemande(c, 'pays') ? c.pays.find((x) => x.code === s.pays)?.nom : undefined;
    const v = estDemande(c, 'ville') ? s.ville.trim() : '';
    return [p, v].filter(Boolean).join(' · ');
  }
  if (etape === 'identite') return mode ? s[mode].trim() : '';
  if (etape === 'telephone') {
    const n = s.telephone_contact.trim();
    return n ? `${indicatifChoisi(c, s)} ${n}` : '';
  }
  return '';
}

/** Étape où se trouve un champ (pour revenir sur une erreur du serveur). */
export function etapeDuChamp(nom: string, mode: Mode | undefined): Etape {
  if (['pays', 'ville'].includes(nom)) return 'lieu';
  if (['indicatif', 'telephone_contact'].includes(nom)) return mode === 'telephone' ? 'lieu' : 'telephone';
  if (['mot_de_passe', 'confirmation'].includes(nom)) return 'mdp';
  if (nom === 'nom') return 'nom';
  return 'identite';
}

// --- Mot de passe -------------------------------------------------------------------------------

/** Points de la jauge (0 à 4), comme `mesurer()` du site. */
export function pointsMotDePasse(v: string, minimum: number): number {
  if (!v) return 0;
  const n = (b: boolean) => (b ? 1 : 0);
  return Math.min(
    4,
    n(v.length >= minimum) +
      n(v.length >= minimum + 4) +
      n(/[a-z]/.test(v) && /[A-Z]/.test(v)) +
      n(/\d/.test(v)) +
      n(/[^\w\s]/.test(v)),
  );
}

const NIVEAUX: CleTexte[] = [
  'inscription.mdp.niveau0',
  'inscription.mdp.niveau1',
  'inscription.mdp.niveau2',
  'inscription.mdp.niveau3',
  'inscription.mdp.niveau4',
];

export function etatMotDePasse(v: string, minimum: number): EtatChamp {
  if (!v) return { classe: '', texte: remplir(t('inscription.mdp.minimum'), { min: minimum }) };
  if (v.length < minimum) return { classe: 'erreur', texte: remplir(t('inscription.mdp.encore'), { n: minimum - v.length }) };
  return { classe: 'ok', texte: t(NIVEAUX[Math.min(4, pointsMotDePasse(v, minimum))]) };
}

/** Message de la confirmation (rien tant qu'elle est vide). */
export function etatConfirmation(mdp: string, conf: string): EtatChamp | null {
  if (!conf) return null;
  return conf === mdp
    ? { classe: 'ok', texte: t('inscription.confirmation.identiques') }
    : { classe: 'erreur', texte: t('inscription.confirmation.differents') };
}

// --- Disponibilité ------------------------------------------------------------------------------

/** Ce que montre une réponse de disponibilité ; `pris` : message à retenir (déjà utilisé). */
export function lireDisponibilite(nom: Mode, r: Disponibilite): { valide: boolean; etat: EtatChamp; pris?: string } {
  if (!r) return { valide: true, etat: { classe: '', texte: '' } };
  if (r.erreur) return { valide: false, etat: { classe: 'erreur', texte: r.erreur } };
  if (r.disponible) {
    return {
      valide: true,
      etat: { classe: 'ok', texte: nom === 'identifiant' ? t('inscription.dispo.nomLibre') : t('inscription.dispo.libre') },
    };
  }
  const message = r.message || '';
  return { valide: false, etat: { classe: 'erreur', texte: message }, pris: message };
}

// --- Contrôle d'une étape -----------------------------------------------------------------------

export type Controle = {
  valide: boolean;
  /** Messages à afficher sous les champs. */
  etats: Etats;
  /** Champ où mettre le curseur. */
  focus?: NomChamp;
  /** Mise à jour des valeurs déjà prises (après une vérification). */
  pris?: Partial<Record<Mode, string>>;
};

export type ContexteControle = {
  config: Configuration;
  mode: Mode;
  saisie: Saisie;
  pris: Partial<Record<Mode, string>>;
  /** Le champ du code SMS est affiché (le code a été demandé). */
  codeDemande: boolean;
  disponibilite: (champ: Mode, valeur: string) => Promise<Disponibilite>;
};

const refus = (nom: NomChamp, cle: CleTexte | { texte: string }): Controle => ({
  valide: false,
  etats: { [nom]: { classe: 'erreur', texte: typeof cle === 'string' ? t(cle) : cle.texte } },
  focus: nom,
});

const MESSAGE_VIDE: Record<Mode, CleTexte> = {
  email: 'inscription.erreur.email',
  telephone: 'inscription.erreur.telephone',
  identifiant: 'inscription.erreur.identifiant',
};

/** Contrôle avant de passer à l'étape suivante (le serveur refait tout à la fin). */
export async function controlerEtape(etape: Etape, x: ContexteControle): Promise<Controle> {
  const { config: c, mode, saisie: s } = x;
  const minimum = c.mot_de_passe_min;
  if (etape === 'lieu') {
    if (estDemande(c, 'pays') && estObligatoire(c, 'pays') && !s.pays) return refus('pays', 'inscription.erreur.pays');
    const ville = estDemande(c, 'ville') ? s.ville.trim() : '';
    if (estDemande(c, 'ville') && estObligatoire(c, 'ville') && !ville) return refus('ville', 'inscription.erreur.ville');
    if (ville && !/^[^\d_]*\p{L}[^\d_]*$/u.test(ville)) return refus('ville', 'inscription.erreur.villeLettres');
  }
  if (etape === 'identite') {
    const valeur = s[mode].trim();
    if (!valeur) return refus(mode, MESSAGE_VIDE[mode]);
    if (x.pris[mode]) return refus(mode, { texte: x.pris[mode] as string });
    if (mode === 'telephone') {
      if (!x.codeDemande) return refus('telephone', 'inscription.erreur.codeDemande');
      if (!/^\d{6}$/.test(s.code.trim())) return refus('code', 'inscription.erreur.code6');
      return { valide: true, etats: {} };
    }
    const r = await x.disponibilite(mode, valeur);
    const lu = lireDisponibilite(mode, r);
    const pris = lu.pris !== undefined ? { ...x.pris, [mode]: lu.pris } : undefined;
    if (!lu.valide) return { valide: false, etats: { [mode]: lu.etat }, focus: mode, pris };
    if (r && r.format === false) return { ...refus(mode, { texte: r.message || '' }), pris };
    return { valide: true, etats: { [mode]: lu.etat } };
  }
  if (etape === 'telephone') {
    const numero = s.telephone_contact.trim();
    if (estObligatoire(c, 'telephone') && !numero) return refus('telephone_contact', 'inscription.erreur.telephoneContact');
    if (numero && numero.replace(/\D/g, '').length < 6) return refus('telephone_contact', 'inscription.erreur.numeroCourt');
    if (numero && !/^\+?\d{1,4}$/.test(indicatifChoisi(c, s).replace(/\s/g, ''))) return refus('indicatif', 'inscription.erreur.indicatif');
  }
  if (etape === 'mdp') {
    if (s.mot_de_passe.length < minimum) {
      return { valide: false, etats: { mot_de_passe: etatMotDePasse(s.mot_de_passe, minimum) }, focus: 'mot_de_passe' };
    }
    if (s.mot_de_passe !== s.confirmation) return refus('confirmation', 'inscription.confirmation.differents');
  }
  return { valide: true, etats: {} };
}

// --- Envoi --------------------------------------------------------------------------------------

/** Corps de POST /management/public/inscription, champ pour champ comme le site. */
export function corpsInscription(c: Configuration, mode: Mode, s: Saisie): Record<string, string> {
  return {
    mode,
    [mode]: s[mode],
    nom: s.nom,
    mot_de_passe: s.mot_de_passe,
    code: s.code || '',
    site_web: s.site_web, // champ piège : toujours vide pour un humain
    pays: estDemande(c, 'pays') ? s.pays || '' : '',
    ville: estDemande(c, 'ville') ? s.ville || '' : '',
    indicatif: indicatifChoisi(c, s),
    telephone_contact: mode === 'telephone' ? '' : s.telephone_contact || '',
  };
}

export type IssueErreur =
  | { etape: Etape; champ: NomChamp; message: string }
  | { message: string };

const CHAMPS: NomChamp[] = [
  'nom', 'pays', 'ville', 'email', 'telephone', 'code', 'identifiant', 'indicatif', 'telephone_contact', 'mot_de_passe', 'confirmation',
];

/** Erreur du serveur : retour à l'étape du champ en cause, sinon message général. */
export function issueErreur(corps: { erreur?: string; champ?: string }, c: Configuration, mode: Mode): IssueErreur {
  const message = corps.erreur || t('inscription.erreur.creation');
  const champ = corps.champ;
  if (champ && CHAMPS.includes(champ as NomChamp)) {
    const nom = champ as NomChamp;
    const absent = (nom === 'pays' && !estDemande(c, 'pays')) || (nom === 'ville' && !estDemande(c, 'ville'));
    const etape = etapeDuChamp(nom, mode);
    if (!absent && etapesVisibles(c, mode).includes(etape) && corps.erreur) return { etape, champ: nom, message: corps.erreur };
  }
  return { message };
}

/** Origine (schéma + hôte + port) d'une adresse : https://exemple.com/x/ → https://exemple.com. */
export function origineDe(adresse: string): string {
  const m = /^([a-z][a-z0-9+.-]*:\/\/[^/?#]+)/i.exec(adresse.trim());
  return m ? m[1].toLowerCase() : adresse.trim().replace(/\/+$/, '');
}

const base = (serveur: string) => serveur.replace(/\/+$/, '');

/** Réglages publics de l'inscription (null : injoignable ou illisible). */
export async function chargerConfiguration(requete: Requete, serveur: string): Promise<Configuration | null> {
  try {
    const r = await requete(`${base(serveur)}/management/public/inscription`, {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    });
    return r.ok ? lireConfiguration(await r.json()) : null;
  } catch {
    return null;
  }
}

export function adresseDisponibilite(serveur: string, champ: Mode, valeur: string): string {
  return `${base(serveur)}/management/public/inscription/disponible?champ=${champ}&valeur=${encodeURIComponent(valeur)}`;
}

export async function verifierDisponibilite(requete: Requete, serveur: string, champ: Mode, valeur: string): Promise<Disponibilite> {
  try {
    const r = await requete(adresseDisponibilite(serveur, champ, valeur), { cache: 'no-store' });
    return (await r.json()) as Disponibilite;
  } catch {
    return null;
  }
}

export type Reponse = { statut: number; corps: Record<string, unknown> & { erreur?: string; champ?: string } };

/**
 * POST JSON vers le serveur. Le serveur n'accepte ces envois que si l'en-tête Origin est sa
 * propre origine (`depuis_le_site` dans inscription.py), ce qu'un navigateur ajoute de lui-même
 * sur le site. L'application n'a pas d'origine : elle envoie celle du serveur, explicitement.
 */
export async function poster(requete: Requete, serveur: string, chemin: string, corps: unknown): Promise<Reponse> {
  try {
    const r = await requete(`${base(serveur)}${chemin}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', Origin: origineDe(serveur) },
      body: JSON.stringify(corps),
    });
    const lu = await r.json().catch(() => ({}));
    return { statut: r.status, corps: lu && typeof lu === 'object' ? (lu as Reponse['corps']) : {} };
  } catch {
    return { statut: 0, corps: { erreur: t('inscription.erreur.reseau') } };
  }
}

export const CHEMIN_INSCRIPTION = '/management/public/inscription';
export const CHEMIN_CODE = '/management/public/inscription/code';
/** Délai avant de vérifier si l'email, le numéro ou le nom est déjà pris (comme le site). */
export const ATTENTE_DISPONIBILITE_MS = 450;
/** Délai avant de pouvoir redemander un code SMS. */
export const ATTENTE_RENVOI_S = 60;
