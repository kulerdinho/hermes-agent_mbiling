import { ErreurApi } from '../api';
import {
  ajouterIdTelegram,
  appairageTermine,
  construireMiseAJour,
  joindreListe,
  lireMessagerie,
  pastilleEtat,
  separerListe,
  tempsRestant,
  verifierChamp,
} from '../messageries';
import { redemarrageRequis, signalerRedemarrage, abonnerRedemarrage, textesResume } from '../resume';

const telegram = lireMessagerie({
  id: 'telegram',
  name: 'Telegram',
  configured: true,
  state: 'connected',
  env_vars: [
    { key: 'TELEGRAM_BOT_TOKEN', required: true, is_set: true, is_password: true, prompt: 'Bot token' },
    { key: 'TELEGRAM_ALLOWED_USERS', is_list: true, is_set: true, value: '111,222', prompt: 'Allowed users' },
  ],
});

describe('formulaire de messagerie', () => {
  it("refuse d'enregistrer un formulaire inchangé", () => {
    expect(construireMiseAJour(telegram, { TELEGRAM_BOT_TOKEN: '', TELEGRAM_ALLOWED_USERS: '111,222' })).toEqual({
      erreur: 'Rien à enregistrer — remplissez au moins un champ.',
    });
  });

  it('efface une liste vidée et ne renvoie que les champs remplis', () => {
    expect(construireMiseAJour(telegram, { TELEGRAM_BOT_TOKEN: '', TELEGRAM_ALLOWED_USERS: '' })).toEqual({
      corps: { env: {}, enabled: true, clear_env: ['TELEGRAM_ALLOWED_USERS'] },
    });
  });

  it('signale les champs invalides', () => {
    const r = construireMiseAJour(telegram, { TELEGRAM_BOT_TOKEN: 'abc', TELEGRAM_ALLOWED_USERS: '111,x' });
    expect(r).toMatchObject({ erreur: 'Corrigez les champs signalés avant d\'enregistrer.' });
    expect('erreursChamps' in r && Object.keys(r.erreursChamps ?? {})).toEqual(['TELEGRAM_BOT_TOKEN', 'TELEGRAM_ALLOWED_USERS']);
  });

  it('vérifie les préfixes Slack et les identifiants de membre', () => {
    expect(verifierChamp({ cle: 'SLACK_BOT_TOKEN', libelle: 'Bot token', description: '' }, 'abc')).toContain('xoxb-');
    expect(verifierChamp({ cle: 'SLACK_ALLOWED_USERS', libelle: '', description: '' }, 'U01ABC2DEF3, *,')).toBeNull();
    expect(verifierChamp({ cle: 'SLACK_ALLOWED_USERS', libelle: '', description: '' }, 'bob')).toContain('bob');
  });

  it('range les listes séparées par des virgules', () => {
    expect(separerListe('a, b\nc,,')).toEqual(['a', 'b', 'c']);
    expect(joindreListe(['a', ' a', 'b', ''])).toBe('a,b');
  });
});

describe('état et appairage', () => {
  it("montre l'état, le relais d'abord", () => {
    expect(pastilleEtat({ etat: 'connected', relaisExclusif: false, coupeeParRelais: false })).toEqual({ ton: 'succes', libelle: 'Connectée' });
    expect(pastilleEtat({ etat: 'connected', relaisExclusif: true, coupeeParRelais: false }).libelle).toBe('Via Team Gateway');
    expect(pastilleEtat({ etat: 'inconnu', relaisExclusif: false, coupeeParRelais: false })).toEqual({ ton: 'contour', libelle: 'inconnu' });
  });

  it('compte le temps restant', () => {
    expect(tempsRestant('2026-01-01T00:01:05Z', Date.parse('2026-01-01T00:00:00Z'))).toBe('1:05');
    expect(tempsRestant('2026-01-01T00:00:00Z', Date.parse('2026-01-01T00:00:01Z'))).toBe('expiré');
  });

  it('ajoute un identifiant Telegram numérique sans doublon', () => {
    expect(ajouterIdTelegram(['1'], ' 2 ')).toEqual({ ids: ['1', '2'] });
    expect(ajouterIdTelegram(['1'], '1')).toEqual({ ids: ['1'] });
    expect(ajouterIdTelegram([], '@moi')).toHaveProperty('erreur');
  });

  it("reconnaît la fin définitive d'un appairage", () => {
    expect(appairageTermine(new ErreurApi(410, 'Pairing expired'))).toBe(true);
    expect(appairageTermine(new ErreurApi(500, 'expired'))).toBe(false);
    expect(appairageTermine(new ErreurApi(410, 'claimed'), /\b(expired|gone)\b/i)).toBe(false);
  });
});

describe('résumé des réglages', () => {
  it('écrit les quatre valeurs', () => {
    expect(textesResume({ modele: 'gpt-5', competences: { actives: 3, total: 5 }, connecteurs: 2, messageries: 1 })).toEqual({
      modele: 'gpt-5',
      competences: '3 / 5 activées',
      connecteurs: '2',
      messageries: '1 connectée',
    });
    expect(textesResume({ modele: null, competences: null, connecteurs: null, messageries: 2 }).messageries).toBe('2 connectées');
  });

  it('partage le besoin de redémarrage entre les écrans', () => {
    const rappel = jest.fn();
    const desabonner = abonnerRedemarrage(rappel);
    signalerRedemarrage(true);
    expect(redemarrageRequis()).toBe(true);
    signalerRedemarrage(true);
    expect(rappel).toHaveBeenCalledTimes(1);
    desabonner();
    signalerRedemarrage(false);
    expect(rappel).toHaveBeenCalledTimes(1);
  });
});
