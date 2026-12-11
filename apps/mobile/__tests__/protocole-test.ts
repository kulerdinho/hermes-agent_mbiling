import {
  base64url,
  base64VersBase64url,
  doitRenouveler,
  lireJetons,
  lireRetour,
  prenom,
  urlAutorisation,
} from '@/auth/protocole';

describe('protocole de connexion', () => {
  it('encode en base64url sans remplissage (vecteurs RFC 4648)', () => {
    const octets = (s: string) => new Uint8Array([...s].map((ch) => ch.charCodeAt(0)));
    expect(base64url(octets(''))).toBe('');
    expect(base64url(octets('f'))).toBe('Zg');
    expect(base64url(octets('fo'))).toBe('Zm8');
    expect(base64url(octets('foo'))).toBe('Zm9v');
    expect(base64url(octets('foob'))).toBe('Zm9vYg');
    expect(base64url(new Uint8Array([0xfb, 0xff]))).toBe('-_8');
    expect(base64VersBase64url('ab+/cd==')).toBe('ab-_cd');
  });

  it("construit l'adresse d'autorisation de la cellule", () => {
    const url = new URL(
      urlAutorisation('https://cellule.test', { challenge: 'CH', etat: 'ET', retour: 'mbiling://connexion' }),
    );
    expect(url.origin + url.pathname).toBe('https://cellule.test/auth/native/authorize');
    expect(url.searchParams.get('code_challenge')).toBe('CH');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('redirect_uri')).toBe('mbiling://connexion');
    expect(url.searchParams.get('state')).toBe('ET');
  });

  it("lit le code de retour et refuse un état qui n'est pas le sien", () => {
    expect(lireRetour('mbiling://connexion?code=C1&state=E1', 'E1')).toEqual({ type: 'code', code: 'C1' });
    expect(lireRetour('mbiling://connexion?code=C1&state=AUTRE', 'E1')).toEqual({ type: 'erreur', raison: 'etat' });
    expect(lireRetour('mbiling://connexion?error=access_denied&state=E1', 'E1')).toEqual({ type: 'erreur', raison: 'refus' });
    expect(lireRetour('mbiling://connexion', 'E1')).toEqual({ type: 'erreur', raison: 'incomplet' });
  });

  it('lit les jetons et refuse une réponse sans jeton', () => {
    expect(
      lireJetons({ access_token: 'A', refresh_token: 'R', expires_at: 100, provider: 'p', user_id: 'u' }),
    ).toEqual({ acces: 'A', renouvellement: 'R', expireA: 100, fournisseur: 'p', utilisateur: 'u' });
    expect(() => lireJetons({ refresh_token: 'R' })).toThrow();
  });

  it("renouvelle seulement quand l'expiration approche", () => {
    const j = { acces: 'A', renouvellement: 'R', expireA: 1000, fournisseur: '', utilisateur: '' };
    expect(doitRenouveler(j, 900, 60)).toBe(false);
    expect(doitRenouveler(j, 950, 60)).toBe(true);
    expect(doitRenouveler({ ...j, expireA: 0 }, 5000, 60)).toBe(false);
  });

  it('affiche le prénom, sinon le début de l’email', () => {
    expect(prenom({ utilisateur: 'u', email: 'jo@x.com', nom: 'Josué Mbili' })).toBe('Josué');
    expect(prenom({ utilisateur: 'u', email: 'jo@x.com', nom: ' ' })).toBe('jo');
    expect(prenom(null)).toBe('');
  });
});
