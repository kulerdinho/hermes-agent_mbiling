import {
  adresseDisponibilite,
  chargerConfiguration,
  choisirPays,
  controlerEtape,
  corpsInscription,
  etapeDuChamp,
  etapesVisibles,
  etatConfirmation,
  etatMotDePasse,
  filtrerPays,
  indicatifChoisi,
  issueErreur,
  lireConfiguration,
  lireDisponibilite,
  morceauxOr,
  origineDe,
  pointsMotDePasse,
  poster,
  question,
  reponseDe,
  saisieInitiale,
  type Configuration,
  type ContexteControle,
  type Saisie,
} from '@/inscription/inscription';

const PAYS = [
  { code: 'CI', nom: "Côte d'Ivoire", indicatif: '225' },
  { code: 'SN', nom: 'Sénégal', indicatif: '221' },
  { code: 'FR', nom: 'France', indicatif: '33' },
];

function config(plus: Record<string, unknown> = {}): Configuration {
  return lireConfiguration({
    ouverte: true,
    modes: ['email', 'telephone', 'identifiant'],
    google: true,
    indicatif_defaut: '225',
    mot_de_passe_min: 8,
    code_minutes: 10,
    champs: { pays: 'obligatoire', ville: 'facultatif', telephone: 'facultatif' },
    pays_defaut: 'CI',
    pays: PAYS,
    ...plus,
  }) as Configuration;
}

const saisie = (c: Configuration, plus: Partial<Saisie> = {}): Saisie => ({ ...saisieInitiale(c), ...plus });

function contexte(c: Configuration, plus: Partial<ContexteControle> = {}): ContexteControle {
  return {
    config: c,
    mode: 'email',
    saisie: saisie(c),
    pris: {},
    codeDemande: false,
    disponibilite: async () => ({ disponible: true, format: true }),
    ...plus,
  };
}

describe('configuration', () => {
  it('lit les réglages publics et garde les valeurs par défaut du site', () => {
    const c = lireConfiguration({ ouverte: true, modes: ['email', 'fax'], champs: { pays: 'masque', ville: 'nimporte' } });
    expect(c?.modes).toEqual(['email']);
    expect(c?.mot_de_passe_min).toBe(8);
    expect(c?.champs).toEqual({ pays: 'masque' });
    expect(lireConfiguration(null)).toBeNull();
  });

  it('part du pays par défaut et de son indicatif', () => {
    const s = saisieInitiale(config());
    expect([s.pays, s.indicatif, s.site_web]).toEqual(['CI', '+225', '']);
    const sansPays = saisieInitiale(config({ pays_defaut: '', indicatif_defaut: '33' }));
    expect([sansPays.pays, sansPays.indicatif]).toEqual(['', '+33']);
  });

  it('charge la configuration sans session (null si injoignable)', async () => {
    const appels: string[] = [];
    const ok = await chargerConfiguration(async (url) => {
      appels.push(url);
      return new Response(JSON.stringify({ ouverte: true, modes: ['email'] }), { status: 200 });
    }, 'https://mbiling.exemple.com/');
    expect(appels).toEqual(['https://mbiling.exemple.com/management/public/inscription']);
    expect(ok?.ouverte).toBe(true);
    expect(await chargerConfiguration(async () => { throw new Error('hors ligne'); }, 'https://x')).toBeNull();
  });
});

describe('étapes visibles', () => {
  it('suivent les champs demandés et la façon de se connecter', () => {
    const c = config();
    expect(etapesVisibles(c, 'email')).toEqual(['nom', 'lieu', 'identite', 'telephone', 'mdp']);
    // Téléphone vérifié par SMS : pas d'étape « téléphone » en plus.
    expect(etapesVisibles(c, 'telephone')).toEqual(['nom', 'lieu', 'identite', 'mdp']);
    const masques = config({ champs: { pays: 'masque', ville: 'masque', telephone: 'masque' } });
    expect(etapesVisibles(masques, 'identifiant')).toEqual(['nom', 'identite', 'mdp']);
    expect(etapesVisibles(config({ champs: { pays: 'masque', ville: 'obligatoire', telephone: 'masque' } }), 'email')).toEqual([
      'nom', 'lieu', 'identite', 'mdp',
    ]);
  });

  it('pose les questions du site, avec le prénom', () => {
    expect(question('nom', '', 8)[0]).toBe('Bonjour, je suis Mbiling. Comment vous appelez-vous ?');
    expect(question('lieu', '  Awa Koné ', 8)[0]).toBe('Enchanté, Awa ! Où êtes-vous ?');
    expect(question('lieu', '', 8)[0]).toBe('Enchanté ! Où êtes-vous ?');
    expect(question('telephone', 'Awa', 8)[0]).toBe('À quel numéro peut-on vous joindre, Awa ?');
    expect(question('mdp', '', 10)[1]).toBe('10 caractères au moins. Plus il est long, plus il est sûr.');
  });

  it('montre les réponses déjà données en pastilles', () => {
    const c = config();
    const s = saisie(c, { nom: ' Awa Koné ', ville: 'Abidjan', email: 'awa@kela.ci', telephone_contact: '07 08 09 10 11' });
    expect(reponseDe('nom', c, 'email', s)).toBe('Awa Koné');
    expect(reponseDe('lieu', c, 'email', s)).toBe("Côte d'Ivoire · Abidjan");
    expect(reponseDe('identite', c, 'email', s)).toBe('awa@kela.ci');
    expect(reponseDe('telephone', c, 'email', s)).toBe('+225 07 08 09 10 11');
    expect(reponseDe('telephone', c, 'email', { ...s, telephone_contact: '' })).toBe('');
  });
});

describe('code pays', () => {
  it('suit le pays choisi et reste modifiable', () => {
    const c = config();
    const s = choisirPays(c, saisie(c), 'SN');
    expect([s.pays, s.indicatif]).toEqual(['SN', '+221']);
    expect(indicatifChoisi(c, { ...s, indicatif: ' +999 ' })).toBe('+999');
    // Code effacé : celui du pays.
    expect(indicatifChoisi(c, { ...s, indicatif: '' })).toBe('+221');
  });

  it('cherche un pays par nom sans accents, code ou indicatif', () => {
    expect(filtrerPays(PAYS, 'senegal').map((p) => p.code)).toEqual(['SN']);
    expect(filtrerPays(PAYS, '+33').map((p) => p.code)).toEqual(['FR']);
    expect(filtrerPays(PAYS, 'ci').map((p) => p.code)).toEqual(['CI']);
    expect(filtrerPays(PAYS, '')).toHaveLength(3);
  });
});

describe('mot de passe', () => {
  it('compte les points de la jauge comme le site', () => {
    expect(pointsMotDePasse('', 8)).toBe(0);
    expect(pointsMotDePasse('abc', 8)).toBe(0);
    expect(pointsMotDePasse('abcdefgh', 8)).toBe(1);
    expect(pointsMotDePasse('abcdefghijkl', 8)).toBe(2);
    expect(pointsMotDePasse('Abcdefgh1', 8)).toBe(3);
    expect(pointsMotDePasse('Kela-Devis-2027', 8)).toBe(4);
  });

  it('dit ce qu’il manque, puis le niveau', () => {
    expect(etatMotDePasse('', 8)).toEqual({ classe: '', texte: '8 caractères au moins.' });
    expect(etatMotDePasse('abc', 8)).toEqual({ classe: 'erreur', texte: 'Encore 5 caractère(s) au moins.' });
    expect(etatMotDePasse('Abcdefgh1', 8)).toEqual({ classe: 'ok', texte: 'Solide.' });
    expect(etatConfirmation('a', '')).toBeNull();
    expect(etatConfirmation('a', 'b')?.classe).toBe('erreur');
    expect(etatConfirmation('a', 'a')?.texte).toBe('Les deux mots de passe sont identiques.');
  });
});

describe('contrôle des étapes', () => {
  it('lieu : pays obligatoire, ville en lettres', async () => {
    const c = config({ pays_defaut: '', champs: { pays: 'obligatoire', ville: 'obligatoire', telephone: 'masque' } });
    const r = await controlerEtape('lieu', contexte(c, { saisie: saisie(c) }));
    expect(r).toMatchObject({ valide: false, focus: 'pays', etats: { pays: { texte: 'Choisissez votre pays.' } } });
    const r2 = await controlerEtape('lieu', contexte(c, { saisie: saisie(c, { pays: 'CI' }) }));
    expect(r2.etats.ville?.texte).toBe('Indiquez votre ville.');
    const r3 = await controlerEtape('lieu', contexte(c, { saisie: saisie(c, { pays: 'CI', ville: 'Abidjan 2' }) }));
    expect(r3.etats.ville?.texte).toBe('Écrivez le nom de votre ville en lettres.');
    expect((await controlerEtape('lieu', contexte(c, { saisie: saisie(c, { pays: 'CI', ville: "Grand-Bassam" }) }))).valide).toBe(true);
  });

  it('identité : vide, déjà pris, disponibilité', async () => {
    const c = config();
    expect((await controlerEtape('identite', contexte(c))).etats.email?.texte).toBe('Indiquez votre adresse email.');
    const s = saisie(c, { email: 'awa@kela.ci' });
    const pris = await controlerEtape('identite', contexte(c, { saisie: s, pris: { email: 'Déjà utilisé.' } }));
    expect(pris.etats.email?.texte).toBe('Déjà utilisé.');
    const libre = await controlerEtape('identite', contexte(c, { saisie: s }));
    expect(libre).toMatchObject({ valide: true, etats: { email: { classe: 'ok', texte: "C'est bon, aucun compte ne l'utilise." } } });
    const occupe = await controlerEtape('identite', contexte(c, {
      saisie: s,
      disponibilite: async () => ({ disponible: false, format: true, message: 'Un compte existe déjà.' }),
    }));
    expect(occupe).toMatchObject({ valide: false, pris: { email: 'Un compte existe déjà.' } });
    // Pas de réponse lisible : on laisse passer (le serveur revérifie).
    expect((await controlerEtape('identite', contexte(c, { saisie: s, disponibilite: async () => null }))).valide).toBe(true);
  });

  it('identité par téléphone : code demandé puis 6 chiffres', async () => {
    const c = config();
    const s = saisie(c, { telephone: '0708091011' });
    const base = contexte(c, { mode: 'telephone', saisie: s });
    expect((await controlerEtape('identite', base)).etats.telephone?.texte).toBe("Demandez d'abord le code par SMS.");
    const r = await controlerEtape('identite', { ...base, codeDemande: true, saisie: { ...s, code: '12a456' } });
    expect(r).toMatchObject({ valide: false, focus: 'code', etats: { code: { texte: 'Écrivez les 6 chiffres reçus.' } } });
    expect((await controlerEtape('identite', { ...base, codeDemande: true, saisie: { ...s, code: '123456' } })).valide).toBe(true);
  });

  it('téléphone de contact et mot de passe', async () => {
    const c = config({ champs: { pays: 'obligatoire', ville: 'facultatif', telephone: 'obligatoire' } });
    expect((await controlerEtape('telephone', contexte(c))).etats.telephone_contact?.texte).toBe('Indiquez votre numéro de téléphone.');
    expect((await controlerEtape('telephone', contexte(c, { saisie: saisie(c, { telephone_contact: '0708' }) }))).focus).toBe('telephone_contact');
    const mauvaisCode = await controlerEtape('telephone', contexte(c, { saisie: saisie(c, { telephone_contact: '0708091011', indicatif: '225x' }) }));
    expect(mauvaisCode).toMatchObject({ focus: 'indicatif', etats: { indicatif: { texte: "Le code pays s'écrit comme +225." } } });
    expect((await controlerEtape('mdp', contexte(c, { saisie: saisie(c, { mot_de_passe: 'court' }) }))).focus).toBe('mot_de_passe');
    const diff = await controlerEtape('mdp', contexte(c, { saisie: saisie(c, { mot_de_passe: 'assez-long', confirmation: 'autre-chose' }) }));
    expect(diff.etats.confirmation?.texte).toBe('Les deux mots de passe sont différents.');
  });

  it('lit une réponse de disponibilité', () => {
    expect(lireDisponibilite('identifiant', { disponible: true }).etat.texte).toBe('Ce nom est libre.');
    expect(lireDisponibilite('email', { erreur: 'Trop de vérifications.' })).toEqual({ valide: false, etat: { classe: 'erreur', texte: 'Trop de vérifications.' } });
    expect(adresseDisponibilite('https://m.exemple.com', 'email', 'a+b@c.d')).toBe(
      'https://m.exemple.com/management/public/inscription/disponible?champ=email&valeur=a%2Bb%40c.d',
    );
  });
});

describe('envoi', () => {
  it('construit le même corps que le site', () => {
    const c = config();
    const s = saisie(c, {
      nom: 'Awa Koné', ville: 'Abidjan', email: 'awa@kela.ci', identifiant: 'ignore', telephone_contact: '0708091011',
      mot_de_passe: 'Kela-Devis-2027', confirmation: 'Kela-Devis-2027',
    });
    expect(corpsInscription(c, 'email', s)).toEqual({
      mode: 'email', email: 'awa@kela.ci', nom: 'Awa Koné', mot_de_passe: 'Kela-Devis-2027', code: '', site_web: '',
      pays: 'CI', ville: 'Abidjan', indicatif: '+225', telephone_contact: '0708091011',
    });
    const parSms = corpsInscription(c, 'telephone', { ...s, telephone: '0708091011', code: '123456' });
    expect(parSms).toMatchObject({ mode: 'telephone', telephone: '0708091011', code: '123456', telephone_contact: '' });
    const masques = config({ champs: { pays: 'masque', ville: 'masque', telephone: 'masque' } });
    expect(corpsInscription(masques, 'email', s)).toMatchObject({ pays: '', ville: '' });
  });

  it('ramène une erreur du serveur à l’étape du champ', () => {
    const c = config();
    expect(issueErreur({ erreur: 'Choisissez votre pays dans la liste.', champ: 'pays' }, c, 'email')).toEqual({
      etape: 'lieu', champ: 'pays', message: 'Choisissez votre pays dans la liste.',
    });
    expect(issueErreur({ erreur: 'Code incorrect.', champ: 'code' }, c, 'telephone')).toMatchObject({ etape: 'identite', champ: 'code' });
    expect(issueErreur({ erreur: 'Trop court', champ: 'mot_de_passe' }, c, 'email')).toMatchObject({ etape: 'mdp' });
    expect(issueErreur({ erreur: 'Ce numéro n’est pas valide.', champ: 'telephone_contact' }, c, 'email')).toMatchObject({ etape: 'telephone' });
    expect(issueErreur({ erreur: 'Demande refusée.' }, c, 'email')).toEqual({ message: 'Demande refusée.' });
    expect(issueErreur({}, c, 'email')).toEqual({ message: 'La création du compte a échoué. Réessayez dans un instant.' });
    expect(etapeDuChamp('indicatif', 'telephone')).toBe('lieu');
  });

  it('envoie l’origine du serveur, attendue par inscription.py', async () => {
    let recu: RequestInit | undefined;
    const r = await poster(async (url, init) => {
      recu = init;
      expect(url).toBe('https://mbiling.exemple.com/management/public/inscription');
      return new Response(JSON.stringify({ identifiant: 'awa' }), { status: 201 });
    }, 'https://mbiling.exemple.com/', '/management/public/inscription', { mode: 'email' });
    expect(r).toEqual({ statut: 201, corps: { identifiant: 'awa' } });
    expect(recu?.headers).toEqual({ 'Content-Type': 'application/json', Accept: 'application/json', Origin: 'https://mbiling.exemple.com' });
    const horsLigne = await poster(async () => { throw new Error('x'); }, 'https://x', '/y', {});
    expect(horsLigne.statut).toBe(0);
    expect(horsLigne.corps.erreur).toBe('Connexion impossible. Vérifiez votre accès à internet et réessayez.');
  });

  it('calcule l’origine et découpe les mots en or', () => {
    expect(origineDe('https://Mbiling.chloe-consulting.bid:8443/app/')).toBe('https://mbiling.chloe-consulting.bid:8443');
    expect(morceauxOr('Créons votre [espace]')).toEqual([{ texte: 'Créons votre ', or: false }, { texte: 'espace', or: true }]);
  });
});
