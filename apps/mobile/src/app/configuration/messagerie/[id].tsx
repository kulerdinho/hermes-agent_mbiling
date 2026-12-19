import * as WebBrowser from 'expo-web-browser';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { useGestionSession } from '@/auth/SessionContexte';
import { IconeLien } from '@/composants/configuration/Icones';
import { PanneauTelegram } from '@/composants/configuration/PanneauTelegram';
import { PanneauWhatsApp } from '@/composants/configuration/PanneauWhatsApp';
import { BandeauRedemarrage, useRedemarrageRequis, useRedemarrer } from '@/composants/configuration/Redemarrage';
import { Bouton, Carte, Champ, Chargement, Ecran, Erreur, Pastille, TexteDiscret, stylesConfig, useAvis } from '@/composants/configuration/ui';
import { texteErreur } from '@/configuration/api';
import {
  brouillonInitial,
  chargerMessageries,
  construireMiseAJour,
  descriptionMessagerie,
  joindreListe,
  mettreAJourMessagerie,
  pastilleEtat,
  separerListe,
  texteChamp,
  type ChampMessagerie,
  type Messagerie,
} from '@/configuration/messageries';
import { signalerRedemarrage } from '@/configuration/resume';
import { t } from '@/i18n';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

/**
 * Fiche d'une messagerie : Telegram (QR code ou bot existant), WhatsApp (appairage) et le
 * formulaire construit à partir des champs envoyés par la cellule (« Configurer » du site).
 */
export default function EcranMessagerie() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const gestion = useGestionSession();
  const appel = useCallback((ch: string, init?: RequestInit) => gestion.appel(ch, init), [gestion]);
  const { avis, montrer } = useAvis();
  const [messagerie, setMessagerie] = useState<Messagerie | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [formulaire, setFormulaire] = useState(false);
  const redemarrageRequis = useRedemarrageRequis();

  const charger = useCallback(async () => {
    try {
      const l = await chargerMessageries(appel);
      const m = l.messageries.find((x) => x.id === id) ?? null;
      setMessagerie(m);
      setErreur(m ? null : t('configuration.messagerie.introuvable'));
    } catch (e) {
      setErreur(t('configuration.messageries.erreurChargement').replace('{erreur}', texteErreur(e)));
    }
  }, [appel, id]);
  const { enCours: redemarrage, redemarrer } = useRedemarrer(montrer, () => void charger());

  useFocusEffect(
    useCallback(() => {
      void charger();
    }, [charger]),
  );

  // Hors Telegram (qui commence par le choix QR / bot existant), le formulaire s'ouvre directement.
  const avecPanneau = messagerie?.id === 'telegram' || messagerie?.id === 'whatsapp';
  const afficherFormulaire = !!messagerie && (formulaire || !avecPanneau);
  const titre = !messagerie
    ? t('configuration.messageries.titre')
    : messagerie.id === 'telegram' && afficherFormulaire
      ? t('configuration.telegram.titreManuel')
      : t('configuration.messagerie.configurer').replace('{nom}', messagerie.nom);

  return (
    <Ecran titre={titre}>
      {redemarrageRequis ? <BandeauRedemarrage enCours={redemarrage} onRedemarrer={() => void redemarrer()} /> : null}
      {erreur ? <Erreur texte={erreur} onReessayer={() => void charger()} /> : null}
      {!messagerie && !erreur ? <Chargement /> : null}
      {messagerie ? (
        <>
          <View style={stylesConfig.enLigne}>
            <Pastille ton={pastilleEtat(messagerie).ton} libelle={pastilleEtat(messagerie).libelle} />
          </View>
          {afficherFormulaire ? (
            <Formulaire
              messagerie={messagerie}
              montrer={montrer}
              onAnnuler={() => (avecPanneau ? setFormulaire(false) : router.back())}
              onEnregistre={(immediat) => {
                if (!immediat) signalerRedemarrage(true);
                void charger();
                if (immediat) setTimeout(() => void charger(), 4000);
                if (avecPanneau) setFormulaire(false);
                else router.back();
              }}
            />
          ) : messagerie.id === 'telegram' ? (
            <PanneauTelegram messagerie={messagerie} onManuel={() => setFormulaire(true)} onChange={() => void charger()} montrer={montrer} />
          ) : (
            <>
              <PanneauWhatsApp messagerie={messagerie} onChange={() => void charger()} montrer={montrer} />
              <Bouton petit libelle={t('configuration.configurer')} onPress={() => setFormulaire(true)} style={styles.debut} />
            </>
          )}
        </>
      ) : null}
      {avis}
    </Ecran>
  );
}

function Formulaire({
  messagerie,
  montrer,
  onAnnuler,
  onEnregistre,
}: {
  messagerie: Messagerie;
  montrer: (texte: string, ton?: 'succes' | 'danger') => void;
  onAnnuler: () => void;
  onEnregistre: (immediat: boolean) => void;
}) {
  const c = usePalette();
  const gestion = useGestionSession();
  const [brouillon, setBrouillon] = useState<Record<string, string>>(() => brouillonInitial(messagerie));
  const [erreurs, setErreurs] = useState<Record<string, string>>({});
  const [enregistrement, setEnregistrement] = useState(false);
  const telegram = messagerie.id === 'telegram';

  const changer = (cle: string, valeur: string) => {
    setBrouillon((p) => ({ ...p, [cle]: valeur }));
    setErreurs((p) => {
      if (!p[cle]) return p;
      const n = { ...p };
      delete n[cle];
      return n;
    });
  };

  const enregistrer = async () => {
    const r = construireMiseAJour(messagerie, brouillon);
    if ('erreur' in r) {
      if (r.erreursChamps) setErreurs(r.erreursChamps);
      montrer(r.erreur, 'danger');
      return;
    }
    setEnregistrement(true);
    try {
      const res = await mettreAJourMessagerie((ch, init) => gestion.appel(ch, init), messagerie.id, r.corps);
      montrer(
        res.immediat
          ? t('configuration.messagerie.enregistreConnexion').replace('{nom}', messagerie.nom)
          : t('configuration.messagerie.enregistre').replace('{nom}', messagerie.nom),
      );
      onEnregistre(res.immediat);
    } catch (e) {
      montrer(t('configuration.messagerie.echecEnregistrement').replace('{erreur}', texteErreur(e)), 'danger');
    } finally {
      setEnregistrement(false);
    }
  };

  const ouvrir = (url: string) => {
    if (url.startsWith('https://t.me/')) void Linking.openURL(url).catch(() => undefined);
    else void WebBrowser.openBrowserAsync(url).catch(() => undefined);
  };

  return (
    <>
      {messagerie.documentation ? (
        <Bouton
          petit
          variante="texte"
          icone={<IconeLien couleur={c.accentTexte} taille={14} />}
          libelle={telegram ? t('configuration.telegram.guideBotFather') : t('configuration.messagerie.guide')}
          onPress={() => ouvrir(messagerie.documentation)}
          style={styles.debut}
        />
      ) : null}
      {telegram ? (
        <Carte style={stylesConfig.carteInterieur}>
          <TexteDiscret>{t('configuration.telegram.manuelIntro')}</TexteDiscret>
          <TexteDiscret>1. {t('configuration.telegram.manuel1')}</TexteDiscret>
          <TexteDiscret>2. {t('configuration.telegram.manuel2')}</TexteDiscret>
          <TexteDiscret>3. {t('configuration.telegram.manuel3')}</TexteDiscret>
          <View style={stylesConfig.enLigne}>
            <Bouton petit variante="texte" libelle={t('configuration.telegram.ouvrirBotFather')} onPress={() => ouvrir('https://t.me/BotFather')} />
            <Bouton petit variante="texte" libelle={t('configuration.telegram.trouverId')} onPress={() => ouvrir('https://t.me/userinfobot')} />
          </View>
          <TexteDiscret style={styles.petit}>{t('configuration.telegram.manuelNote')}</TexteDiscret>
        </Carte>
      ) : null}
      {messagerie.guide ? (
        <Carte style={stylesConfig.carteInterieur}>
          {messagerie.guide.titre ? <Text style={[stylesConfig.nom, { color: c.texte }]}>{messagerie.guide.titre}</Text> : null}
          {messagerie.guide.intro ? <TexteDiscret>{messagerie.guide.intro}</TexteDiscret> : null}
          {messagerie.guide.etapes.map((e, i) => (
            <View key={i} style={styles.etape}>
              <TexteDiscret>
                {i + 1}. {e.texte}
              </TexteDiscret>
              {e.lien ? <Bouton petit variante="texte" libelle={e.libelleLien || e.lien} onPress={() => ouvrir(e.lien)} style={styles.debut} /> : null}
            </View>
          ))}
          {messagerie.guide.note ? <TexteDiscret style={styles.petit}>{messagerie.guide.note}</TexteDiscret> : null}
        </Carte>
      ) : null}
      <TexteDiscret style={styles.petit}>{descriptionMessagerie(messagerie.id, messagerie.description)}</TexteDiscret>
      {messagerie.champs.map((champ) => (
        <ChampMessagerieSaisie key={champ.cle} champ={champ} valeur={brouillon[champ.cle] ?? ''} erreur={erreurs[champ.cle]} onChange={(v) => changer(champ.cle, v)} />
      ))}
      <View style={styles.boutons}>
        <Bouton libelle={t('commun.annuler')} onPress={onAnnuler} desactive={enregistrement} style={styles.annuler} />
        <Bouton
          variante="or"
          libelle={enregistrement ? t('configuration.enregistrement') : t('configuration.messagerie.enregistrerActiver')}
          enCours={enregistrement}
          onPress={() => void enregistrer()}
          style={styles.flex}
        />
      </View>
    </>
  );
}

function ChampMessagerieSaisie({ champ, valeur, erreur, onChange }: { champ: ChampMessagerie; valeur: string; erreur?: string; onChange: (v: string) => void }) {
  const c = usePalette();
  const { libelle, description } = texteChamp(champ);
  const nom = libelle || champ.cle;
  const [aide, setAide] = useState(false);
  return (
    <View style={styles.champ}>
      <View style={stylesConfig.ligne}>
        <Text style={[styles.libelle, { color: c.texte }]}>
          {nom}
          {champ.requis ? <Text style={{ color: c.accentTexte }}> *</Text> : null}
        </Text>
        {champ.aide ? (
          <Pressable accessibilityRole="button" accessibilityLabel={champ.aide} hitSlop={8} onPress={() => setAide((x) => !x)}>
            <Text style={{ color: c.texteDiscret }}>ⓘ</Text>
          </Pressable>
        ) : null}
      </View>
      {aide && champ.aide ? <TexteDiscret style={styles.petit}>{champ.aide}</TexteDiscret> : null}
      {description ? <TexteDiscret style={styles.petit}>{description}</TexteDiscret> : null}
      {champ.liste ? (
        <ListeAutorisee libelle={nom} valeur={valeur} invalide={!!erreur} onChange={onChange} />
      ) : (
        <Champ
          value={valeur}
          onChangeText={onChange}
          secureTextEntry={champ.secret}
          placeholder={champ.defini ? champ.valeurMasquee || t('configuration.messagerie.defini') : champ.cle}
          erreur={erreur ? ' ' : null}
        />
      )}
      {erreur ? <Text style={[styles.petit, { color: c.danger }]}>{erreur}</Text> : null}
    </View>
  );
}

/** Liste d'autorisation : une entrée par puce (AllowlistInput du site), rangée séparée par des virgules. */
function ListeAutorisee({ libelle, valeur, invalide, onChange }: { libelle: string; valeur: string; invalide: boolean; onChange: (v: string) => void }) {
  const c = usePalette();
  const [saisie, setSaisie] = useState('');
  const elements = separerListe(valeur);
  const ajouter = () => {
    const nouveaux = separerListe(saisie);
    if (!nouveaux.length) return;
    onChange(joindreListe([...elements, ...nouveaux]));
    setSaisie('');
  };
  return (
    <View style={styles.liste}>
      {elements.length ? (
        <View style={stylesConfig.enLigne}>
          {elements.map((e) => (
            <Pressable
              key={e}
              accessibilityRole="button"
              accessibilityLabel={t('configuration.messagerie.retirer').replace('{valeur}', e)}
              onPress={() => onChange(joindreListe(elements.filter((x) => x !== e)))}
              style={[styles.puce, { borderColor: invalide ? c.danger : c.bordure, backgroundColor: c.barre }]}>
              <Text style={[stylesConfig.mono, { color: c.texte }]}>{e} ✕</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      <View style={[stylesConfig.ligne, styles.ajout]}>
        <View style={styles.flex}>
          <Champ
            accessibilityLabel={libelle}
            value={saisie}
            onChangeText={setSaisie}
            onSubmitEditing={ajouter}
            onBlur={ajouter}
            placeholder={t('configuration.messagerie.ajouterEntree')}
            erreur={invalide ? ' ' : null}
          />
        </View>
        <Bouton petit libelle={t('configuration.ajouter')} onPress={ajouter} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  annuler: { width: 110 },
  petit: { fontFamily: famille.texte, fontSize: 12, lineHeight: 17 },
  libelle: { fontFamily: famille.texteFort, fontSize: 13 },
  debut: { alignSelf: 'flex-start' },
  champ: { gap: 6 },
  etape: { gap: 2 },
  boutons: { flexDirection: 'row', gap: 8, marginTop: 4 },
  liste: { gap: 8 },
  ajout: { alignItems: 'center' },
  puce: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
});
