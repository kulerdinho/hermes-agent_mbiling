import { screen } from '@testing-library/react-native';
import { Slot } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';

import Onglets from '@/app/(onglets)/_layout';
import Approbations from '@/app/(onglets)/approbations';
import Chat from '@/app/(onglets)/chat';
import Equipe from '@/app/(onglets)/equipe';
import Aujourdhui from '@/app/(onglets)/index';
import Taches from '@/app/(onglets)/taches';
import { GestionSession } from '@/auth/gestionSession';
import { FournisseurSession } from '@/auth/SessionContexte';

jest.mock('expo-haptics', () => ({ selectionAsync: jest.fn(() => Promise.resolve()) }));

/** Une session déjà connectée, servie par un faux Cloud qui connaît l'utilisateur. */
function sessionConnectee() {
  const jetons = { acces: 'A', renouvellement: 'R', expireA: 0, fournisseur: 'p', utilisateur: 'u' };
  return new GestionSession({
    serveur: 'https://cellule.test',
    retour: 'mbiling://connexion',
    requete: async () => Response.json({ user_id: 'u', email: 'josue@exemple.com', display_name: 'Josué Mbili' }),
    coffre: { lire: async () => jetons, ecrire: async () => undefined, effacer: async () => undefined },
    ouvrirConnexion: async () => ({ type: 'annule' }),
    aleatoire: (n) => new Uint8Array(n),
    sha256Base64: async () => '',
    maintenantMs: () => 0,
  });
}

function ecrans() {
  const gestion = sessionConnectee();
  return {
    _layout: () => (
      <FournisseurSession gestion={gestion}>
        <Slot />
      </FournisseurSession>
    ),
    '(onglets)/_layout': Onglets,
    '(onglets)/index': Aujourdhui,
    '(onglets)/equipe': Equipe,
    '(onglets)/chat': Chat,
    '(onglets)/approbations': Approbations,
    '(onglets)/taches': Taches,
  };
}

describe('barre des onglets', () => {
  it("ouvre Aujourd'hui, salue l'utilisateur et affiche les 5 onglets de la maquette", async () => {
    await renderRouter(ecrans(), { initialUrl: '/' });

    expect(await screen.findByText('Bonjour Josué')).toBeOnTheScreen();
    expect(screen.getByLabelText('Ouvrir les réglages')).toBeOnTheScreen();
    expect(screen.getByText('Équipe')).toBeOnTheScreen();
    expect(screen.getByLabelText('Parler à un agent')).toBeOnTheScreen();
    expect(screen.getAllByText('Approbations').length).toBeGreaterThan(0);
    expect(screen.getByText('Tâches')).toBeOnTheScreen();
  });

  it("garde les noms des onglets quand l'écran « Parler à un agent » est ouvert", async () => {
    await renderRouter(ecrans(), { initialUrl: '/chat' });

    expect(screen.getByRole('header')).toHaveTextContent('Parler à un agent');
    expect(screen.getByText("Aujourd'hui")).toBeOnTheScreen();
    expect(screen.getByText('Équipe')).toBeOnTheScreen();
    expect(screen.getByText('Approbations')).toBeOnTheScreen();
    expect(screen.getByText('Tâches')).toBeOnTheScreen();
  });
});
