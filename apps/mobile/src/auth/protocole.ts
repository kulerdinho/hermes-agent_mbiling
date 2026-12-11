/**
 * Connexion native au Cloud Mbiling (RFC 8252 + PKCE), comme le Desktop.
 *
 * Le téléphone ne parle jamais directement au serveur de comptes : il passe par la cellule, qui
 * l'envoie vers la page de connexion Mbiling puis lui rend un code à usage unique. Le code ne
 * sert qu'avec le vérificateur PKCE, qui ne quitte jamais le téléphone.
 *
 *   1. ouvrir   GET  {serveur}/auth/native/authorize?code_challenge=…&redirect_uri=mbiling://connexion
 *   2. retour   mbiling://connexion?code=…&state=…
 *   3. échanger POST {serveur}/auth/native/token   { code, code_verifier }
 *   4. renouveler POST {serveur}/auth/native/refresh { refresh_token, provider }
 *
 * Ce fichier ne contient que des fonctions pures (testées sans réseau).
 */

export type Jetons = {
  acces: string;
  renouvellement: string;
  /** Fin de validité du jeton d'accès, en secondes depuis 1970 (0 = inconnue). */
  expireA: number;
  fournisseur: string;
  utilisateur: string;
};

export type Profil = {
  utilisateur: string;
  email: string;
  nom: string;
};

export type ResultatRetour =
  | { type: 'code'; code: string }
  | { type: 'erreur'; raison: 'etat' | 'refus' | 'incomplet' };

/** Encode des octets en base64url sans remplissage (RFC 4648 § 5). */
export function base64url(octets: Uint8Array): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let sortie = '';
  let i = 0;
  for (; i + 2 < octets.length; i += 3) {
    const n = (octets[i] << 16) | (octets[i + 1] << 8) | octets[i + 2];
    sortie += alphabet[(n >> 18) & 63] + alphabet[(n >> 12) & 63] + alphabet[(n >> 6) & 63] + alphabet[n & 63];
  }
  const reste = octets.length - i;
  if (reste === 1) {
    const n = octets[i] << 16;
    sortie += alphabet[(n >> 18) & 63] + alphabet[(n >> 12) & 63];
  } else if (reste === 2) {
    const n = (octets[i] << 16) | (octets[i + 1] << 8);
    sortie += alphabet[(n >> 18) & 63] + alphabet[(n >> 12) & 63] + alphabet[(n >> 6) & 63];
  }
  return sortie;
}

/** Convertit du base64 classique en base64url sans remplissage. */
export function base64VersBase64url(b64: string): string {
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function urlAutorisation(
  serveur: string,
  p: { challenge: string; etat: string; retour: string },
): string {
  const params = new URLSearchParams({
    code_challenge: p.challenge,
    code_challenge_method: 'S256',
    redirect_uri: p.retour,
    state: p.etat,
  });
  return `${serveur}/auth/native/authorize?${params.toString()}`;
}

/** Lit l'adresse de retour reçue par l'application et vérifie l'état (protection CSRF). */
export function lireRetour(url: string, etatAttendu: string): ResultatRetour {
  const debut = url.indexOf('?');
  const params = new URLSearchParams(debut >= 0 ? url.slice(debut + 1).split('#')[0] : '');
  if (params.get('error')) return { type: 'erreur', raison: 'refus' };
  const code = params.get('code');
  const etat = params.get('state');
  if (!code || !etat) return { type: 'erreur', raison: 'incomplet' };
  if (etat !== etatAttendu) return { type: 'erreur', raison: 'etat' };
  return { type: 'code', code };
}

function texte(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

/** Lit la réponse de /auth/native/token ou /auth/native/refresh. */
export function lireJetons(corps: unknown): Jetons {
  const c = (corps ?? {}) as Record<string, unknown>;
  const acces = texte(c.access_token);
  const renouvellement = texte(c.refresh_token);
  if (!acces) throw new Error('Réponse de connexion sans jeton.');
  const expire = typeof c.expires_at === 'number' && Number.isFinite(c.expires_at) ? c.expires_at : 0;
  return {
    acces,
    renouvellement,
    expireA: expire,
    fournisseur: texte(c.provider),
    utilisateur: texte(c.user_id),
  };
}

/** Lit la réponse de /api/auth/me. */
export function lireProfil(corps: unknown): Profil {
  const c = (corps ?? {}) as Record<string, unknown>;
  return { utilisateur: texte(c.user_id), email: texte(c.email), nom: texte(c.display_name) };
}

/**
 * Vrai s'il faut renouveler le jeton d'accès avant de s'en servir : il expire dans moins de
 * `marge` secondes. Une date inconnue (0) ne déclenche rien : le serveur dira 401 au besoin.
 */
export function doitRenouveler(jetons: Jetons, maintenantSec: number, margeSec: number): boolean {
  return jetons.expireA > 0 && jetons.expireA - maintenantSec < margeSec;
}

/** Prénom à afficher : le nom donné par le serveur, sinon le début de l'adresse email. */
export function prenom(profil: Profil | null): string {
  if (!profil) return '';
  const nom = profil.nom.trim();
  if (nom) return nom.split(/\s+/)[0];
  return profil.email.split('@')[0] ?? '';
}
