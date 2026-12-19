import {
  adresseAgent,
  adresseNouvelAgent,
  basculerCompetence,
  chargerEquipe,
  completude,
  construireOrganigramme,
  corpsFiche,
  corpsNouvelAgent,
  creerAgent,
  decouperMemoire,
  ecrireFiche,
  etatAgent,
  ficheModifiee,
  filtrerCompetences,
  initialeAgent,
  joindreMemoire,
  lireChoixModeles,
  lireCompetences,
  lireEquipe,
  lireFichier,
  lireFichiers,
  lireFiche,
  lireProfils,
  lireRoutines,
  messageErreur,
  nouvelAgentValide,
  ongletDuFichier,
  photoAEnvoyer,
  poserRoutines,
  rattacher,
  sousEquipe,
  type Equipe,
  type Membre,
  type ResumeFichier,
} from './equipe';

const membre = (agent: string, responsable: string | null, nom = agent): Membre => ({ agent, nom, role: '', responsable, photo: false });

const reponse = (corps: unknown, status = 200) =>
  ({ ok: status >= 200 && status < 300, status, json: async () => corps }) as unknown as Response;

describe('lecture des réponses', () => {
  it('lit l’organigramme et les agents proposés', () => {
    const e = lireEquipe({
      principal: 'default',
      agents: [
        { agent: 'default', nom: 'Chloé', role: 'Directrice', responsable: null, photo: true },
        { agent: 'noah', nom: '', role: 'Achats', responsable: 'default', photo: false },
        { pas: 'un agent' },
      ],
      proposes: [{ nom: 'Awa', role: 'Comptabilité' }, { nom: 'Léo' }, { role: 'sans nom' }],
    });
    expect(e.principal).toBe('default');
    expect(e.agents).toEqual([
      { agent: 'default', nom: 'Chloé', role: 'Directrice', responsable: null, photo: true },
      { agent: 'noah', nom: 'noah', role: 'Achats', responsable: 'default', photo: false },
    ]);
    expect(e.proposes).toEqual([
      { nom: 'Awa', role: 'Comptabilité' },
      { nom: 'Léo', role: '' },
    ]);
    expect(lireEquipe(null)).toEqual({ principal: 'default', agents: [], proposes: [] });
  });

  it('lit les profils, la fiche et les fichiers', () => {
    expect(lireProfils({ profiles: [{ name: 'default', model: 'gpt', provider: 'openai', is_default: true }, {}] })).toEqual([
      { nom: 'default', nomAffiche: '', description: '', modele: 'gpt', fournisseur: 'openai', parDefaut: true, photo: false },
    ]);
    expect(lireFiche({ agent: 'noah', nom: 'Noah', role: 'Achats', instructions: 'x', photo: true })).toEqual({
      agent: 'noah', nom: 'Noah', role: 'Achats', instructions: 'x', photo: true,
    });
    const fichiers = lireFichiers({
      fichiers: [
        { cle: 'ame', fichier: 'SOUL.md', titre: 'Personnalité', taille: 12, limite: 20000, modifie_le: 1700000000, modele: true },
        { cle: 'inconnue', titre: 'x' },
      ],
    });
    expect(fichiers).toEqual([
      { cle: 'ame', fichier: 'SOUL.md', titre: 'Personnalité', taille: 12, limite: 20000, modifieLe: 1700000000, modele: true },
    ]);
    expect(lireFichier({ cle: 'regles', contenu: 'Bonjour' })).toMatchObject({ cle: 'regles', titre: 'regles', contenu: 'Bonjour', modifieLe: null });
    expect(lireFichier({ cle: 'nope' })).toBeNull();
  });

  it('lit les routines et garde les fréquences connues après un changement', () => {
    const r = lireRoutines({
      routine: { actif: true, frequence: '0 * * * *' },
      demarrage: { actif: false },
      premiere_rencontre: { faite: true },
      frequences: [{ programme: '0 * * * *', libelle: 'Toutes les heures' }],
    });
    expect(r).toEqual({
      routine: { actif: true, frequence: '0 * * * *' },
      demarrage: { actif: false },
      premiereRencontre: { faite: true },
      frequences: [{ programme: '0 * * * *', libelle: 'Toutes les heures' }],
    });
    expect(lireRoutines({ routine: { actif: false } }, r.frequences).frequences).toBe(r.frequences);
  });

  it('met à plat les modèles et lit les compétences', () => {
    expect(
      lireChoixModeles({ providers: [{ slug: 'openai', name: 'OpenAI', models: ['gpt-5', 3] }, { slug: 'x', models: null }] }),
    ).toEqual([{ fournisseur: 'openai', modele: 'gpt-5', libelle: 'OpenAI · gpt-5' }]);
    const c = lireCompetences([
      { name: 'pdf', description: 'Lire des PDF', category: 'documents', enabled: true },
      { name: 'web', description: 'Chercher', category: 'recherche', enabled: false },
    ]);
    expect(c.map((s) => [s.nom, s.active])).toEqual([
      ['pdf', true],
      ['web', false],
    ]);
    expect(filtrerCompetences(c, 'CHERCH').map((s) => s.nom)).toEqual(['web']);
  });
});

describe('organigramme', () => {
  const equipe: Equipe = {
    principal: 'default',
    agents: [membre('default', null, 'Chloé'), membre('noah', 'default'), membre('awa', 'default'), membre('n1', 'noah'), membre('leo', 'awa')],
    proposes: [],
  };

  it('met l’arbre à plat, avec « + » sous le principal et sous ceux qui ont une équipe', () => {
    const lignes = construireOrganigramme(equipe).map((l) =>
      l.type === 'agent' ? `${'  '.repeat(l.profondeur)}${l.membre.agent}${l.chef ? '*' : ''}` : `${'  '.repeat(l.profondeur)}+${l.responsable.agent}`,
    );
    expect(lignes).toEqual(['default*', '  noah', '    n1', '    +noah', '  awa', '    leo', '    +awa', '  +default']);
  });

  it('le principal seul a quand même son « + »', () => {
    const lignes = construireOrganigramme({ principal: 'default', agents: [membre('default', null)], proposes: [] });
    expect(lignes.map((l) => l.type)).toEqual(['agent', 'ajout']);
  });

  it('ne tourne pas en rond sur une boucle de rattachement', () => {
    const lignes = construireOrganigramme({
      principal: 'default',
      agents: [membre('default', null), membre('a', 'default'), membre('b', 'a'), membre('a', 'b')],
      proposes: [],
    });
    expect(lignes.filter((l) => l.type === 'agent').length).toBe(3);
  });

  it('exclut l’agent et toute son équipe des responsables possibles', () => {
    expect([...sousEquipe('noah', equipe.agents)].sort()).toEqual(['n1', 'noah']);
    expect([...sousEquipe('default', equipe.agents)].length).toBe(5);
  });

  it('donne l’état du point de la carte', () => {
    expect(etatAgent(undefined).classe).toBe('repos');
    expect(etatAgent({ nom: 'a', nomAffiche: '', description: '', modele: '', fournisseur: '', parDefaut: false, photo: false }).classe).toBe('erreur');
    expect(etatAgent({ nom: 'a', nomAffiche: '', description: '', modele: 'gpt', fournisseur: 'x', parDefaut: false, photo: false }).libelle).toBe(
      'agents.etatPret',
    );
  });
});

describe('page de l’agent', () => {
  const resume = (cle: ResumeFichier['cle'], taille: number): ResumeFichier => ({ cle, fichier: '', titre: cle, taille, limite: 0, modifieLe: null, modele: false });

  it('calcule la complétude comme le web', () => {
    const vide = completude([], { photo: false, role: true, routine: false });
    expect(vide.pourcent).toBe(0);
    expect(vide.manques[0]).toEqual({ libelle: 'agents.pointPhoto', onglet: 'qui' });
    const plein = completude([resume('ame', 1), resume('identite', 1), resume('regles', 1), resume('utilisateur', 1)], {
      photo: true,
      role: true,
      routine: false,
    });
    expect(plein.pourcent).toBe(83);
    expect(plein.manques).toEqual([{ libelle: 'agents.pointRoutine', onglet: 'routines' }]);
  });

  it('range chaque fichier dans son onglet', () => {
    expect(ongletDuFichier('memoire')).toBe('sait');
    expect(ongletDuFichier('demarrage')).toBe('routines');
    expect(ongletDuFichier('outils')).toBe('qui');
  });

  it('détecte une fiche modifiée et garde les instructions', () => {
    const fiche = { agent: 'noah', nom: '', role: 'Achats', instructions: 'Sois bref.', photo: false };
    expect(ficheModifiee(fiche, 'noah', { nom: 'noah', role: 'Achats', chef: 'default' }, 'default')).toBe(false);
    expect(ficheModifiee(fiche, 'noah', { nom: 'Noah', role: 'Achats', chef: 'default' }, 'default')).toBe(true);
    expect(ficheModifiee(fiche, 'noah', { nom: 'noah', role: 'Achats', chef: 'awa' }, 'default')).toBe(true);
    expect(corpsFiche(fiche, ' Noah ', ' Achats ')).toEqual({ nom: 'Noah', role: 'Achats', instructions: 'Sois bref.' });
  });

  it('découpe et rejoint la mémoire avec « § »', () => {
    expect(decouperMemoire('Aime le café\n§\n\n§\n  Parle français ')).toEqual(['Aime le café', 'Parle français']);
    expect(joindreMemoire([' a ', '', 'b'])).toBe('a\n§\nb');
  });

  it('prépare la photo : PNG, JPEG ou WebP, 1 Mo au plus', () => {
    expect(photoAEnvoyer('image/jpeg', 'QUJD')).toEqual({ image: 'data:image/jpeg;base64,QUJD' });
    expect(photoAEnvoyer('image/jpg', 'QUJD')).toEqual({ image: 'data:image/jpeg;base64,QUJD' });
    expect(photoAEnvoyer('image/heic', 'QUJD')).toEqual({ erreur: 'agents.photoType' });
    expect(photoAEnvoyer('image/png', 'A'.repeat(1_500_000))).toEqual({ erreur: 'agents.photoLourde' });
  });

  it('initiale de l’agent', () => {
    expect(initialeAgent(' chloé', 'default')).toBe('C');
    expect(initialeAgent('', 'noah')).toBe('N');
  });
});

describe('adresses des écrans', () => {
  it('encode l’agent et les champs proposés', () => {
    expect(adresseAgent('noah')).toBe('/agent/fiche/noah');
    expect(adresseAgent('noah', 'qui')).toBe('/agent/fiche/noah?onglet=qui');
    expect(adresseNouvelAgent('default')).toBe('/agent/nouveau?responsable=default');
    expect(adresseNouvelAgent('default', 'Awa', 'Compta & paie')).toBe('/agent/nouveau?responsable=default&nom=Awa&role=Compta%20%26%20paie');
  });
});

describe('nouvel agent', () => {
  it('exige un nom et un rôle, et envoie des valeurs nettoyées', () => {
    expect(nouvelAgentValide(' ', 'Achats')).toBe(false);
    expect(nouvelAgentValide('Noah', '  ')).toBe(false);
    expect(nouvelAgentValide('Noah', 'Achats')).toBe(true);
    expect(corpsNouvelAgent(' Noah ', ' Achats ', 'default')).toEqual({ nom: 'Noah', role: 'Achats', responsable: 'default' });
  });
});

describe('réseau', () => {
  it('crée un agent avec POST /api/equipe/agents', async () => {
    const appel = jest.fn(async () => reponse({ ok: true, agent: 'noah', fichiers: [] }));
    await expect(creerAgent(appel, 'Noah', 'Achats', 'default')).resolves.toBe('noah');
    expect(appel).toHaveBeenCalledWith('/api/equipe/agents', expect.objectContaining({ method: 'POST' }));
    const init = (appel.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(JSON.parse(String(init.body))).toEqual({ nom: 'Noah', role: 'Achats', responsable: 'default' });
  });

  it('remonte le message du serveur', async () => {
    const appel = jest.fn(async () => reponse({ detail: 'Agent inconnu' }, 404));
    await expect(chargerEquipe(appel)).rejects.toThrow('Agent inconnu');
    await expect(messageErreur(reponse({ detail: [{ msg: 'Trop long' }] }, 422))).resolves.toBe('Trop long');
    await expect(messageErreur(reponse(null, 500))).resolves.toBe('Erreur 500');
  });

  it('écrit la fiche, le rattachement, les routines et les compétences aux bonnes adresses', async () => {
    const appel = jest.fn(async (_chemin: string, _init?: RequestInit) => reponse({ agent: 'noah', nom: 'Noah', role: 'Achats', instructions: '' }));
    const fiche = { agent: 'noah', nom: '', role: '', instructions: 'x', photo: false };
    await ecrireFiche(appel, 'noah', fiche, 'Noah', 'Achats');
    await rattacher(appel, 'noah', null);
    await poserRoutines(appel, 'noah', { demarrage: { actif: true } }, lireRoutines({}));
    await basculerCompetence(appel, 'noah', 'pdf', false);
    expect(appel.mock.calls.map(([c, i]) => [c, i?.method, JSON.parse(String(i?.body))])).toEqual([
      ['/api/profiles/noah/fiche', 'PUT', { nom: 'Noah', role: 'Achats', instructions: 'x' }],
      ['/api/profiles/noah/rattachement', 'PUT', { responsable: null }],
      ['/api/profiles/noah/routines', 'PUT', { demarrage: { actif: true } }],
      ['/api/skills/toggle', 'PUT', { name: 'pdf', enabled: false, profile: 'noah' }],
    ]);
  });
});
