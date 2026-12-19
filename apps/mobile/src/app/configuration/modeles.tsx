import * as WebBrowser from 'expo-web-browser';
import { router, useFocusEffect, type Href } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useGestionSession } from '@/auth/SessionContexte';
import { ChoixModeleConfig } from '@/composants/configuration/ChoixModeleConfig';
import { ConnexionOAuth } from '@/composants/configuration/ConnexionOAuth';
import { IconeActualiser, IconeLien } from '@/composants/configuration/Icones';
import { Bouton, Carte, Chargement, Ecran, Erreur, Etiquette, Pastille, Puce, Separateur, TexteDiscret, stylesConfig, useAvis } from '@/composants/configuration/ui';
import { texteErreur } from '@/configuration/api';
import {
  affecterModele,
  chargerAuxiliaires,
  chargerJetonsVisibles,
  chargerMoa,
  chargerUtilisation,
  formatCout,
  formatJetons,
  fournisseurUsage,
  libellePrincipal,
  lignesAux,
  nomCourtModele,
  PERIODES,
  resumeAux,
  resumeMoa,
  type Auxiliaires,
  type ConfigMoa,
  type UsageModele,
  type Utilisation,
} from '@/configuration/modeles';
import { chargerFournisseursOAuth, deconnecterOAuth, expiration, libelleMethode, resumeOAuth, type FournisseurOAuth } from '@/configuration/oauth';
import { t } from '@/i18n';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

/** Modèles : la page Modèles du site (modèle principal, tâches auxiliaires, mélange, OAuth, utilisation). */
export default function EcranModeles() {
  const c = usePalette();
  const gestion = useGestionSession();
  const appel = useCallback((ch: string, init?: RequestInit) => gestion.appel(ch, init), [gestion]);
  const { avis, montrer } = useAvis();

  const [jours, setJours] = useState<number>(30);
  const [usage, setUsage] = useState<Utilisation | null>(null);
  const [aux, setAux] = useState<Auxiliaires | null>(null);
  const [moa, setMoa] = useState<ConfigMoa | null>(null);
  const [jetons, setJetons] = useState(false);
  const [chargement, setChargement] = useState(true);
  const [erreur, setErreur] = useState<string | null>(null);
  const [choixPrincipal, setChoixPrincipal] = useState(false);
  const [utiliserComme, setUtiliserComme] = useState<UsageModele | null>(null);

  const charger = useCallback(() => {
    Promise.all([chargerUtilisation(appel, jours), chargerAuxiliaires(appel).catch(() => null)])
      .then(([u, a]) => {
        setErreur(null);
        setUsage(u);
        setAux(a);
      })
      .catch((e) => setErreur(texteErreur(e)))
      .finally(() => setChargement(false));
  }, [appel, jours]);

  const rafraichirAux = useCallback(() => {
    chargerAuxiliaires(appel).then(setAux).catch(() => undefined);
    chargerMoa(appel).then(setMoa).catch(() => setMoa(null));
  }, [appel]);

  useEffect(() => {
    chargerJetonsVisibles(appel).then(setJetons);
  }, [appel]);

  useEffect(() => {
    charger();
  }, [charger]);

  // Les affectations changent ailleurs (tâches auxiliaires, mélange, Web) : on relit au retour.
  useFocusEffect(
    useCallback(() => {
      rafraichirAux();
    }, [rafraichirAux]),
  );

  const choisirPrincipal = async ({ fournisseur, modele, confirme }: { fournisseur: string; modele: string; confirme: boolean }) => {
    const r = await affecterModele(appel, { scope: 'main', task: '', provider: fournisseur, model: modele, confirm_expensive_model: confirme });
    if (r.confirmationRequise) return { confirmation: r.messageConfirmation };
    rafraichirAux();
    const texte = t('configuration.modeles.changeTexte').replace('{modele}', modele.split('/').slice(-1)[0]);
    Alert.alert(t('configuration.modeles.changeTitre'), r.avis ? `${texte}\n\n⚠ ${r.avis}` : texte);
  };

  return (
    <Ecran titre={t('configuration.modeles.titre')}>
      <Carte style={stylesConfig.carteInterieur}>
        <View>
          <Text style={[styles.gras, { color: c.texte }]}>{t('configuration.modeles.parametres')}</Text>
          <TexteDiscret style={styles.petit}>{t('configuration.modeles.parametresAide')}</TexteDiscret>
        </View>
        <LigneReglage
          titre={t('configuration.modeles.principal')}
          valeur={libellePrincipal(aux)}
          dore
          action={t('configuration.modeles.changer')}
          onPress={() => setChoixPrincipal(true)}
        />
        <LigneReglage
          titre={t('configuration.modeles.auxiliaires')}
          valeur={resumeAux(aux)}
          action={t('configuration.configurer')}
          onPress={() => router.push('/configuration/taches-auxiliaires' as Href)}
        />
        <LigneReglage
          titre={t('configuration.modeles.melange')}
          valeur={resumeMoa(moa)}
          action={t('configuration.configurer')}
          desactive={!moa}
          onPress={() => router.push('/configuration/melange' as Href)}
        />
      </Carte>

      <SectionOAuth montrer={montrer} />

      <Etiquette>{t('configuration.modeles.utilisation').replace('{n}', String(jours))}</Etiquette>
      <View style={stylesConfig.enLigne}>
        {PERIODES.map((p) => (
          <Puce key={p} choisie={p === jours} libelle={t('configuration.modeles.periode').replace('{n}', String(p))} onPress={() => setJours(p)} />
        ))}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('configuration.actualiser')}
          onPress={() => {
            setChargement(true);
            charger();
          }}
          hitSlop={8}
          style={styles.actualiser}>
          <IconeActualiser couleur={c.texteDiscret} />
        </Pressable>
      </View>
      {chargement && !usage ? <Chargement /> : null}
      {erreur ? <Erreur texte={t('configuration.modeles.erreurChargement').replace('{erreur}', erreur)} onReessayer={charger} /> : null}
      {usage ? (
        <>
          <Carte style={styles.stats}>
            {(jetons
              ? [
                  [String(usage.totaux.modeles), t('configuration.modeles.modelesUtilises')],
                  [formatJetons(usage.totaux.entree + usage.totaux.sortie), t('configuration.modeles.jetonsTotaux')],
                  [formatJetons(usage.totaux.entree), t('configuration.modeles.entree')],
                  [formatJetons(usage.totaux.sortie), t('configuration.modeles.sortie')],
                  [formatCout(usage.totaux.cout), t('configuration.modeles.coutEstime')],
                  [String(usage.totaux.sessions), t('configuration.modeles.conversations')],
                ]
              : [
                  [String(usage.totaux.modeles), t('configuration.modeles.modelesUtilises')],
                  [String(usage.totaux.sessions), t('configuration.modeles.conversations')],
                ]
            ).map(([valeur, libelle]) => (
              <View key={libelle} style={styles.stat}>
                <Text style={[styles.statValeur, { color: c.texte }]}>{valeur}</Text>
                <TexteDiscret style={styles.statLibelle}>{libelle}</TexteDiscret>
              </View>
            ))}
          </Carte>
          {!jetons ? <TexteDiscret style={styles.petit}>{t('configuration.modeles.jetonsMasques')}</TexteDiscret> : null}
          {usage.modeles.length === 0 ? (
            <Carte style={stylesConfig.carteInterieur}>
              <Text style={[stylesConfig.nom, { color: c.texte, textAlign: 'center' }]}>{t('configuration.modeles.aucuneDonnee')}</Text>
              <TexteDiscret style={{ textAlign: 'center' }}>{t('configuration.modeles.demarrer')}</TexteDiscret>
            </Carte>
          ) : (
            usage.modeles.map((u, i) => (
              <CarteUsage key={`${u.modele}:${u.fournisseur}`} u={u} rang={i + 1} aux={aux} jetons={jetons} onUtiliser={() => setUtiliserComme(u)} />
            ))
          )}
        </>
      ) : null}

      <ChoixModeleConfig
        visible={choixPrincipal}
        titre={t('configuration.modeles.choisirPrincipal')}
        onAppliquer={choisirPrincipal}
        onFermer={() => setChoixPrincipal(false)}
      />
      <UtiliserComme
        usage={utiliserComme}
        aux={aux}
        onFermer={() => setUtiliserComme(null)}
        onAffecte={() => {
          setUtiliserComme(null);
          rafraichirAux();
        }}
      />
      {avis}
    </Ecran>
  );
}

function LigneReglage({
  titre,
  valeur,
  action,
  onPress,
  dore,
  desactive,
}: {
  titre: string;
  valeur: string;
  action: string;
  onPress: () => void;
  dore?: boolean;
  desactive?: boolean;
}) {
  const c = usePalette();
  return (
    <>
      <Separateur />
      <View style={stylesConfig.ligne}>
        <View style={stylesConfig.colonne}>
          <Text style={[styles.titreLigne, { color: c.texte }]}>{titre}</Text>
          <Text numberOfLines={2} style={dore ? [stylesConfig.mono, { color: c.accentTexte }] : [styles.petit, { color: c.texteDiscret }]}>
            {valeur}
          </Text>
        </View>
        <Bouton petit libelle={action} onPress={onPress} desactive={desactive} />
      </View>
    </>
  );
}

/** Carte « Connexions fournisseurs (OAuth) » (OAuthProvidersCard du site). */
function SectionOAuth({ montrer }: { montrer: (texte: string, ton?: 'succes' | 'danger') => void }) {
  const c = usePalette();
  const gestion = useGestionSession();
  const appel = useCallback((ch: string, init?: RequestInit) => gestion.appel(ch, init), [gestion]);
  const [fournisseurs, setFournisseurs] = useState<FournisseurOAuth[] | null>(null);
  const [chargement, setChargement] = useState(true);
  const [occupe, setOccupe] = useState<string | null>(null);
  const [connexion, setConnexion] = useState<FournisseurOAuth | null>(null);

  const charger = useCallback(() => {
    chargerFournisseursOAuth(appel)
      .then(setFournisseurs)
      .catch((e) => montrer(t('configuration.oauth.erreurChargement').replace('{erreur}', texteErreur(e)), 'danger'))
      .finally(() => setChargement(false));
  }, [appel, montrer]);

  useEffect(() => {
    charger();
  }, [charger]);

  const deconnecter = (f: FournisseurOAuth) =>
    Alert.alert(
      t('configuration.oauth.deconnecterTitre').replace('{nom}', f.nom),
      t('configuration.oauth.deconnecterTexte').replace('{nom}', f.nom),
      [
        { text: t('commun.annuler'), style: 'cancel' },
        {
          text: t('configuration.oauth.deconnecter'),
          style: 'destructive',
          onPress: async () => {
            setOccupe(f.id);
            try {
              await deconnecterOAuth(appel, f.id);
              montrer(t('configuration.oauth.deconnecteMessage').replace('{nom}', f.nom));
              charger();
            } catch (e) {
              montrer(t('configuration.oauth.echecDeconnexion').replace('{nom}', f.nom).replace('{erreur}', texteErreur(e)), 'danger');
            } finally {
              setOccupe(null);
            }
          },
        },
      ],
    );

  return (
    <>
      <Etiquette
        droite={
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('configuration.actualiser')}
            onPress={() => {
              setChargement(true);
              charger();
            }}
            hitSlop={8}
            disabled={chargement}>
            <IconeActualiser couleur={c.texteDiscret} taille={16} />
          </Pressable>
        }>
        {t('configuration.oauth.titre')}
      </Etiquette>
      {fournisseurs ? <TexteDiscret style={styles.petit}>{resumeOAuth(fournisseurs)}</TexteDiscret> : null}
      {chargement && fournisseurs === null ? <Chargement /> : null}
      {fournisseurs && fournisseurs.length === 0 ? <TexteDiscret>{t('configuration.oauth.aucun')}</TexteDiscret> : null}
      {fournisseurs && fournisseurs.length > 0 ? (
        <Carte>
          {fournisseurs.map((f, i) => {
            const exp = expiration(f.expireLe);
            return (
              <View key={f.id} style={[styles.oauth, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.bordure }]}>
                <View style={stylesConfig.colonne}>
                  <Text style={[styles.gras, { color: c.texte }]}>{f.nom}</Text>
                  <Text style={[styles.petit, { color: f.connecte ? c.succes : c.texteDiscret }]}>
                    {f.connecte ? t('configuration.oauth.connecte') : t('configuration.oauth.nonConnecte')}
                  </Text>
                  <View style={[stylesConfig.enLigne, styles.marge]}>
                    <Pastille libelle={libelleMethode(f.methode)} />
                    {exp === 'expired' ? <Pastille ton="danger" libelle={t('configuration.oauth.expire')} /> : exp ? <Pastille libelle={exp} /> : null}
                  </View>
                  {f.connecte && f.apercuJeton ? (
                    <Text numberOfLines={1} style={[stylesConfig.mono, styles.marge, { color: c.texteDiscret }]}>
                      {t('configuration.oauth.jeton')} {f.apercuJeton}
                      {f.origine ? ` · ${f.origine}` : ''}
                    </Text>
                  ) : null}
                  {!f.connecte && f.commande ? (
                    <>
                      <TexteDiscret style={[styles.petit, styles.marge]}>{t('configuration.oauth.nonConnecteAide')}</TexteDiscret>
                      <Text selectable style={[stylesConfig.mono, { color: c.texteDiscret }]}>
                        {f.commande}
                      </Text>
                    </>
                  ) : null}
                  {f.erreur ? <Text style={[styles.petit, { color: c.danger }]}>{f.erreur}</Text> : null}
                </View>
                <View style={styles.actionsOAuth}>
                  {f.documentation ? (
                    <Pressable
                      accessibilityRole="link"
                      accessibilityLabel={t('configuration.oauth.documentation').replace('{nom}', f.nom)}
                      hitSlop={8}
                      onPress={() => void WebBrowser.openBrowserAsync(f.documentation).catch(() => undefined)}>
                      <IconeLien couleur={c.texteDiscret} taille={18} />
                    </Pressable>
                  ) : null}
                  {!f.connecte && f.methode !== 'external' ? (
                    <Bouton petit libelle={t('configuration.oauth.connexion')} onPress={() => setConnexion(f)} />
                  ) : null}
                  {f.connecte && f.methode !== 'external' ? (
                    <Bouton petit libelle={t('configuration.oauth.deconnecter')} enCours={occupe === f.id} onPress={() => deconnecter(f)} />
                  ) : null}
                  {f.connecte && f.methode === 'external' ? <TexteDiscret style={styles.petit}>{t('configuration.oauth.externe')}</TexteDiscret> : null}
                </View>
              </View>
            );
          })}
        </Carte>
      ) : null}
      {connexion ? (
        <ConnexionOAuth
          fournisseur={connexion}
          onFermer={() => {
            setConnexion(null);
            charger();
          }}
          onSucces={(m) => montrer(m)}
        />
      ) : null}
    </>
  );
}

function CarteUsage({ u, rang, aux, jetons, onUtiliser }: { u: UsageModele; rang: number; aux: Auxiliaires | null; jetons: boolean; onUtiliser: () => void }) {
  const c = usePalette();
  const fournisseur = fournisseurUsage(u);
  const principal = !!aux && aux.principal.fournisseur === fournisseur && aux.principal.modele === u.modele;
  const tacheAux = aux?.taches.find((a) => a.fournisseur === fournisseur && a.modele === u.modele)?.tache ?? null;
  return (
    <Carte style={[stylesConfig.carteInterieur, principal && { borderColor: c.accent }]}>
      <View style={stylesConfig.ligne}>
        <View style={stylesConfig.colonne}>
          <View style={stylesConfig.enLigne}>
            <Text style={[stylesConfig.petit, { color: c.texteDiscret }]}>#{rang}</Text>
            <Text numberOfLines={1} style={[stylesConfig.mono, { color: c.texte, flexShrink: 1 }]}>
              {nomCourtModele(u.modele)}
            </Text>
            {principal ? <Pastille ton="or" libelle={t('configuration.modeles.badgePrincipal')} /> : null}
            {tacheAux ? <Pastille ton="secondaire" libelle={`${t('configuration.modeles.badgeAux')} · ${tacheAux}`} /> : null}
          </View>
          <View style={[stylesConfig.enLigne, styles.marge]}>
            {fournisseur ? <Pastille libelle={fournisseur} /> : null}
            {u.contexte > 0 ? <TexteDiscret style={styles.petit}>{t('configuration.modeles.contexte').replace('{n}', formatJetons(u.contexte))}</TexteDiscret> : null}
          </View>
        </View>
        <View style={styles.droite}>
          <Text style={[stylesConfig.mono, { color: c.texte }]}>{jetons ? formatJetons(u.entree + u.sortie) : u.sessions > 0 ? String(u.sessions) : ''}</Text>
          <TexteDiscret style={styles.petit}>
            {jetons ? t('configuration.modeles.jetons') : u.sessions > 0 ? t('configuration.modeles.conversations') : ''}
          </TexteDiscret>
        </View>
      </View>
      {jetons ? (
        <TexteDiscret style={styles.petit}>
          {t('configuration.modeles.detailJetons')
            .replace('{entree}', formatJetons(u.entree))
            .replace('{sortie}', formatJetons(u.sortie))
            .replace('{sessions}', String(u.sessions))
            .replace('{cout}', formatCout(u.cout))}
        </TexteDiscret>
      ) : null}
      <View style={stylesConfig.enLigne}>
        {u.outils ? <Pastille ton="succes" libelle={t('configuration.modeles.capOutils')} /> : null}
        {u.vision ? <Pastille ton="secondaire" libelle={t('configuration.modeles.capVision')} /> : null}
        {u.raisonne ? <Pastille ton="or" libelle={t('configuration.modeles.capRaisonnement')} /> : null}
        {u.famille ? <Pastille libelle={u.famille} /> : null}
      </View>
      <Bouton petit libelle={t('configuration.modeles.utiliserComme')} onPress={onUtiliser} style={styles.debut} />
    </Carte>
  );
}

/** Menu « Utiliser comme » d'une carte : modèle principal, ou une tâche auxiliaire. */
function UtiliserComme({ usage, aux, onFermer, onAffecte }: { usage: UsageModele | null; aux: Auxiliaires | null; onFermer: () => void; onAffecte: () => void }) {
  const c = usePalette();
  const marges = useSafeAreaInsets();
  const gestion = useGestionSession();
  const [occupe, setOccupe] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const fournisseur = usage ? fournisseurUsage(usage) : '';

  const affecter = async (scope: 'main' | 'auxiliary', tache: string, confirme = false) => {
    if (!usage) return;
    if (!fournisseur || !usage.modele) {
      setErreur(t('configuration.modeles.manquant'));
      return;
    }
    setOccupe(true);
    setErreur(null);
    try {
      const r = await affecterModele((ch, init) => gestion.appel(ch, init), {
        confirm_expensive_model: confirme,
        scope,
        provider: fournisseur,
        model: usage.modele,
        task: tache,
      });
      if (r.confirmationRequise) {
        Alert.alert(t('configuration.modeles.couteux'), r.messageConfirmation, [
          { text: t('commun.annuler'), style: 'cancel' },
          { text: t('configuration.modeles.utiliserQuandMeme'), style: 'destructive', onPress: () => void affecter(scope, tache, true) },
        ]);
        return;
      }
      onAffecte();
    } catch (e) {
      setErreur(texteErreur(e));
    } finally {
      setOccupe(false);
    }
  };

  const principal = !!usage && !!aux && aux.principal.fournisseur === fournisseur && aux.principal.modele === usage.modele;
  const tacheActuelle = usage ? aux?.taches.find((a) => a.fournisseur === fournisseur && a.modele === usage.modele)?.tache : undefined;
  const options: { cle: string; libelle: string; scope: 'main' | 'auxiliary'; tache: string; actuel: boolean; titre?: boolean }[] = [
    { cle: 'main', libelle: t('configuration.modeles.principal'), scope: 'main', tache: '', actuel: principal },
    { cle: '__titre', libelle: t('configuration.modeles.tacheAux'), scope: 'auxiliary', tache: '', actuel: false, titre: true },
    { cle: '__toutes', libelle: t('configuration.modeles.toutesAux'), scope: 'auxiliary', tache: '', actuel: false },
    ...lignesAux(aux?.taches).map((l) => ({ cle: l.cle, libelle: l.libelle, scope: 'auxiliary' as const, tache: l.cle, actuel: tacheActuelle === l.cle })),
  ];

  return (
    <Modal visible={!!usage} transparent animationType="slide" onRequestClose={onFermer}>
      <Pressable style={styles.voile} onPress={onFermer}>
        <Pressable style={[styles.feuille, { backgroundColor: c.surface, borderColor: c.bordure, paddingBottom: marges.bottom + 12 }]}>
          <Text style={[styles.gras, { color: c.texte }]}>
            {t('configuration.modeles.utiliserComme')} · {usage ? nomCourtModele(usage.modele) : ''}
          </Text>
          {erreur ? <Text style={[styles.petit, { color: c.danger }]}>{erreur}</Text> : null}
          <ScrollView style={styles.liste}>
            {options.map((o) =>
              o.titre ? (
                <Text key={o.cle} style={[styles.sousTitre, { color: c.texteDiscret, borderTopColor: c.bordure }]}>
                  {o.libelle}
                </Text>
              ) : (
                <Pressable
                  key={o.cle}
                  accessibilityRole="button"
                  disabled={occupe}
                  onPress={() => void affecter(o.scope, o.tache)}
                  style={({ pressed }) => [styles.option, { opacity: occupe ? 0.5 : pressed ? 0.7 : 1 }]}>
                  <Text style={[stylesConfig.texte, { color: c.texte, flex: 1 }]}>{o.libelle}</Text>
                  {o.actuel ? <Text style={[styles.petit, { color: c.accentTexte }]}>{t('configuration.actuel')}</Text> : null}
                </Pressable>
              ),
            )}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  gras: { fontFamily: famille.texteGras, fontSize: 15 },
  petit: { fontFamily: famille.texte, fontSize: 12, lineHeight: 17 },
  titreLigne: { fontFamily: famille.texteFort, fontSize: 13 },
  actualiser: { marginLeft: 'auto', padding: 4 },
  stats: { padding: 14, flexDirection: 'row', flexWrap: 'wrap', rowGap: 12 },
  stat: { width: '33.3%', alignItems: 'center' },
  statValeur: { fontFamily: famille.titre, fontSize: 19 },
  statLibelle: { fontSize: 11.5, textAlign: 'center' },
  oauth: { minHeight: 58, paddingHorizontal: 14, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', gap: 10 },
  actionsOAuth: { alignItems: 'flex-end', gap: 8 },
  marge: { marginTop: 4 },
  droite: { alignItems: 'flex-end' },
  debut: { alignSelf: 'flex-start' },
  voile: { flex: 1, backgroundColor: 'rgba(0,0,0,.5)', justifyContent: 'flex-end' },
  feuille: { borderTopLeftRadius: 24, borderTopRightRadius: 24, borderWidth: 1, padding: 18, gap: 10, maxHeight: '80%' },
  liste: { flexGrow: 0 },
  option: { minHeight: 46, flexDirection: 'row', alignItems: 'center', gap: 10 },
  sousTitre: { fontFamily: famille.texteFort, fontSize: 12, paddingTop: 10, paddingBottom: 4, borderTopWidth: StyleSheet.hairlineWidth },
});
