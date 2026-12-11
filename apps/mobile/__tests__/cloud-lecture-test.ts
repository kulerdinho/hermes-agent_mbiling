import { initiales, lireAgents, nomAgent } from '@/cloud/agents';
import { lireListe, lireSessionOuverte } from '@/cloud/dialecte';
import { dateCourte, libelleOutil, morceauxTexte } from '@/discussion/libelles';

describe('lecture des réponses de la cellule', () => {
  it('lit les agents, le profil par défaut en premier', () => {
    const agents = lireAgents([
      { name: 'comptable', display_name: '', model: 'gemini', description: 'Factures' },
      { name: 'default', is_default: true, bot_title: 'Secrétaire' },
      { name: '' },
    ]);
    expect(agents.map((a) => [a.nom, a.nomAffiche, a.parDefaut])).toEqual([
      ['default', 'Secrétaire', true],
      ['comptable', 'Comptable', false],
    ]);
    expect(nomAgent('juriste_senior')).toBe('Juriste senior');
    expect(initiales('Juriste senior')).toBe('JS');
    expect(initiales('Comptable')).toBe('CO');
  });

  it('lit la liste des conversations de GET /api/sessions', () => {
    expect(
      lireListe({ sessions: [{ id: 'a', title: 'Rapport', preview: 'Crée…', started_at: 10, last_active: 20, message_count: 4 }, { title: 'sans id' }] }),
    ).toEqual([{ id: 'a', titre: 'Rapport', apercu: 'Crée…', debut: 10, activite: 20, nbMessages: 4 }]);
  });

  it("lit une conversation ouverte et refuse une réponse sans identifiant", () => {
    expect(lireSessionOuverte({ session_id: 'r', stored_session_id: 's', messages: [], running: true, execution_generation: 3 })).toEqual({
      id: 'r',
      idStocke: 's',
      messages: [],
      enCours: true,
      generation: 3,
    });
    expect(() => lireSessionOuverte({})).toThrow();
  });

  it('nomme les outils en français', () => {
    expect(libelleOutil('terminal')).toBe('Commande sur le PC');
    expect(libelleOutil('browser_navigate')).toBe('Navigateur');
    expect(libelleOutil('outil_inconnu')).toBe('Outil · outil_inconnu');
  });

  it('découpe le texte et les blocs de code', () => {
    expect(morceauxTexte('Voici :\n```bash\nls -la\n```\nFini.')).toEqual([
      { code: false, texte: 'Voici :' },
      { code: true, texte: 'ls -la' },
      { code: false, texte: 'Fini.' },
    ]);
  });

  it('date les conversations simplement', () => {
    const maintenant = new Date(2026, 10, 26, 15, 0);
    expect(dateCourte(new Date(2026, 10, 26, 9, 5).getTime() / 1000, maintenant)).toBe('09:05');
    expect(dateCourte(new Date(2026, 10, 25, 9, 5).getTime() / 1000, maintenant)).toBe('hier');
    expect(dateCourte(new Date(2026, 10, 3, 9, 5).getTime() / 1000, maintenant)).toBe('3 nov.');
    expect(dateCourte(0, maintenant)).toBe('');
  });
});
