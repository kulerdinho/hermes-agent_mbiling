import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useGestionSession } from '@/auth/SessionContexte';
import { Bouton, Champ, Ecran, Segments, TexteDiscret, useAvis } from '@/composants/configuration/ui';
import { texteErreur } from '@/configuration/api';
import { ajouterConnecteur, brouillonVide, deposerAvis, corpsConnecteur, type AuthHttp, type Brouillon, type Transport } from '@/configuration/mcp';
import { t } from '@/i18n';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

/** Ajout d'un connecteur MCP à la main (formulaire « Ajouter un serveur MCP » du site). */
export default function EcranAjoutMcp() {
  const c = usePalette();
  const gestion = useGestionSession();
  const { avis, montrer } = useAvis();
  const [b, setB] = useState<Brouillon>(brouillonVide);
  const [enCours, setEnCours] = useState(false);
  const maj = (champ: Partial<Brouillon>) => setB((p) => ({ ...p, ...champ }));

  const ajouter = async () => {
    let corps;
    try {
      corps = corpsConnecteur(b);
    } catch (e) {
      montrer(e instanceof Error ? e.message : t('configuration.mcpAjout.invalide'), 'danger');
      return;
    }
    setEnCours(true);
    try {
      await ajouterConnecteur((ch, init) => gestion.appel(ch, init), corps);
      deposerAvis(b.transport === 'http' && b.auth === 'oauth' ? t('configuration.mcpAjout.ajouteOAuth') : t('configuration.mcpAjout.ajoute'));
      router.back();
    } catch (e) {
      montrer(t('configuration.mcpAjout.echec').replace('{erreur}', texteErreur(e)), 'danger');
    } finally {
      setEnCours(false);
    }
  };

  return (
    <Ecran
      titre={t('configuration.mcpAjout.titre')}
      pied={
        <>
          <Bouton libelle={t('commun.annuler')} onPress={() => router.back()} desactive={enCours} style={styles.annuler} />
          <Bouton
            variante="or"
            libelle={enCours ? t('configuration.mcpAjout.ajoutEnCours') : t('configuration.mcpAjout.ajouter')}
            enCours={enCours}
            onPress={() => void ajouter()}
            style={styles.flex}
          />
        </>
      }>
      <Champ libelle={t('configuration.mcpAjout.nom')} placeholder="my-server" value={b.nom} onChangeText={(v) => maj({ nom: v })} autoFocus />
      <View style={styles.bloc}>
        <Text style={[styles.libelle, { color: c.texte }]}>{t('configuration.mcpAjout.transport')}</Text>
        <Segments<Transport>
          options={[
            ['http', 'HTTP/SSE'],
            ['stdio', 'stdio'],
          ]}
          valeur={b.transport}
          onChange={(v) => maj(v === 'stdio' ? { transport: v, jeton: '' } : { transport: v })}
        />
      </View>
      {b.transport === 'http' ? (
        <>
          <Champ libelle="URL" placeholder="https://example.com/mcp" keyboardType="url" value={b.url} onChangeText={(v) => maj({ url: v })} />
          <View style={styles.bloc}>
            <Text style={[styles.libelle, { color: c.texte }]}>{t('configuration.mcpAjout.authentification')}</Text>
            <Segments<AuthHttp>
              options={[
                ['none', t('configuration.mcpAjout.aucune')],
                ['header', t('configuration.mcpAjout.jeton')],
                ['oauth', 'OAuth'],
              ]}
              valeur={b.auth}
              onChange={(v) => maj(v !== 'header' ? { auth: v, jeton: '' } : { auth: v })}
            />
          </View>
          {b.auth === 'header' ? (
            <Champ
              libelle={t('configuration.mcpAjout.jeton')}
              placeholder={t('configuration.mcpAjout.jetonExemple')}
              secureTextEntry
              textContentType="none"
              value={b.jeton}
              onChangeText={(v) => maj({ jeton: v })}
              aide={t('configuration.mcpAjout.jetonAide')}
            />
          ) : null}
          {b.auth === 'oauth' ? <TexteDiscret style={styles.petit}>{t('configuration.mcpAjout.oauthAide')}</TexteDiscret> : null}
        </>
      ) : (
        <>
          <Champ libelle={t('configuration.mcpAjout.commande')} placeholder="npx" value={b.commande} onChangeText={(v) => maj({ commande: v })} />
          <Champ libelle={t('configuration.mcpAjout.arguments')} placeholder="-y @modelcontextprotocol/server-foo" value={b.arguments} onChangeText={(v) => maj({ arguments: v })} />
          <Champ
            libelle={t('configuration.mcpAjout.environnement')}
            placeholder={'API_KEY=secret\nDEBUG=1'}
            multiligne
            mono
            value={b.variables}
            onChangeText={(v) => maj({ variables: v })}
          />
        </>
      )}
      {avis}
    </Ecran>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  annuler: { width: 110 },
  bloc: { gap: 6 },
  libelle: { fontFamily: famille.texteFort, fontSize: 13 },
  petit: { fontSize: 12 },
});
