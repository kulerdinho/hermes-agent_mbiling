import { Redirect, Tabs, type Href } from 'expo-router';
import { useCallback } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { doitOuvrirPremiersPas, useGardeAccueil } from '@/accueil/garde';
import { useApprobations } from '@/approbations/ApprobationsContexte';
import { useGestionSession } from '@/auth/SessionContexte';
import { BoutonCentral } from '@/composants/BoutonCentral';
import { IconeApprobations, IconeAujourdhui, IconeEquipe, IconeTaches } from '@/composants/Icones';
import { t } from '@/i18n';
import { vibrationLegere } from '@/outils/haptique';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

/**
 * Les 5 onglets de la maquette : Aujourd'hui, Équipe, [Parler à un agent], Approbations, Tâches.
 * L'onglet du milieu est un gros bouton rond surélevé.
 */
export default function Onglets() {
  const c = usePalette();
  const marges = useSafeAreaInsets();
  const enAttente = useApprobations().cartes.length;
  // Premiers pas : un espace Mbiling neuf passe par eux avant le tableau de bord (comme le web).
  const gestion = useGestionSession();
  const appel = useCallback((chemin: string, init?: RequestInit) => gestion.appel(chemin, init), [gestion]);
  const garde = useGardeAccueil(appel);

  if (doitOuvrirPremiersPas(garde)) return <Redirect href={'/premiers-pas' as Href} />;

  return (
    <Tabs
      screenListeners={{ tabPress: () => vibrationLegere() }}
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: c.accentTexte,
        tabBarInactiveTintColor: c.texteDiscret,
        tabBarLabelStyle: { fontFamily: famille.texteFort, fontSize: 10, lineHeight: 14, letterSpacing: -0.1 },
        tabBarItemStyle: { paddingHorizontal: 0 },
        tabBarStyle: {
          backgroundColor: c.barre,
          borderTopColor: c.barreBordure,
          height: 72 + marges.bottom,
          paddingTop: 8,
          paddingBottom: marges.bottom + 10,
        },
        sceneStyle: { backgroundColor: c.fond },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: t('onglet.aujourdhui'),
          tabBarIcon: ({ color }) => <IconeAujourdhui couleur={color} />,
        }}
      />
      <Tabs.Screen
        name="equipe"
        options={{
          title: t('onglet.equipe'),
          tabBarIcon: ({ color }) => <IconeEquipe couleur={color} />,
        }}
      />
      <Tabs.Screen
        name="chat"
        options={{
          title: t('onglet.chat'),
          // Pas de tabBarShowLabel ici : cette option s'appliquerait à toute la barre quand
          // l'écran est ouvert. Le bouton central dessine lui-même son contenu.
          tabBarButton: (props) => <BoutonCentral onPress={props.onPress} selectionne={!!props['aria-selected']} />,
        }}
      />
      <Tabs.Screen
        name="approbations"
        options={{
          title: t('onglet.approbations'),
          tabBarBadge: enAttente > 0 ? enAttente : undefined,
          tabBarBadgeStyle: { backgroundColor: c.alerte, color: c.surAccent, fontFamily: famille.texteGras, fontSize: 11 },
          tabBarIcon: ({ color }) => <IconeApprobations couleur={color} />,
        }}
      />
      <Tabs.Screen
        name="taches"
        options={{
          title: t('onglet.taches'),
          tabBarIcon: ({ color }) => <IconeTaches couleur={color} />,
        }}
      />
    </Tabs>
  );
}
