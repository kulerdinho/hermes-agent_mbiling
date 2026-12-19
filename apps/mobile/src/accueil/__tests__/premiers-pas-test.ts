import {
  AUTRE_ROLE,
  AUTRE_VIDE,
  apresListeAutre,
  apresVerificationCle,
  base64DepuisOctets,
  bullesFin,
  bullesPendant,
  cerveauPret,
  corpsAgent,
  corpsContinuer,
  corpsListerAutre,
  corpsTerminer,
  corpsVerifierCle,
  creerAccueilApi,
  delaiSondageMs,
  departAgent,
  erreurAgent,
  erreurOrganisation,
  etapeDeReprise,
  etatsInitiaux,
  fournisseurVide,
  adressePhotoData,
  initiale,
  lireBrouillon,
  lireDebutAppareil,
  lireEtatAccueil,
  lireMission,
  lireReponseCerveau,
  lireSondage,
  lignesFinales,
  lignesPrevues,
  messageErreur,
  nettoyerOrganisation,
  nombreQuestions,
  paramsConsigne,
  paramsReponse,
  peutTerminer,
  prenomUtilisateur,
  remplir,
  roleEffectif,
  rolesProposes,
  typeImageBase64,
  type AppelCellule,
  type Bulle,
  type EtatFournisseur,
} from '@/accueil/accueil';
import { FICHES, libelleBoutonMode, libelleModes } from '@/accueil/fournisseurs';
import { chargerGarde, doitOuvrirPremiersPas, marquerAccueilFait, reinitialiserGarde } from '@/accueil/garde';

/** Réponse de `GET /api/accueil` telle que la cellule la sert. */
const ACCUEIL = {
  actif: true,
  fait: false,
  rappel: false,
  agent: { nom: '', role: '', photo: false },
  reglages: {
    actif: true,
    autre_api: true,
    textes: {
      organisation_titre: 'Votre organisation',
      organisation_aide: 'Le nom que verront vos agents.',
      cerveau_aide: "L'IA qui fait réfléchir {agent}.",
      mise_en_place: '{agent} met en place votre espace',
    },
    agent: { nom: 'Directeur', role: "CEO — dirige l'équipe d'agents", roles: ["CEO — dirige l'équipe d'agents", 'Comptable', 42], instructions: 'Tu es le directeur de {organisation}.' },
    modeles_mbiling: [{ id: 'rapide', libelle: 'Rapide', description: 'Pour tous les jours' }, { id: 'fort' }, { pas: 'un modèle' }],
    fournisseurs: [{ id: 'openai', modes: ['abonnement', 'api'] }, { id: 'anthropic', modes: ['api'] }, { id: 'inconnu', modes: ['api'] }, { id: 'qwen', modes: [] }],
    entretien: { questions: '4', consigne: 'Pose {questions} questions à {utilisateur} sur {organisation}.' },
    mise_en_place: { creer_taches: true },
  },
};

/** Faux Cloud : note les appels et répond selon le chemin. */
function faux(reponses: Record<string, (init?: RequestInit) => Response>) {
  const appels: { chemin: string; methode: string; corps: unknown }[] = [];
  const appel: AppelCellule = async (chemin, init) => {
    appels.push({ chemin, methode: init?.method ?? 'GET', corps: init?.body ? JSON.parse(String(init.body)) : undefined });
    const cle = Object.keys(reponses).find((k) => chemin.startsWith(k));
    return cle ? reponses[cle](init) : Response.json({ detail: 'Introuvable' }, { status: 404 });
  };
  return { appel, appels };
}

describe('premiers pas : lecture de /api/accueil', () => {
  it('lit le réglage de Management sans rien inventer', () => {
    const e = lireEtatAccueil(ACCUEIL);
    expect(e.actif).toBe(true);
    expect(e.fait).toBe(false);
    const r = e.reglages!;
    expect(r.autre_api).toBe(true);
    expect(r.agent.roles).toEqual(["CEO — dirige l'équipe d'agents", 'Comptable']);
    expect(r.modeles_mbiling).toEqual([
      { id: 'rapide', libelle: 'Rapide', description: 'Pour tous les jours' },
      { id: 'fort', libelle: 'fort' },
    ]);
    // Fournisseurs inconnus ou sans mode écartés ; l'ordre de Management est gardé.
    expect(r.fournisseurs).toEqual([
      { id: 'openai', modes: ['abonnement', 'api'] },
      { id: 'anthropic', modes: ['api'] },
    ]);
    expect(nombreQuestions(r)).toBe(4);
    expect(r.mise_en_place.creer_taches).toBe(true);
  });

  it('un accueil désactivé ne demande rien', () => {
    expect(lireEtatAccueil({ actif: false, fait: true })).toEqual({ actif: false, fait: true, rappel: false });
    expect(lireEtatAccueil(null).reglages).toBeUndefined();
  });

  it('nombre de questions : 4 si le réglage est vide ou illisible', () => {
    const r = lireEtatAccueil(ACCUEIL).reglages!;
    expect(nombreQuestions({ ...r, entretien: { questions: '', consigne: '' } })).toBe(4);
    expect(nombreQuestions({ ...r, entretien: { questions: 6, consigne: '' } })).toBe(6);
  });
});

describe('premiers pas : textes', () => {
  it('remplit les textes du réglage et laisse les inconnus', () => {
    expect(remplir('Pose {questions} questions à {utilisateur} sur {organisation} {x}.', { questions: 4, utilisateur: 'Awa', organisation: 'Kéla' })).toBe(
      'Pose 4 questions à Awa sur Kéla {x}.',
    );
  });

  it('prénom et initiale', () => {
    expect(prenomUtilisateur('Awa Koné', 'autre')).toBe('Awa');
    expect(prenomUtilisateur('', 'Kofi Mensah')).toBe('Kofi');
    expect(prenomUtilisateur('', '')).toBe('');
    expect(initiale('  directeur')).toBe('D');
    expect(initiale('')).toBe('A');
  });

  it('message d’erreur : detail de la cellule, erreur de l’orchestrateur, sinon HTTP', () => {
    expect(messageErreur(400, { detail: 'Modèle inconnu.' })).toBe('Modèle inconnu.');
    expect(messageErreur(422, { detail: [{ msg: 'trop long' }] })).toBe('trop long');
    expect(messageErreur(403, { erreur: 'requête refusée' })).toBe('requête refusée');
    expect(messageErreur(502, null)).toBe('Le serveur a répondu HTTP 502.');
  });
});

describe('premiers pas : étape 1, organisation', () => {
  it('entre 2 et 60 caractères, espaces resserrés', () => {
    expect(nettoyerOrganisation('  Kéla   SARL ')).toBe('Kéla SARL');
    expect(erreurOrganisation(' K ')).toBe('Le nom doit faire entre 2 et 60 caractères.');
    expect(erreurOrganisation('x'.repeat(61))).not.toBeNull();
    expect(erreurOrganisation('Kéla SARL')).toBeNull();
  });

  it('enregistre le nom auprès de l’orchestrateur et lit son refus', async () => {
    const { appel, appels } = faux({
      '/mbiling/organisation': () => Response.json({ nom: 'Kéla SARL' }),
    });
    expect(await creerAccueilApi(appel).nommerOrganisation('Kéla SARL')).toBe('Kéla SARL');
    expect(appels).toEqual([{ chemin: '/mbiling/organisation', methode: 'POST', corps: { nom: 'Kéla SARL' } }]);

    const refus = faux({ '/mbiling/organisation': () => Response.json({ erreur: 'Le nom doit faire entre 2 et 60 caractères.' }, { status: 400 }) });
    await expect(creerAccueilApi(refus.appel).nommerOrganisation('K')).rejects.toThrow('Le nom doit faire entre 2 et 60 caractères.');
    const muet = faux({ '/mbiling/organisation': () => new Response('', { status: 500 }) });
    await expect(creerAccueilApi(muet.appel).nommerOrganisation('Kéla')).rejects.toThrow("Le nom n'a pas pu être enregistré (HTTP 500).");
  });

  it('lit l’organisation et le compte, sans échouer hors ligne', async () => {
    const { appel } = faux({ '/mbiling/compte': () => Response.json({ nom: 'Awa Koné', organisation: { nom: 'Kéla', membres: 1 } }) });
    expect(await creerAccueilApi(appel).organisation()).toEqual({ nom: 'Kéla', utilisateur: 'Awa Koné' });
    const horsLigne: AppelCellule = async () => {
      throw new Error('réseau');
    };
    expect(await creerAccueilApi(horsLigne).organisation()).toBeNull();
    expect(await creerAccueilApi(horsLigne).moi()).toBe('');
  });
});

describe('premiers pas : étape 2, agent principal', () => {
  const r = lireEtatAccueil(ACCUEIL).reglages!;

  it('part du brouillon, sinon de l’agent existant, sinon du réglage', () => {
    const etat = lireEtatAccueil(ACCUEIL);
    expect(departAgent(etat, r, 'Kéla', {})).toEqual({
      nom: 'Directeur',
      role: "CEO — dirige l'équipe d'agents",
      instructions: 'Tu es le directeur de Kéla.',
    });
    expect(departAgent({ ...etat, agent: { nom: 'Ama', role: 'Comptable', photo: false } }, r, 'Kéla', { nom: 'Kofi' }).nom).toBe('Kofi');
    expect(departAgent({ ...etat, agent: { nom: 'Ama', role: 'Comptable', photo: false } }, r, 'Kéla', {}).role).toBe('Comptable');
  });

  it('rôles : ceux du réglage, précédés du rôle actuel s’il est absent', () => {
    expect(rolesProposes(r.agent.roles, 'Comptable')).toEqual(r.agent.roles);
    expect(rolesProposes(r.agent.roles, 'Juriste')).toEqual(['Juriste', ...r.agent.roles]);
    expect(rolesProposes(r.agent.roles, AUTRE_ROLE)).toEqual(r.agent.roles);
    expect(roleEffectif(AUTRE_ROLE, '  Juriste ')).toBe('Juriste');
    expect(roleEffectif('Comptable', 'x')).toBe('Comptable');
  });

  it('nom et rôle exigés ; corps envoyé nettoyé', () => {
    expect(erreurAgent(' ', 'Comptable')).toBe('Donnez un nom et un rôle à votre agent.');
    expect(erreurAgent('Directeur', '')).not.toBeNull();
    expect(erreurAgent('Directeur', 'Comptable')).toBeNull();
    expect(corpsAgent(' Directeur ', 'Comptable', ' Sois bref. ')).toEqual({ nom: 'Directeur', role: 'Comptable', instructions: 'Sois bref.' });
  });

  it('envoie l’agent et la photo aux mêmes adresses que le web', async () => {
    const { appel, appels } = faux({
      '/api/accueil/agent': () => Response.json({ ok: true }),
      '/api/profiles/default/photo': () => Response.json({ ok: true }),
    });
    const api = creerAccueilApi(appel);
    await api.agent({ nom: 'Directeur', role: 'Comptable', instructions: '' });
    await api.poserPhoto('data:image/jpeg;base64,/9j/AA==');
    await api.retirerPhoto();
    expect(appels).toEqual([
      { chemin: '/api/accueil/agent', methode: 'POST', corps: { nom: 'Directeur', role: 'Comptable', instructions: '' } },
      { chemin: '/api/profiles/default/photo', methode: 'PUT', corps: { image: 'data:image/jpeg;base64,/9j/AA==' } },
      { chemin: '/api/profiles/default/photo', methode: 'DELETE', corps: undefined },
    ]);
  });

  it('photo : PNG, JPEG ou WebP seulement, type lu dans le contenu', () => {
    expect(typeImageBase64('/9j/4AAQ')).toBe('image/jpeg');
    expect(typeImageBase64('iVBORw0KGgoAAA')).toBe('image/png');
    expect(typeImageBase64('UklGRiQAAABXRUJQVlA4')).toBe('image/webp');
    expect(typeImageBase64('AAAAHGZ0eXBoZWlj')).toBeNull();
    expect(adressePhotoData('image/jpg', 'QUJD')).toBe('data:image/jpeg;base64,QUJD');
    expect(() => adressePhotoData('image/heic', 'QUJD')).toThrow('Choisissez une image PNG, JPEG ou WebP.');
    expect(() => adressePhotoData('image/png', '')).toThrow('Image illisible.');
  });

  it('encode en base64 comme le navigateur', () => {
    for (const texte of ['', 'M', 'Mb', 'Mbi', 'Mbiling', 'Mbiling !']) {
      expect(base64DepuisOctets(new TextEncoder().encode(texte))).toBe(Buffer.from(texte).toString('base64'));
    }
  });
});

describe('premiers pas : étape 3, cerveau', () => {
  const r = lireEtatAccueil(ACCUEIL).reglages!;

  it('un état par fournisseur, la clé API d’abord quand elle est proposée', () => {
    const etats = etatsInitiaux([...r.fournisseurs, { id: 'deepseek', modes: ['abonnement'] }]);
    expect(Object.keys(etats)).toEqual(['openai', 'anthropic', 'deepseek']);
    expect(etats.openai.mode).toBe('api');
    expect(etats.deepseek.mode).toBe('abonnement');
  });

  it('libellés des modes, comme le web', () => {
    expect(libelleModes(['abonnement', 'api'], FICHES.openai)).toBe('abonnement ChatGPT · clé API');
    expect(libelleModes(['api'], FICHES.anthropic)).toBe('clé API');
    expect(libelleBoutonMode('abonnement', FICHES.openai)).toBe('Mon abonnement ChatGPT');
    expect(libelleBoutonMode('api', FICHES.openai)).toBe('Clé API');
  });

  it('« Continuer » s’ouvre quand un modèle est prêt', () => {
    const etats = etatsInitiaux(r.fournisseurs);
    expect(cerveauPret('mbiling', etats, AUTRE_VIDE)).toBe(true);
    expect(cerveauPret('openai', etats, AUTRE_VIDE)).toBe(false);
    const verifie: EtatFournisseur = { ...fournisseurVide('api'), verifie: true, modeles: ['gpt-5'], modele: 'gpt-5' };
    expect(cerveauPret('openai', { ...etats, openai: verifie }, AUTRE_VIDE)).toBe(true);
    expect(cerveauPret('openai', { ...etats, openai: { ...verifie, modele: '' } }, AUTRE_VIDE)).toBe(false);
    expect(cerveauPret('autre', etats, AUTRE_VIDE)).toBe(false);
    expect(cerveauPret('autre', etats, { ...AUTRE_VIDE, modele: 'llama' })).toBe(true);
  });

  it('corps envoyés à /api/accueil/cerveau', () => {
    const etats = etatsInitiaux(r.fournisseurs);
    expect(corpsVerifierCle('anthropic', '  sk-ant-x ')).toEqual({ mode: 'cle', fournisseur: 'anthropic', cle: 'sk-ant-x' });
    expect(corpsListerAutre({ ...AUTRE_VIDE, adresse: ' https://api.x/v1 ', cle: ' k ' })).toEqual({ mode: 'autre', adresse: 'https://api.x/v1', cle: 'k' });
    expect(corpsContinuer('mbiling', 'rapide', etats, AUTRE_VIDE)).toEqual({ mode: 'mbiling', modele: 'rapide' });
    expect(corpsContinuer('openai', '', { ...etats, openai: { ...etats.openai, modele: 'gpt-5' } }, AUTRE_VIDE)).toEqual({
      mode: 'cle',
      fournisseur: 'openai',
      modele: 'gpt-5',
    });
    expect(corpsContinuer('openai', '', { ...etats, openai: { ...etats.openai, mode: 'abonnement', modele: 'gpt-5-codex' } }, AUTRE_VIDE)).toEqual({
      mode: 'abonnement',
      fournisseur: 'openai',
      modele: 'gpt-5-codex',
    });
    expect(corpsContinuer('autre', '', etats, { ...AUTRE_VIDE, adresse: ' https://api.x/v1', cle: 'k ', modele: 'llama', nom: ' Mon API ' })).toEqual({
      mode: 'autre',
      adresse: 'https://api.x/v1',
      cle: 'k',
      modele: 'llama',
      nom: 'Mon API',
    });
  });

  it('lit les réponses du cerveau', () => {
    expect(lireReponseCerveau({ ok: true, applique: false, modeles: ['a', 3, 'b'] })).toEqual({ ok: true, applique: false, modeles: ['a', 'b'] });
    expect(apresVerificationCle({ ok: true, modeles: ['gpt-5', 'gpt-5-mini'] })).toEqual({
      enCours: false,
      verifie: true,
      cle: '',
      modeles: ['gpt-5', 'gpt-5-mini'],
      modele: 'gpt-5',
      message: '',
    });
    expect(apresVerificationCle({ ok: false, message: 'Cette clé a été refusée par le fournisseur. Vérifiez-la.' }).message).toBe(
      'Cette clé a été refusée par le fournisseur. Vérifiez-la.',
    );
    expect(apresVerificationCle({ ok: false }).message).toBe('Clé refusée.');
    const autre = { ...AUTRE_VIDE, adresse: 'https://api.x', enCours: true };
    expect(apresListeAutre(autre, { ok: true, modeles: ['m1'], adresse: 'https://api.x/v1' })).toMatchObject({
      enCours: false,
      adresse: 'https://api.x/v1',
      modeles: ['m1'],
      modele: 'm1',
    });
    expect(apresListeAutre(autre, { ok: false }).message).toBe('Vérification impossible.');
  });

  it('abonnement ChatGPT : connexion par code, puis sondage', async () => {
    expect(
      lireDebutAppareil({ session_id: 's1', flow: 'device_code', user_code: 'K7QF-29XD', verification_url: 'https://auth.openai.com/codex/device', expires_in: 900, poll_interval: 5 }),
    ).toEqual({ session: 's1', code: 'K7QF-29XD', adresse: 'https://auth.openai.com/codex/device', intervalle: 5 });
    expect(() => lireDebutAppareil({ session_id: 's1', flow: 'pkce', auth_url: 'x' })).toThrow('Connexion par code indisponible.');
    expect(lireSondage({ status: 'pending' })).toEqual({ statut: 'pending', message: '' });
    expect(lireSondage({ status: 'denied', error_message: 'Refusé' })).toEqual({ statut: 'denied', message: 'Refusé' });
    expect(lireSondage({})).toEqual({ statut: 'error', message: '' });
    expect(delaiSondageMs(1)).toBe(3000);
    expect(delaiSondageMs(5)).toBe(5000);

    const { appel, appels } = faux({
      '/api/providers/oauth/openai-codex/start': () =>
        Response.json({ session_id: 's 1', flow: 'device_code', user_code: 'ABCD', verification_url: 'https://o', expires_in: 9, poll_interval: 2 }),
      '/api/providers/oauth/openai-codex/poll/': () => Response.json({ session_id: 's 1', status: 'approved' }),
      '/api/providers/oauth/sessions/': () => Response.json({ ok: true }),
    });
    const api = creerAccueilApi(appel);
    const debut = await api.debutAbonnement();
    expect((await api.sonderAbonnement(debut.session)).statut).toBe('approved');
    await api.annulerAbonnement(debut.session);
    expect(appels.map((x) => `${x.methode} ${x.chemin}`)).toEqual([
      'POST /api/providers/oauth/openai-codex/start',
      'GET /api/providers/oauth/openai-codex/poll/s%201',
      'DELETE /api/providers/oauth/sessions/s%201',
    ]);
    expect(appels[0].corps).toEqual({});
  });

  it('une erreur du cerveau remonte le detail du serveur', async () => {
    const { appel } = faux({ '/api/accueil/cerveau': () => Response.json({ detail: "Ce fournisseur n'est pas proposé ici." }, { status: 400 }) });
    await expect(creerAccueilApi(appel).cerveau({ mode: 'cle', fournisseur: 'qwen', cle: 'x' })).rejects.toThrow("Ce fournisseur n'est pas proposé ici.");
  });
});

describe('premiers pas : étape 4, entretien', () => {
  const bloc = (json: string) => `Merci, j'ai tout ce qu'il me faut.\n\`\`\`mission\n${json}\n\`\`\``;

  it('cache le bloc mission et le lit quand il est complet', () => {
    const { visible, mission } = lireMission(
      bloc(JSON.stringify({ mission: ' Aider les PME ', taches: [{ titre: 'Relancer' }, { pas: 1 }, { titre: ' ' }], agents: [{ nom: 'Kofi', role: 'Comptable' }, { nom: '' }] })),
    );
    expect(visible).toBe("Merci, j'ai tout ce qu'il me faut.");
    expect(mission).toEqual({ mission: 'Aider les PME', taches: [{ titre: 'Relancer' }], agents: [{ nom: 'Kofi', role: 'Comptable' }] });
    expect(lireMission("Merci.\n```mission\n{\"missi").mission).toBeNull();
    expect(lireMission("Merci.\n```mission\n{\"missi").visible).toBe('Merci.');
    expect(lireMission(bloc('pas du json')).mission).toBeNull();
    expect(lireMission(bloc('{"mission": ""}')).mission).toBeNull();
    expect(lireMission('Bonjour').visible).toBe('Bonjour');
  });

  it('bulles : texte en cours puis définitif, erreur ajoutée', () => {
    let bulles: Bulle[] = [{ cle: 'u1', role: 'moi', texte: 'Bonjour' }];
    bulles = bullesPendant(bulles, 'Bon');
    bulles = bullesPendant(bulles, 'Bonjour Awa\n```mission\n{');
    expect(bulles).toEqual([
      { cle: 'u1', role: 'moi', texte: 'Bonjour' },
      { cle: 'en-cours', role: 'agent', texte: 'Bonjour Awa' },
    ]);
    const fin = bullesFin(bulles, 'Bonjour Awa, que fait Kéla ?', '', 7);
    expect(fin.bulles.map((b) => b.cle)).toEqual(['u1', 'a7']);
    expect(fin.mission).toBeNull();
    const echec = bullesFin(bulles, '', 'Aucun modèle configuré', 8);
    expect(echec.bulles).toEqual([
      { cle: 'u1', role: 'moi', texte: 'Bonjour' },
      { cle: 'e8', role: 'systeme', texte: 'Aucun modèle configuré' },
    ]);
  });

  it('« Terminer l’entretien » après questions + 2 réponses, quand l’agent a fini', () => {
    expect(peutTerminer(5, 4, false)).toBe(false);
    expect(peutTerminer(6, 4, true)).toBe(false);
    expect(peutTerminer(6, 4, false)).toBe(true);
  });

  it('messages au canal comme le web : consigne cachée, puis réponses', () => {
    expect(paramsConsigne('s1', 'Pose 4 questions.')).toEqual({ session_id: 's1', text: 'Pose 4 questions.', surface: 'dashboard', display_kind: 'hidden' });
    expect(paramsReponse('s1', 'Du conseil')).toEqual({ session_id: 's1', text: 'Du conseil', surface: 'dashboard' });
  });
});

describe('premiers pas : mise en place', () => {
  const mission = { mission: 'Aider les PME', taches: [{ titre: 'Relancer' }], agents: [{ nom: 'Kofi', role: 'Comptable' }, { nom: 'Ama', role: '' }] };

  it('corps de /api/accueil/terminer', () => {
    expect(corpsTerminer(null, true, 'Kéla')).toEqual({ passe: true, organisation: 'Kéla' });
    expect(corpsTerminer(mission, false, 'Kéla')).toEqual({ ...mission, organisation: 'Kéla' });
    expect(corpsTerminer(null, false, 'Kéla')).toEqual({ mission: '', taches: [], agents: [], organisation: 'Kéla' });
  });

  it('liste qui se coche : mission, tâches créées, agents proposés, tableau de bord', async () => {
    expect(lignesPrevues(null)).toEqual([]);
    expect(lignesFinales(mission, ['Relancer'])).toEqual([
      { texte: 'Mission notée', detail: 'Aider les PME' },
      { texte: 'Première tâche préparée', detail: 'Relancer — en attente de votre accord' },
      { texte: 'Agent proposé : Kofi', detail: 'Comptable — à créer quand vous voudrez dans « Agents »' },
      { texte: 'Agent proposé : Ama', detail: 'à créer quand vous voudrez dans « Agents »' },
      { texte: 'Ouverture du tableau de bord', derniere: true },
    ]);
    // En échec : seulement la mission, puis le tableau de bord.
    expect(lignesFinales(mission, null).map((l) => l.texte)).toEqual(['Mission notée', 'Ouverture du tableau de bord']);

    const { appel, appels } = faux({ '/api/accueil/terminer': () => Response.json({ ok: true, taches: ['Relancer'] }) });
    expect(await creerAccueilApi(appel).terminer(corpsTerminer(mission, false, 'Kéla'))).toEqual({ ok: true, taches: ['Relancer'] });
    expect(appels[0].methode).toBe('POST');
  });
});

describe('premiers pas : brouillon et garde', () => {
  afterEach(reinitialiserGarde);

  it('brouillon : lu sans planter, reprise entre les étapes 1 et 3', () => {
    expect(lireBrouillon(null)).toEqual({});
    expect(lireBrouillon('{pas du json')).toEqual({});
    expect(lireBrouillon(JSON.stringify({ etape: 4, nom: 'Directeur', role: 3, cle: 'sk-secret' }))).toEqual({ etape: 4, nom: 'Directeur' });
    expect(etapeDeReprise({ etape: 4 })).toBe(3);
    expect(etapeDeReprise({ etape: 0 })).toBe(1);
    expect(etapeDeReprise({})).toBe(1);
  });

  it('ouvre les premiers pas quand l’accueil est actif et pas fait', async () => {
    const { appel } = faux({ '/api/accueil': () => Response.json(ACCUEIL) });
    expect(doitOuvrirPremiersPas(await chargerGarde(appel))).toBe(true);
    marquerAccueilFait();
    expect(doitOuvrirPremiersPas(await chargerGarde(appel))).toBe(false);
  });

  it('laisse passer si l’accueil est fait, désactivé ou injoignable', async () => {
    const fait = faux({ '/api/accueil': () => Response.json({ ...ACCUEIL, fait: true }) });
    expect(doitOuvrirPremiersPas(await chargerGarde(fait.appel))).toBe(false);
    const inactif = faux({ '/api/accueil': () => Response.json({ actif: false, fait: true }) });
    expect(doitOuvrirPremiersPas(await chargerGarde(inactif.appel))).toBe(false);
    const panne = faux({ '/api/accueil': () => new Response('', { status: 503 }) });
    expect(await chargerGarde(panne.appel)).toEqual({ charge: true, actif: false, fait: true });
    expect(doitOuvrirPremiersPas({ charge: false, actif: true, fait: false })).toBe(false);
  });
});
