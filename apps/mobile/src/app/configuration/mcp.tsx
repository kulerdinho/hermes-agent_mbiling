import * as WebBrowser from 'expo-web-browser';
import { router, useFocusEffect, type Href } from 'expo-router';
import { useCallback, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { Alert, Modal, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useGestionSession } from '@/auth/SessionContexte';
import { IconePlus } from '@/composants/configuration/Icones';
import { Bouton, Carte, Champ, Chargement, Ecran, Erreur, Etiquette, Pastille, TexteDiscret, Vide, stylesConfig, useAvis } from '@/composants/configuration/ui';
import { texteErreur } from '@/configuration/api';
import {
  activerConnecteur,
  authentifierConnecteur,
  chargerCatalogueMcp,
  chargerConnecteurs,
  cibleConnecteur,
  diagnosticsParNom,
  estUrlWeb,
  installerConnecteur,
  libelleAuth,
  prendreAvis,
  supprimerConnecteur,
  testerConnecteur,
  texteTest,
  tronquer,
  variablesInstallation,
  type Connecteur,
  type Diagnostic,
  type EntreeCatalogue,
  type ResultatTest,
} from '@/configuration/mcp';
import { t } from '@/i18n';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

/** Connecteurs MCP : la page MCP du site (vos connecteurs, catalogue, ajout). */
export default function EcranMcp() {
  const c = usePalette();
  const gestion = useGestionSession();
  const appel = useCallback((ch: string, init?: RequestInit) => gestion.appel(ch, init), [gestion]);
  const { avis, montrer } = useAvis();
  const [noteRedemarrage, setNoteRedemarrage] = useState<string | null>(null);
  const [installationEnCours, setInstallationEnCours] = useState<string | null>(null);
  const [connecteurs, setConnecteurs] = useState<Connecteur[] | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [tests, setTests] = useState<Record<string, ResultatTest>>({});
  const [occupe, setOccupe] = useState<Record<string, string>>({});
  const [catalogue, setCatalogue] = useState<{ entrees: EntreeCatalogue[]; diagnostics: Diagnostic[] } | null>(null);
  const [erreurCatalogue, setErreurCatalogue] = useState<string | null>(null);
  const [installation, setInstallation] = useState<EntreeCatalogue | null>(null);

  const charger = useCallback(() => {
    setErreur(null);
    chargerConnecteurs(appel)
      .then(setConnecteurs)
      .catch((e) => setErreur(texteErreur(e)));
    setErreurCatalogue(null);
    chargerCatalogueMcp(appel)
      .then(setCatalogue)
      .catch((e) => setErreurCatalogue(texteErreur(e)));
  }, [appel]);

  useFocusEffect(
    useCallback(() => {
      charger();
      const message = prendreAvis();
      if (message) montrer(message);
    }, [charger, montrer]),
  );

  const marquer = (nom: string, action: string | null) =>
    setOccupe((p) => {
      const n = { ...p };
      if (action) n[nom] = action;
      else delete n[nom];
      return n;
    });

  const tester = async (nom: string) => {
    marquer(nom, 'test');
    try {
      const r = await testerConnecteur(appel, nom);
      setTests((p) => ({ ...p, [nom]: r }));
      if (r.ok) montrer(`${nom}: ${t('configuration.mcp.nOutils').replace('{n}', String(r.outils.length))}`);
      else montrer(`${nom}: ${r.erreur || t('configuration.mcp.echec')}`, 'danger');
    } catch (e) {
      montrer(t('configuration.mcp.echecTest').replace('{erreur}', texteErreur(e)), 'danger');
    } finally {
      marquer(nom, null);
    }
  };

  const basculer = async (s: Connecteur) => {
    marquer(s.nom, 'bascule');
    try {
      await activerConnecteur(appel, s.nom, !s.actif);
      setConnecteurs((p) => p?.map((x) => (x.nom === s.nom ? { ...x, actif: !s.actif } : x)) ?? p);
      setNoteRedemarrage(t('configuration.mcp.noteRedemarrage'));
    } catch (e) {
      montrer(t('configuration.mcp.echecMiseAJour').replace('{erreur}', texteErreur(e)), 'danger');
    } finally {
      marquer(s.nom, null);
    }
  };

  const supprimer = (s: Connecteur) =>
    Alert.alert(t('configuration.mcp.supprimerTitre'), t('configuration.mcp.supprimerTexte').replace('{nom}', s.nom), [
      { text: t('commun.annuler'), style: 'cancel' },
      {
        text: t('configuration.supprimer'),
        style: 'destructive',
        onPress: async () => {
          marquer(s.nom, 'suppression');
          try {
            await supprimerConnecteur(appel, s.nom);
            montrer(t('configuration.mcp.supprime').replace('{nom}', tronquer(s.nom, 30)));
            setTests((p) => {
              const n = { ...p };
              delete n[s.nom];
              return n;
            });
            charger();
          } catch (e) {
            montrer(t('configuration.mcp.echecSuppression').replace('{erreur}', texteErreur(e)), 'danger');
          } finally {
            marquer(s.nom, null);
          }
        },
      },
    ]);

  const authentifier = async (s: Connecteur) => {
    marquer(s.nom, 'auth');
    // Android rend la main dès l'ouverture ; iOS seulement à la fermeture du navigateur.
    let fermeLe: number | null = null;
    try {
      const flux = await authentifierConnecteur({
        appel,
        nom: s.nom,
        ouvrir: async (url) => {
          void WebBrowser.openBrowserAsync(url)
            .then(() => {
              if (Platform.OS === 'ios') fermeLe = Date.now();
            })
            .catch(() => undefined);
        },
        // Un court délai après la fermeture : le serveur reçoit le retour juste avant.
        fenetreFermee: () => fermeLe !== null && Date.now() - fermeLe > 4000,
      });
      setTests((p) => ({ ...p, [s.nom]: { ok: true, erreur: '', outils: flux.outils } }));
      montrer(`${s.nom}: ${t('configuration.mcp.authOk')}`);
    } catch (e) {
      montrer(t('configuration.mcp.echecAuth').replace('{erreur}', texteErreur(e)), 'danger');
    } finally {
      marquer(s.nom, null);
    }
  };

  const installer = async (e: EntreeCatalogue, env: Record<string, string>) => {
    setInstallationEnCours(e.nom);
    try {
      const r = await installerConnecteur(appel, e.nom, env);
      montrer(r.arrierePlan ? t('configuration.mcp.installationLancee') : t('configuration.mcp.installeMessage').replace('{nom}', tronquer(e.nom, 30)));
      setInstallation(null);
      charger();
    } catch (err) {
      montrer(t('configuration.mcp.echecInstallation').replace('{erreur}', texteErreur(err)), 'danger');
    } finally {
      setInstallationEnCours(null);
    }
  };

  const diagnostics = catalogue ? diagnosticsParNom(catalogue.diagnostics) : {};
  const defilement = useRef<ComponentRef<typeof ScrollView>>(null);

  return (
    <Ecran
      refDefilement={defilement}
      titre={t('configuration.mcp.titre')}
      sousTitre={connecteurs ? t('configuration.mcp.sousTitre').replace('{n}', String(connecteurs.length)) : undefined}
      pied={
        <Bouton
          variante="or"
          icone={<IconePlus couleur={c.surAccent} taille={16} />}
          libelle={t('configuration.mcp.ajouter')}
          onPress={() => router.push('/configuration/mcp-ajout' as Href)}
          style={styles.flex}
        />
      }>
      <Etiquette>{t('configuration.mcp.vos').replace('{n}', String(connecteurs?.length ?? 0))}</Etiquette>
      {noteRedemarrage ? <Text style={[styles.petit, { color: c.alerte }]}>{noteRedemarrage}</Text> : null}
      {erreur ? <Erreur texte={erreur} onReessayer={charger} /> : null}
      {!connecteurs && !erreur ? <Chargement /> : null}
      {connecteurs && connecteurs.length === 0 ? (
        <Vide texte={t('configuration.mcp.aucun')}>
          <Bouton petit libelle={t('configuration.mcp.parcourir')} onPress={() => defilement.current?.scrollToEnd({ animated: true })} />
        </Vide>
      ) : null}
      {connecteurs?.map((s) => {
        const test = texteTest(tests[s.nom]);
        const action = occupe[s.nom];
        return (
          <Carte key={s.nom} style={[stylesConfig.carteInterieur, !s.actif && styles.attenue]}>
            <View style={stylesConfig.enLigne}>
              <Text style={[stylesConfig.nom, { color: c.texte }]}>{s.nom}</Text>
              <Pastille ton="secondaire" libelle={s.transport} />
              {s.auth ? <Pastille libelle={`auth: ${libelleAuth(s.auth)}`} /> : null}
              {!s.actif ? <Pastille libelle={t('configuration.mcp.desactiveBadge')} /> : null}
            </View>
            <Text numberOfLines={2} style={[stylesConfig.mono, { color: c.texteDiscret, fontSize: 11.5 }]}>
              {cibleConnecteur(s)}
            </Text>
            {s.variables > 0 ? (
              <TexteDiscret style={styles.petit}>
                {t(s.variables === 1 ? 'configuration.mcp.variable' : 'configuration.mcp.variables').replace('{n}', String(s.variables))}
              </TexteDiscret>
            ) : null}
            {test ? <Text style={[styles.petit, { color: test.ok ? c.succes : c.danger }]}>{test.texte}</Text> : null}
            <View style={stylesConfig.enLigne}>
              {s.auth === 'oauth' ? (
                <Bouton petit libelle={t('configuration.mcp.authentifier')} enCours={action === 'auth'} desactive={!!action && action !== 'auth'} onPress={() => void authentifier(s)} />
              ) : null}
              <Bouton
                petit
                libelle={s.actif ? t('configuration.mcp.desactiver') : t('configuration.mcp.activer')}
                enCours={action === 'bascule'}
                desactive={!!action && action !== 'bascule'}
                onPress={() => void basculer(s)}
              />
              <Bouton petit libelle={t('configuration.mcp.tester')} enCours={action === 'test'} desactive={!!action && action !== 'test'} onPress={() => void tester(s.nom)} />
              <Bouton petit variante="danger" libelle={t('configuration.supprimer')} enCours={action === 'suppression'} desactive={!!action && action !== 'suppression'} onPress={() => supprimer(s)} />
            </View>
          </Carte>
        );
      })}

      <Etiquette>{t('configuration.mcp.catalogue').replace('{n}', String(catalogue?.entrees.length ?? 0))}</Etiquette>
      <TexteDiscret style={styles.petit}>{t('configuration.mcp.catalogueAide')}</TexteDiscret>
      {erreurCatalogue ? <Erreur texte={erreurCatalogue} onReessayer={charger} /> : null}
      {!catalogue && !erreurCatalogue ? <Chargement /> : null}
      {catalogue && catalogue.entrees.length === 0 ? <Vide texte={t('configuration.mcp.catalogueVide')} /> : null}
      {catalogue?.entrees.map((e) => {
        const enCours = installationEnCours === e.nom;
        return (
          <Carte key={e.nom} style={stylesConfig.carteInterieur}>
            <View style={stylesConfig.enLigne}>
              <Text style={[stylesConfig.nom, { color: c.texte }]}>{e.nom}</Text>
              <Pastille ton="secondaire" libelle={e.transport} />
              <Pastille libelle={`auth: ${e.auth}`} />
              {e.source && estUrlWeb(e.source) ? (
                <Bouton petit variante="texte" libelle={t('configuration.mcp.source')} onPress={() => void WebBrowser.openBrowserAsync(e.source).catch(() => undefined)} />
              ) : e.source ? (
                <Pastille libelle={e.source} />
              ) : null}
              {e.installe ? <Pastille ton="succes" libelle={t('configuration.mcp.installe')} /> : null}
              {e.installe && !e.actif ? <Pastille libelle={t('configuration.mcp.desactiveBadge')} /> : null}
            </View>
            {e.description ? <TexteDiscret style={styles.petit}>{e.description}</TexteDiscret> : null}
            {e.transport === 'http' && e.url ? (
              <Text style={[styles.petit, { color: c.texteDiscret }]}>
                <Text style={styles.gras}>{t('configuration.mcp.pointAcces')}</Text> <Text style={stylesConfig.mono}>{e.url}</Text>
              </Text>
            ) : null}
            {e.transport === 'stdio' && e.commande ? (
              <Text style={[styles.petit, { color: c.texteDiscret }]}>
                <Text style={styles.gras}>{t('configuration.mcp.lance')}</Text> <Text style={stylesConfig.mono}>{[e.commande, ...e.arguments].join(' ')}</Text>
              </Text>
            ) : null}
            {e.installeDepuis ? (
              <Text style={[styles.petit, { color: c.texteDiscret }]}>
                <Text style={styles.gras}>{t('configuration.mcp.installeDepuis')}</Text>{' '}
                <Text
                  style={estUrlWeb(e.installeDepuis) ? { color: c.accentTexte, textDecorationLine: 'underline' } : stylesConfig.mono}
                  onPress={estUrlWeb(e.installeDepuis) ? () => void WebBrowser.openBrowserAsync(e.installeDepuis).catch(() => undefined) : undefined}>
                  {e.installeDepuis}
                </Text>
                {e.reference ? ` @ ${e.reference}` : ''}
              </Text>
            ) : null}
            {e.initialisation.length > 0 ? (
              <Depliable titre={t('configuration.mcp.initialisation').replace('{n}', String(e.initialisation.length))}>
                {e.initialisation.map((cmd, i) => (
                  <Text key={i} style={[stylesConfig.mono, { color: c.texteDiscret, fontSize: 11.5 }]}>
                    • {cmd}
                  </Text>
                ))}
              </Depliable>
            ) : null}
            {e.notes ? (
              <Depliable titre={t('configuration.mcp.notes')}>
                <TexteDiscret style={styles.petit}>{e.notes}</TexteDiscret>
              </Depliable>
            ) : null}
            {(diagnostics[e.nom] ?? []).map((m, i) => (
              <Text key={i} style={[styles.petit, { color: c.alerte }]}>
                {m}
              </Text>
            ))}
            {e.installe ? null : (
              <Bouton
                petit
                variante="or"
                libelle={enCours ? t('configuration.mcp.installation') : t('configuration.mcp.installer')}
                enCours={enCours}
                onPress={() => (e.variables.length > 0 ? setInstallation(e) : void installer(e, {}))}
                style={styles.debut}
              />
            )}
          </Carte>
        );
      })}
      <InstallationCatalogue
        entree={installation}
        enCours={!!installation && installationEnCours === installation.nom}
        onFermer={() => setInstallation(null)}
        onInstaller={(env) => installation && void installer(installation, env)}
        montrer={montrer}
      />
      {avis}
    </Ecran>
  );
}

/** Fenêtre d'installation : les valeurs demandées par le connecteur (obligatoires marquées *). */
function InstallationCatalogue({
  entree,
  enCours,
  onFermer,
  onInstaller,
  montrer,
}: {
  entree: EntreeCatalogue | null;
  enCours: boolean;
  onFermer: () => void;
  onInstaller: (env: Record<string, string>) => void;
  montrer: (texte: string, ton?: 'succes' | 'danger') => void;
}) {
  const [saisies, setSaisies] = useState<Record<string, string>>({});

  const installer = () => {
    if (!entree) return;
    const r = variablesInstallation(entree, saisies);
    if ('manquant' in r) {
      montrer(t('configuration.mcp.variableRequise').replace('{nom}', r.manquant), 'danger');
      return;
    }
    onInstaller(r.env);
  };

  return (
    <Modal visible={!!entree} animationType="slide" onRequestClose={onFermer} onShow={() => setSaisies({})}>
      {entree ? (
        <Ecran
          titre={t('configuration.mcp.installerTitre').replace('{nom}', entree.nom)}
          pied={
            <>
              <Bouton libelle={t('commun.annuler')} onPress={onFermer} desactive={enCours} style={styles.annuler} />
              <Bouton
                variante="or"
                libelle={enCours ? t('configuration.mcp.installation') : t('configuration.mcp.installer')}
                enCours={enCours}
                onPress={installer}
                style={styles.flex}
              />
            </>
          }>
          <TexteDiscret style={styles.petit}>{t('configuration.mcp.valeursRequises')}</TexteDiscret>
          {entree.variables.map((v) => (
            <Champ
              key={v.nom}
              libelle={v.libelle}
              requis={v.requise}
              placeholder={v.nom}
              value={saisies[v.nom] ?? ''}
              onChangeText={(x) => setSaisies((p) => ({ ...p, [v.nom]: x }))}
              secureTextEntry
            />
          ))}
        </Ecran>
      ) : null}
    </Modal>
  );
}

/** Bloc repliable (les <details> du site). */
function Depliable({ titre, children }: { titre: string; children: ReactNode }) {
  const c = usePalette();
  const [ouvert, setOuvert] = useState(false);
  return (
    <View>
      <Text accessibilityRole="button" accessibilityState={{ expanded: ouvert }} onPress={() => setOuvert((o) => !o)} style={[styles.petit, { color: c.texteDiscret }]}>
        {ouvert ? '▾' : '▸'} {titre}
      </Text>
      {ouvert ? <View style={styles.depliable}>{children}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  annuler: { width: 110 },
  petit: { fontFamily: famille.texte, fontSize: 12, lineHeight: 17 },
  attenue: { opacity: 0.6 },
  gras: { fontFamily: famille.texteFort },
  depliable: { marginTop: 4, marginLeft: 10, gap: 2 },
  debut: { alignSelf: 'flex-start' },
});
