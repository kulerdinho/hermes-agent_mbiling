import { GestionSession, type Coffre, type Dependances, type ResultatNavigateur } from '@/auth/gestionSession';
import type { Jetons } from '@/auth/protocole';

/**
 * Faux Cloud : rejoue les routes de connexion native de la cellule (autorisation, échange du code
 * avec vérification PKCE, renouvellement, identité) pour tester le moteur de session de bout en bout.
 */
class FauxCloud {
  sessionsValides = new Set<string>();
  renouvellementsValides = new Set<string>();
  enPanne = false;
  appels: string[] = [];
  private codes = new Map<string, string>();
  private compteur = 0;

  /** Ce que fait le navigateur : la cellule renvoie vers l'application avec un code. */
  autoriser(url: string): string {
    const params = new URL(url).searchParams;
    const code = `code-${++this.compteur}`;
    this.codes.set(code, params.get('code_challenge') ?? '');
    return `${params.get('redirect_uri')}?code=${code}&state=${params.get('state')}`;
  }

  private emettre(): Response {
    const n = ++this.compteur;
    this.sessionsValides.add(`acces-${n}`);
    this.renouvellementsValides.add(`renouv-${n}`);
    return Response.json({
      access_token: `acces-${n}`,
      refresh_token: `renouv-${n}`,
      token_type: 'Bearer',
      expires_at: 2_000_000_000,
      provider: 'comptes',
      user_id: 'u-1',
    });
  }

  requete: typeof fetch = async (entree, init) => {
    const url = new URL(String(entree));
    this.appels.push(url.pathname);
    if (this.enPanne) throw new TypeError('Network request failed');
    const corps = init?.body ? JSON.parse(String(init.body)) : {};
    if (url.pathname === '/auth/native/token') {
      const attendu = this.codes.get(corps.code);
      this.codes.delete(corps.code);
      // Le faux Cloud stocke le challenge attendu : le vérificateur haché doit le redonner.
      if (attendu === undefined || attendu !== `sha(${corps.code_verifier})`) return new Response('{}', { status: 400 });
      return this.emettre();
    }
    if (url.pathname === '/auth/native/refresh') {
      if (!this.renouvellementsValides.delete(corps.refresh_token)) return Response.json({ error: 'session_expired' }, { status: 401 });
      return this.emettre();
    }
    if (url.pathname === '/api/auth/me') {
      const jeton = new Headers(init?.headers).get('Authorization')?.replace('Bearer ', '') ?? '';
      if (!this.sessionsValides.has(jeton)) return new Response('{}', { status: 401 });
      return Response.json({ user_id: 'u-1', email: 'josue@exemple.com', display_name: 'Josué Mbili' });
    }
    return new Response('{}', { status: 404 });
  };

  /** Le téléphone est révoqué depuis le Web : plus aucun jeton ne vaut. */
  revoquer(): void {
    this.sessionsValides.clear();
    this.renouvellementsValides.clear();
  }
}

class FauxCoffre implements Coffre {
  contenu: Jetons | null = null;
  async lire() {
    return this.contenu;
  }
  async ecrire(j: Jetons) {
    this.contenu = j;
  }
  async effacer() {
    this.contenu = null;
  }
}

function monter(cloud: FauxCloud, coffre = new FauxCoffre(), navigateur?: (url: string) => ResultatNavigateur) {
  let octet = 0;
  const deps: Dependances = {
    serveur: 'https://cellule.test',
    retour: 'mbiling://connexion',
    requete: cloud.requete,
    coffre,
    ouvrirConnexion: async (url) => navigateur?.(url) ?? { type: 'succes', url: cloud.autoriser(url) },
    aleatoire: (n) => new Uint8Array(n).fill(++octet),
    sha256Base64: async (texte) => `sha(${texte})`,
    maintenantMs: () => 1_000_000,
  };
  return { gestion: new GestionSession(deps), coffre };
}

describe('session sur le téléphone', () => {
  it('sans jetons rangés, démarre sur la connexion', async () => {
    const { gestion } = monter(new FauxCloud());
    await gestion.demarrer();
    expect(gestion.lireEtat()).toEqual({ statut: 'deconnecte', enCours: false });
  });

  it('se connecte, range les jetons dans le coffre et lit le profil', async () => {
    const cloud = new FauxCloud();
    const { gestion, coffre } = monter(cloud);
    await gestion.demarrer();
    await gestion.seConnecter();

    expect(gestion.lireEtat()).toEqual({
      statut: 'connecte',
      profil: { utilisateur: 'u-1', email: 'josue@exemple.com', nom: 'Josué Mbili' },
    });
    expect(coffre.contenu?.acces).toMatch(/^acces-/);
  });

  it('reprend la session rangée au relancement, sans redemander la connexion', async () => {
    const cloud = new FauxCloud();
    const premier = monter(cloud);
    await premier.gestion.demarrer();
    await premier.gestion.seConnecter();

    const relance = monter(cloud, premier.coffre);
    await relance.gestion.demarrer();
    expect(relance.gestion.lireEtat().statut).toBe('connecte');
  });

  it("un retour qui ne porte pas l'état envoyé est refusé", async () => {
    const cloud = new FauxCloud();
    const { gestion, coffre } = monter(cloud, new FauxCoffre(), (url) => ({
      type: 'succes',
      url: cloud.autoriser(url).replace(/state=[^&]+/, 'state=pirate'),
    }));
    await gestion.demarrer();
    await gestion.seConnecter();
    expect(gestion.lireEtat()).toEqual({ statut: 'deconnecte', enCours: false, raison: 'refusee' });
    expect(coffre.contenu).toBeNull();
    expect(cloud.appels).not.toContain('/auth/native/token');
  });

  it("l'abandon dans le navigateur ramène simplement à la connexion", async () => {
    const { gestion } = monter(new FauxCloud(), new FauxCoffre(), () => ({ type: 'annule' }));
    await gestion.demarrer();
    await gestion.seConnecter();
    expect(gestion.lireEtat()).toEqual({ statut: 'deconnecte', enCours: false, raison: 'annulee' });
  });

  it('renouvelle le jeton refusé et rejoue l’appel', async () => {
    const cloud = new FauxCloud();
    const { gestion, coffre } = monter(cloud);
    await gestion.demarrer();
    await gestion.seConnecter();
    const ancien = coffre.contenu!.acces;
    cloud.sessionsValides.delete(ancien); // jeton d'accès expiré côté serveur

    const reponse = await gestion.appel('/api/auth/me');
    expect(reponse.status).toBe(200);
    expect(coffre.contenu!.acces).not.toBe(ancien);
    expect(gestion.lireEtat().statut).toBe('connecte');
  });

  it('un téléphone révoqué revient à la connexion et le coffre est vidé', async () => {
    const cloud = new FauxCloud();
    const { gestion, coffre } = monter(cloud);
    await gestion.demarrer();
    await gestion.seConnecter();

    cloud.revoquer();
    await gestion.verifier();

    expect(gestion.lireEtat()).toEqual({ statut: 'deconnecte', enCours: false, raison: 'expiree' });
    expect(coffre.contenu).toBeNull();
  });

  it('sans réseau, la session est gardée (pas de déconnexion intempestive)', async () => {
    const cloud = new FauxCloud();
    const { gestion, coffre } = monter(cloud);
    await gestion.demarrer();
    await gestion.seConnecter();

    cloud.enPanne = true;
    await gestion.verifier();

    expect(gestion.lireEtat().statut).toBe('connecte');
    expect(coffre.contenu).not.toBeNull();
  });

  it('la déconnexion efface les jetons du téléphone', async () => {
    const { gestion, coffre } = monter(new FauxCloud());
    await gestion.demarrer();
    await gestion.seConnecter();
    await gestion.seDeconnecter();
    expect(gestion.lireEtat()).toEqual({ statut: 'deconnecte', enCours: false, raison: undefined });
    expect(coffre.contenu).toBeNull();
  });
});
