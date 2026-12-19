import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { FournisseurApprobations } from '@/approbations/ApprobationsContexte';
import { FournisseurSession, useSession } from '@/auth/SessionContexte';
import { FournisseurLangue } from '@/i18n/LangueContexte';
import { FournisseurCanal } from '@/cloud/CanalContexte';
import { FournisseurNotifications } from '@/notifications/NotificationsContexte';
import { EcranVerrou } from '@/composants/EcranVerrou';
import { FenetreNavigateur } from '@/composants/FenetreNavigateur';
import { FournisseurVerrou, useVerrou } from '@/securite/VerrouContexte';
import { FournisseurMode } from '@/theme/ModeContexte';
import { usePalette } from '@/theme/theme';
import { polices } from '@/theme/typographie';

SplashScreen.preventAutoHideAsync();

export default function Racine() {
  return (
    <SafeAreaProvider>
      <FournisseurSession>
        <FournisseurMode>
        <FournisseurCanal>
          <FournisseurApprobations>
            <FournisseurNotifications>
              <FournisseurVerrou>
                <FournisseurLangue>
                  <Navigation />
                </FournisseurLangue>
              </FournisseurVerrou>
            </FournisseurNotifications>
          </FournisseurApprobations>
        </FournisseurCanal>
        </FournisseurMode>
      </FournisseurSession>
    </SafeAreaProvider>
  );
}

/**
 * Sans session : seulement la connexion et l'inscription. Avec une session : les onglets et les réglages.
 * L'écran de démarrage reste affiché tant que les polices, la session et le verrou ne sont pas prêts.
 */
function Navigation() {
  const c = usePalette();
  const session = useSession();
  const verrou = useVerrou();
  const [policesChargees, erreurPolices] = useFonts(polices);

  const pret = (policesChargees || !!erreurPolices) && session.statut !== 'demarrage' && verrou.actif !== null;

  useEffect(() => {
    if (pret) SplashScreen.hideAsync();
  }, [pret]);

  if (!pret) return null;

  const connecte = session.statut === 'connecte';
  return (
    <>
      <StatusBar style={c.estSombre ? 'light' : 'dark'} />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.fond } }}>
        <Stack.Protected guard={connecte}>
          <Stack.Screen name="(onglets)" />
          <Stack.Screen name="reglages" options={{ presentation: 'modal' }} />
          <Stack.Screen name="discussion/[profil]/[session]" />
          <Stack.Screen name="navigateur" />
          <Stack.Screen name="premiers-pas" options={{ gestureEnabled: false }} />
          <Stack.Screen name="agent/nouveau" />
          <Stack.Screen name="agent/fiche/[nom]" />
          <Stack.Screen name="groupes/index" />
          <Stack.Screen name="groupes/nouveau" />
          <Stack.Screen name="groupes/[salon]" />
          <Stack.Screen name="tache/[id]" />
          <Stack.Screen name="tache/nouvelle" />
          <Stack.Screen name="configuration/modeles" />
          <Stack.Screen name="configuration/taches-auxiliaires" />
          <Stack.Screen name="configuration/melange" />
          <Stack.Screen name="configuration/competences" />
          <Stack.Screen name="configuration/competence-editeur" />
          <Stack.Screen name="configuration/mcp" />
          <Stack.Screen name="configuration/mcp-ajout" />
          <Stack.Screen name="configuration/messageries" />
          <Stack.Screen name="configuration/messagerie/[id]" />
        </Stack.Protected>
        <Stack.Protected guard={!connecte}>
          <Stack.Screen name="connexion" />
          <Stack.Screen name="inscription" />
        </Stack.Protected>
      </Stack>
      {/* L'agent se sert du navigateur du PC : vignette en direct sur toutes les pages. */}
      {connecte && !verrou.verrouille ? <FenetreNavigateur /> : null}
      {connecte && verrou.verrouille ? <EcranVerrou /> : null}
    </>
  );
}
