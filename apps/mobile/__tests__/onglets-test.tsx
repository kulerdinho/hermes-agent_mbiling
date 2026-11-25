import { screen } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';

import Onglets from '@/app/(onglets)/_layout';
import Approbations from '@/app/(onglets)/approbations';
import Chat from '@/app/(onglets)/chat';
import Equipe from '@/app/(onglets)/equipe';
import Aujourdhui from '@/app/(onglets)/index';
import Taches from '@/app/(onglets)/taches';

jest.mock('expo-haptics', () => ({ selectionAsync: jest.fn(() => Promise.resolve()) }));

const ecrans = {
  '(onglets)/_layout': Onglets,
  '(onglets)/index': Aujourdhui,
  '(onglets)/equipe': Equipe,
  '(onglets)/chat': Chat,
  '(onglets)/approbations': Approbations,
  '(onglets)/taches': Taches,
};

describe('barre des onglets', () => {
  it("ouvre Aujourd'hui et affiche les 5 onglets de la maquette", async () => {
    await renderRouter(ecrans, { initialUrl: '/' });

    expect(screen.getByRole('header')).toHaveTextContent("Aujourd'hui");
    expect(screen.getByText('Équipe')).toBeOnTheScreen();
    expect(screen.getByLabelText('Parler à un agent')).toBeOnTheScreen();
    expect(screen.getAllByText('Approbations').length).toBeGreaterThan(0);
    expect(screen.getByText('Tâches')).toBeOnTheScreen();
  });

  it("garde les noms des onglets quand l'écran « Parler à un agent » est ouvert", async () => {
    await renderRouter(ecrans, { initialUrl: '/chat' });

    expect(screen.getByRole('header')).toHaveTextContent('Parler à un agent');
    expect(screen.getByText("Aujourd'hui")).toBeOnTheScreen();
    expect(screen.getByText('Équipe')).toBeOnTheScreen();
    expect(screen.getByText('Approbations')).toBeOnTheScreen();
    expect(screen.getByText('Tâches')).toBeOnTheScreen();
  });
});
