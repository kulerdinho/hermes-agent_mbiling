import { ErreurApi, messageErreur } from '../api';
import {
  categories,
  competencesAffichees,
  compteurCompetences,
  estInstallee,
  verifierEditeur,
  type Competence,
} from '../competences';
import { authentifierConnecteur, brouillonVide, corpsConnecteur, texteTest, variablesInstallation, type EntreeCatalogue } from '../mcp';

const competence = (nom: string, categorie: string, active = true, description = ''): Competence => ({ nom, categorie, active, description });

describe('compétences', () => {
  const liste = [competence('git', 'devops'), competence('pdf', 'documents', false, 'Lire des PDF'), competence('note', '')];

  it('compte les compétences activées', () => {
    expect(compteurCompetences(liste)).toEqual({ actives: 2, total: 3 });
  });

  it('filtre par catégorie et par recherche', () => {
    expect(competencesAffichees(liste, '', 'devops').map((c) => c.nom)).toEqual(['git']);
    expect(competencesAffichees(liste, 'pdf', 'devops').map((c) => c.nom)).toEqual(['pdf']);
    expect(categories(liste).map((c) => c.nombre).reduce((a, b) => a + b, 0)).toBe(3);
  });

  it("vérifie l'éditeur avant l'enregistrement", () => {
    expect(verifierEditeur(true, ' ', 'x')).toBe('Le nom de la compétence est obligatoire.');
    expect(verifierEditeur(false, '', '  ')).toBe('Le contenu de SKILL.md est obligatoire.');
    expect(verifierEditeur(true, 'a', 'b')).toBeNull();
  });

  it('reconnaît une compétence déjà installée', () => {
    const r = { identifiant: 'github/owner/repo/skill', nom: 'skill', source: 'github' };
    expect(estInstallee({}, r)).toBe(false);
  });
});

describe('connecteurs MCP', () => {
  it('construit le corps comme le site', () => {
    expect(() => corpsConnecteur(brouillonVide())).toThrow('Le nom est obligatoire.');
    expect(corpsConnecteur({ ...brouillonVide(), nom: 'web', url: 'https://x/mcp', auth: 'header', jeton: 'abc' })).toEqual({
      name: 'web',
      url: 'https://x/mcp',
      auth: 'header',
      bearer_token: 'abc',
    });
    expect(
      corpsConnecteur({ ...brouillonVide(), nom: 'local', transport: 'stdio', commande: 'npx', arguments: '-y  pkg', variables: 'A=1\n\nB = deux\nsans' }),
    ).toEqual({ name: 'local', command: 'npx', args: ['-y', 'pkg'], env: { A: '1', B: 'deux' } });
  });

  it('demande les variables obligatoires du catalogue', () => {
    const entree = { variables: [{ nom: 'TOKEN', libelle: 'Jeton', requise: true }, { nom: 'OPT', libelle: 'Option', requise: false }] } as EntreeCatalogue;
    expect(variablesInstallation(entree, { OPT: 'x' })).toEqual({ manquant: 'Jeton' });
    expect(variablesInstallation(entree, { TOKEN: ' t ', OPT: '' })).toEqual({ env: { TOKEN: 't' } });
  });

  it('résume le résultat du test', () => {
    expect(texteTest(undefined)).toBeNull();
    expect(texteTest({ ok: true, erreur: '', outils: [] })).toEqual({ ok: true, texte: 'Connecté — aucun outil' });
    expect(texteTest({ ok: false, erreur: '', outils: [] })).toEqual({ ok: false, texte: 'Échec de la connexion' });
  });

  it("suit l'authentification OAuth jusqu'à l'accord", async () => {
    const reponses = [
      { flow_id: 'f1', status: 'authorization_required', authorization_url: 'https://auth' },
      { flow_id: 'f1', status: 'authorization_required', authorization_url: 'https://auth' },
      { flow_id: 'f1', status: 'approved', tools: [{ name: 'lire' }] },
    ];
    const appels: string[] = [];
    const appel = async (chemin: string) => {
      appels.push(chemin);
      return new Response(JSON.stringify(reponses.shift()), { status: 200 });
    };
    const ouvertes: string[] = [];
    const flux = await authentifierConnecteur({
      appel,
      nom: 'mon serveur',
      ouvrir: async (u) => {
        ouvertes.push(u);
      },
      fenetreFermee: () => false,
      attendre: async () => undefined,
    });
    expect(ouvertes).toEqual(['https://auth']);
    expect(flux.outils).toEqual(['lire']);
    expect(appels[0]).toBe('/api/mcp/servers/mon%20serveur/auth');
    expect(appels[1]).toBe('/api/mcp/oauth/flows/f1');
  });
});

describe('erreurs de la cellule', () => {
  it('extrait le message utile', () => {
    expect(messageErreur(400, JSON.stringify({ detail: 'Nom déjà pris' }))).toContain('Nom déjà pris');
    expect(new ErreurApi(410, 'expired').statut).toBe(410);
  });
});
