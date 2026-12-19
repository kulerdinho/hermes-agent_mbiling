import { useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Animated,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type ScrollViewInstance,
  type TextInputInstance,
  type TextInputProps,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';

import { useGestionSession } from '@/auth/SessionContexte';
import { adresseServeur } from '@/config/serveur';
import { t, type CleTexte } from '@/i18n';
import { ChoixPays } from '@/inscription/ChoixPays';
import { AvatarMbiling, BoutonLigne, BoutonOr, Embleme, Lueur, TexteOr } from '@/inscription/Decor';
import {
  ATTENTE_DISPONIBILITE_MS,
  ATTENTE_RENVOI_S,
  CHEMIN_CODE,
  CHEMIN_INSCRIPTION,
  chargerConfiguration,
  choisirPays,
  controlerEtape,
  corpsInscription,
  estDemande,
  estFacultatif,
  etapesVisibles,
  etatConfirmation,
  etatMotDePasse,
  exempleTelephone,
  indicatifChoisi,
  indicatifDefaut,
  issueErreur,
  lireDisponibilite,
  paysDefaut,
  pointsMotDePasse,
  poster,
  prenom,
  question,
  remplir,
  reponseDe,
  saisieInitiale,
  verifierDisponibilite,
  type Configuration,
  type Etape,
  type EtatChamp,
  type Etats,
  type Mode,
  type NomChamp,
  type Saisie,
} from '@/inscription/inscription';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

const requete = (url: string, init?: RequestInit) => fetch(url, init);

const MODES: Record<Mode, CleTexte> = {
  email: 'inscription.mode.email',
  telephone: 'inscription.mode.telephone',
  identifiant: 'inscription.mode.identifiant',
};

/**
 * « Créer un compte » : l'assistant d'inscription du site public (une question par étape),
 * réglé par Management → Inscription. Si les inscriptions sont fermées, on va à la connexion,
 * comme le site. Une fois le compte créé, la page de connexion Mbiling s'ouvre.
 */
export default function EcranInscription() {
  const c = usePalette();
  const routeur = useRouter();
  const [config, setConfig] = useState<Configuration | null>(null);

  useEffect(() => {
    let actif = true;
    chargerConfiguration(requete, adresseServeur()).then((conf) => {
      if (!actif) return;
      if (!conf?.ouverte) {
        if (routeur.canGoBack()) routeur.back();
        else routeur.replace('/connexion');
        return;
      }
      setConfig(conf);
    });
    return () => {
      actif = false;
    };
  }, [routeur]);

  if (!config) {
    return (
      <View style={[styles.centre, { backgroundColor: c.fond }]}>
        <Lueur />
        <ActivityIndicator color={c.accent} accessibilityLabel={t('inscription.chargement')} />
      </View>
    );
  }
  return <Assistant config={config} />;
}

const VIDE: EtatChamp = { classe: '', texte: '' };

function Assistant({ config }: { config: Configuration }) {
  const c = usePalette();
  const marges = useSafeAreaInsets();
  const routeur = useRouter();
  const gestion = useGestionSession();
  const serveur = adresseServeur();
  const minimum = config.mot_de_passe_min;
  const modes = config.modes;

  const [mode, setModeEtat] = useState<Mode | undefined>(modes[0]);
  const [saisie, setSaisieEtat] = useState<Saisie>(() => saisieInitiale(config));
  const [etats, setEtats] = useState<Etats>(() => ({ mot_de_passe: etatMotDePasse('', minimum) }));
  const [courante, setCouranteEtat] = useState<Etape>('nom');
  const [bulle, setBulle] = useState<{ texte: string; aide: string; ecrit: boolean }>(() => {
    const [texte, aide] = question('nom', '', minimum);
    return { texte, aide, ecrit: false };
  });
  const [codeDemande, setCodeDemande] = useState(false);
  const [envoiCode, setEnvoiCode] = useState(false);
  const [reste, setReste] = useState(0);
  const [erreur, setErreur] = useState('');
  const [occupe, setOccupeEtat] = useState(false);
  const [creation, setCreation] = useState(false);
  const [reussite, setReussite] = useState<{ prenom: string; verification: boolean } | null>(null);

  // Valeurs courantes pour les fonctions asynchrones (minuteries, réponses du serveur).
  const modeRef = useRef(mode);
  const saisieRef = useRef(saisie);
  const couranteRef = useRef(courante);
  const occupeRef = useRef(false);
  const pris = useRef<Partial<Record<Mode, string>>>({});
  const attente = useRef<ReturnType<typeof setTimeout> | null>(null);
  const demande = useRef(0);
  const saisieQuestion = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [mouvementReduit, setMouvementReduit] = useState(false);
  const champs = useRef<Partial<Record<NomChamp, TextInputInstance | null>>>({});
  const defilement = useRef<ScrollViewInstance>(null);

  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setMouvementReduit).catch(() => undefined);
    return () => {
      if (attente.current) clearTimeout(attente.current);
      if (saisieQuestion.current) clearTimeout(saisieQuestion.current);
    };
  }, []);

  // Compte à rebours avant de pouvoir redemander un code SMS.
  useEffect(() => {
    if (reste <= 0) return;
    const minuterie = setTimeout(() => setReste((r) => r - 1), 1000);
    return () => clearTimeout(minuterie);
  }, [reste]);

  const setSaisie = (suivante: Saisie) => {
    saisieRef.current = suivante;
    setSaisieEtat(suivante);
  };
  const setOccupe = (v: boolean) => {
    occupeRef.current = v;
    setOccupeEtat(v);
  };
  // Le code pays et le numéro de contact partagent un seul message (une seule étiquette sur le site).
  const etat = (nom: NomChamp, e: EtatChamp) =>
    setEtats((avant) =>
      nom === 'indicatif' || nom === 'telephone_contact'
        ? { ...avant, indicatif: VIDE, telephone_contact: VIDE, [nom]: e }
        : { ...avant, [nom]: e },
    );
  const focus = (nom: NomChamp) => setTimeout(() => champs.current[nom]?.focus(), 60);

  // --- Étapes -----------------------------------------------------------------------------------
  const poserQuestion = (nom: Etape) => {
    const [texte, aide] = question(nom, saisieRef.current.nom, minimum);
    if (saisieQuestion.current) clearTimeout(saisieQuestion.current);
    if (mouvementReduit) {
      setBulle({ texte, aide, ecrit: false });
      return;
    }
    setBulle({ texte: '', aide: '', ecrit: true });
    saisieQuestion.current = setTimeout(() => setBulle({ texte, aide, ecrit: false }), 520);
  };

  const premierChamp = (nom: Etape): NomChamp | null => {
    if (nom === 'nom') return 'nom';
    if (nom === 'lieu') return !estDemande(config, 'pays') && estDemande(config, 'ville') ? 'ville' : null;
    if (nom === 'identite') return modeRef.current ?? null;
    if (nom === 'telephone') return 'indicatif';
    return 'mot_de_passe';
  };

  const afficherEtape = (nom: Etape, avecFocus = true) => {
    const liste = etapesVisibles(config, modeRef.current);
    const avant = liste.indexOf(couranteRef.current);
    const rang = liste.indexOf(nom);
    couranteRef.current = nom;
    setCouranteEtat(nom);
    if (avant !== rang) poserQuestion(nom);
    setErreur('');
    defilement.current?.scrollTo({ y: 0, animated: true });
    if (avecFocus) {
      const premier = premierChamp(nom);
      if (premier) focus(premier);
    }
  };

  const choisirMode = (m: Mode) => {
    modeRef.current = m;
    setModeEtat(m);
    setErreur('');
    afficherEtape(couranteRef.current, false); // le nombre d'étapes change (téléphone vérifié par SMS)
    focus(m);
  };

  // --- Saisie -----------------------------------------------------------------------------------
  const montrerDisponibilite = (nom: Mode, r: Parameters<typeof lireDisponibilite>[1]) => {
    const lu = lireDisponibilite(nom, r);
    if (lu.pris !== undefined) pris.current = { ...pris.current, [nom]: lu.pris };
    etat(nom, lu.etat);
    return lu.valide;
  };

  // « Déjà pris ? » pendant la saisie : réponse claire tout de suite.
  const verifier = (nom: Mode, valeur: string) => {
    const v = valeur.trim();
    if (attente.current) clearTimeout(attente.current);
    const { [nom]: _ancien, ...autres } = pris.current;
    pris.current = autres;
    if (!v) {
      etat(nom, VIDE);
      return;
    }
    etat(nom, { classe: '', texte: t('inscription.dispo.verification') });
    attente.current = setTimeout(async () => {
      const numero = ++demande.current;
      const r = await verifierDisponibilite(requete, serveur, nom, v);
      if (numero === demande.current) montrerDisponibilite(nom, r);
    }, ATTENTE_DISPONIBILITE_MS);
  };

  const modifier = (nom: NomChamp, valeur: string) => {
    const s = { ...saisieRef.current, [nom]: valeur };
    setSaisie(s);
    if (nom === 'ville' || nom === 'telephone_contact' || nom === 'indicatif') etat(nom, VIDE);
    if (nom === 'email' || nom === 'identifiant' || nom === 'telephone') verifier(nom, valeur);
    if (nom === 'mot_de_passe' || nom === 'confirmation') {
      const conf = etatConfirmation(s.mot_de_passe, s.confirmation);
      setEtats((avant) => ({
        ...avant,
        mot_de_passe: etatMotDePasse(s.mot_de_passe, minimum),
        ...(conf ? { confirmation: conf } : {}),
      }));
    }
  };

  const changerPays = (code: string) => {
    setSaisie(choisirPays(config, saisieRef.current, code));
    etat('pays', VIDE);
  };

  const envoyerCode = async () => {
    setEnvoiCode(true);
    const s = saisieRef.current;
    const { statut, corps } = await poster(requete, serveur, CHEMIN_CODE, { telephone: s.telephone, indicatif: indicatifChoisi(config, s) });
    if (statut === 200) {
      etat('telephone', {
        classe: 'ok',
        texte: remplir(t('inscription.code.envoye'), { telephone: String(corps.telephone ?? ''), minutes: String(corps.expire_minutes ?? '') }),
      });
      setCodeDemande(true);
      focus('code');
      setReste(ATTENTE_RENVOI_S);
    } else {
      etat('telephone', { classe: 'erreur', texte: corps.erreur || t('inscription.code.echec') });
    }
    setEnvoiCode(false);
  };

  // --- Envoi ------------------------------------------------------------------------------------
  const soumettre = async () => {
    const m = modeRef.current;
    if (occupeRef.current || !m) return;
    setErreur('');
    setOccupe(true);
    const nom = couranteRef.current;
    const s = saisieRef.current;
    if (nom === 'identite' && m !== 'telephone' && s[m].trim() && !pris.current[m]) {
      if (attente.current) clearTimeout(attente.current);
      etat(m, { classe: '', texte: t('inscription.dispo.verification') });
    }
    const controle = await controlerEtape(nom, {
      config,
      mode: m,
      saisie: s,
      pris: pris.current,
      codeDemande,
      disponibilite: (champ, valeur) => verifierDisponibilite(requete, serveur, champ, valeur),
    });
    if (controle.pris) pris.current = controle.pris;
    for (const [champ, e] of Object.entries(controle.etats)) etat(champ as NomChamp, e as EtatChamp);
    if (controle.focus) focus(controle.focus);
    const liste = etapesVisibles(config, m);
    if (!controle.valide || nom !== liste[liste.length - 1]) {
      setOccupe(false);
      if (controle.valide) afficherEtape(liste[liste.indexOf(nom) + 1]);
      return;
    }
    setCreation(true);
    const r = await poster(requete, serveur, CHEMIN_INSCRIPTION, corpsInscription(config, m, saisieRef.current));
    setOccupe(false);
    setCreation(false);
    if (r.statut === 201) {
      setReussite({ prenom: prenom(saisieRef.current.nom), verification: !!r.corps.verification_email });
      return;
    }
    // Erreur du serveur : retour à l'étape du champ en cause.
    const issue = issueErreur(r.corps, config, m);
    if ('etape' in issue) {
      afficherEtape(issue.etape, false);
      etat(issue.champ, { classe: 'erreur', texte: issue.message });
      focus(issue.champ);
      return;
    }
    setErreur(issue.message);
  };

  // --- Connexion --------------------------------------------------------------------------------
  const versConnexion = useCallback(() => {
    if (routeur.canGoBack()) routeur.back();
    else routeur.replace('/connexion');
  }, [routeur]);
  const connexionLancee = useRef(false);
  /** La page de connexion Mbiling (comme le site, qui y envoie aussi pour Google). */
  const ouvrirConnexion = useCallback(() => {
    if (connexionLancee.current) return;
    connexionLancee.current = true;
    versConnexion();
    gestion.seConnecter();
  }, [gestion, versConnexion]);

  if (reussite) return <Reussite {...reussite} onConnexion={ouvrirConnexion} reduit={mouvementReduit} />;

  const liste = etapesVisibles(config, mode);
  const rang = liste.indexOf(courante);
  const derniere = rang === liste.length - 1;
  const reponses = liste
    .slice(0, Math.max(0, rang))
    .map((e) => [e, reponseDe(e, config, mode, saisie)] as const)
    .filter(([, v]) => v);
  const facultatif = (k: 'pays' | 'ville' | 'telephone') => (estFacultatif(config, k) ? t('inscription.facultatif') : undefined);
  const points = pointsMotDePasse(saisie.mot_de_passe, minimum);
  const pret = !!paysDefaut(config);

  const champ = (nom: NomChamp, props: TextInputProps & { flex?: boolean; largeur?: number }) => {
    const e = etats[nom];
    const { flex, largeur, ...autres } = props;
    return (
      <TextInput
        ref={(r) => {
          champs.current[nom] = r;
        }}
        value={saisie[nom]}
        onChangeText={(v) => modifier(nom, v)}
        placeholderTextColor={c.texteDiscret}
        style={[
          styles.champ,
          { backgroundColor: c.barre, borderColor: e?.classe === 'erreur' ? c.danger : e?.classe === 'ok' ? c.succes : c.bordure, color: c.texte },
          flex ? { flex: 1 } : null,
          largeur ? { width: largeur, flex: 0 } : null,
        ]}
        returnKeyType="next"
        onSubmitEditing={() => soumettre()}
        {...autres}
      />
    );
  };

  const sansModes = modes.length === 0;

  return (
    <KeyboardAvoidingView style={[styles.racine, { backgroundColor: c.fond }]} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Lueur />
      <ScrollView
        ref={defilement}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.contenu, { paddingTop: marges.top + 34, paddingBottom: marges.bottom + 18 }]}
      >
        <View style={styles.tete}>
          <Embleme />
          <TexteOr texte={t('inscription.titre')} role="header" style={[styles.titre, { color: c.texte }]} />
          {sansModes ? null : <Text style={[styles.discret, { color: c.texteDiscret }]}>{t('inscription.sousTitre')}</Text>}
        </View>

        {sansModes ? null : (
          <>
            <View style={styles.progression} accessible accessibilityLabel={`${rang + 1} / ${liste.length}`}>
              <View style={styles.segments}>
                {liste.map((e, i) => (
                  <View
                    key={e}
                    style={[styles.segment, { backgroundColor: i < rang ? c.accent : i === rang ? c.accentTexte : c.bordure }]}
                  />
                ))}
              </View>
              <Text style={[styles.numero, { color: c.texteDiscret }]}>{`${rang + 1} / ${liste.length}`}</Text>
            </View>

            {reponses.length ? (
              <View style={styles.reponses}>
                {reponses.map(([e, v]) => (
                  <Pressable
                    key={e}
                    accessibilityRole="button"
                    accessibilityHint={t('inscription.modifier')}
                    onPress={() => afficherEtape(e)}
                    style={[styles.pastille, { backgroundColor: c.accentDoux }]}
                  >
                    <Text style={[styles.pastilleTexte, { color: c.accentTexte }]} numberOfLines={1}>
                      {v}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ) : null}

            <View style={styles.bulleLigne} accessibilityLiveRegion="polite">
              <AvatarMbiling />
              <View style={[styles.bulle, { backgroundColor: c.surface, borderColor: c.bordure }]}>
                {bulle.ecrit ? (
                  <Text style={[styles.question, { color: c.texteDiscret }]}>•••</Text>
                ) : (
                  <>
                    <Text style={[styles.question, { color: c.texte }]}>{bulle.texte}</Text>
                    <Text style={[styles.aide, { color: c.texteDiscret }]}>{bulle.aide}</Text>
                  </>
                )}
              </View>
            </View>

            {courante === 'nom' ? (
              <View style={styles.section}>
                <Champ libelle={t('inscription.champ.nom')} note={t('inscription.facultatif')} etat={etats.nom}>
                  {champ('nom', { autoComplete: 'name', textContentType: 'name', maxLength: 80, placeholder: t('inscription.exemple.nom') })}
                </Champ>
              </View>
            ) : null}

            {courante === 'lieu' ? (
              <View style={styles.section}>
                {estDemande(config, 'pays') ? (
                  <Champ libelle={t('inscription.champ.pays')} note={facultatif('pays')} etat={etats.pays}>
                    <ChoixPays
                      pays={config.pays}
                      valeur={saisie.pays}
                      libelleVide={pret ? '' : t('inscription.pays.choisir')}
                      erreur={etats.pays?.classe === 'erreur'}
                      onChoisir={changerPays}
                    />
                  </Champ>
                ) : null}
                {estDemande(config, 'ville') ? (
                  <Champ libelle={t('inscription.champ.ville')} note={facultatif('ville')} etat={etats.ville}>
                    {champ('ville', { autoComplete: 'postal-address-locality', textContentType: 'addressCity', maxLength: 80, placeholder: t('inscription.exemple.ville') })}
                  </Champ>
                ) : null}
              </View>
            ) : null}

            {courante === 'identite' ? (
              <View style={styles.section}>
                {modes.length > 1 ? (
                  <View accessibilityRole="tablist" style={[styles.onglets, { borderColor: c.bordure, backgroundColor: c.barre }]}>
                    {modes.map((m) => {
                      const actif = m === mode;
                      return (
                        <Pressable
                          key={m}
                          accessibilityRole="tab"
                          accessibilityState={{ selected: actif }}
                          onPress={() => choisirMode(m)}
                          style={[styles.onglet, { backgroundColor: actif ? c.accent : 'transparent' }]}
                        >
                          <Text style={[styles.ongletTexte, { color: actif ? c.surAccent : c.texteDiscret }]} numberOfLines={1}>
                            {t(MODES[m])}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                ) : null}

                {mode === 'email' ? (
                  <Champ libelle={t('inscription.champ.email')} etat={etats.email}>
                    {champ('email', {
                      keyboardType: 'email-address',
                      autoComplete: 'email',
                      textContentType: 'emailAddress',
                      autoCapitalize: 'none',
                      autoCorrect: false,
                      placeholder: t('inscription.exemple.email'),
                    })}
                  </Champ>
                ) : null}

                {mode === 'telephone' ? (
                  <>
                    <Champ libelle={t('inscription.champ.telephone')} etat={etats.telephone}>
                      <View style={styles.ligne}>
                        {champ('telephone', {
                          flex: true,
                          keyboardType: 'phone-pad',
                          autoComplete: 'tel',
                          textContentType: 'telephoneNumber',
                          placeholder: exempleTelephone(config, saisie),
                        })}
                        <BoutonLigne
                          libelle={
                            reste > 0
                              ? remplir(t('inscription.code.renvoyerDans'), { n: reste })
                              : codeDemande
                                ? t('inscription.code.renvoyer')
                                : t('inscription.code.recevoir')
                          }
                          desactive={envoiCode || reste > 0}
                          onPress={envoyerCode}
                          style={styles.boutonCode}
                          texteStyle={styles.boutonCodeTexte}
                        />
                      </View>
                    </Champ>
                    {codeDemande ? (
                      <Champ libelle={t('inscription.champ.code')} etat={etats.code}>
                        {champ('code', {
                          keyboardType: 'number-pad',
                          autoComplete: 'sms-otp',
                          textContentType: 'oneTimeCode',
                          maxLength: 6,
                          placeholder: t('inscription.exemple.code'),
                        })}
                      </Champ>
                    ) : null}
                  </>
                ) : null}

                {mode === 'identifiant' ? (
                  <>
                    <Champ libelle={t('inscription.champ.identifiant')} etat={etats.identifiant}>
                      {champ('identifiant', {
                        autoComplete: 'username-new',
                        textContentType: 'username',
                        autoCapitalize: 'none',
                        autoCorrect: false,
                        spellCheck: false,
                        placeholder: t('inscription.exemple.identifiant'),
                      })}
                    </Champ>
                    <Text style={[styles.avertissement, { color: c.alerte, backgroundColor: c.accentDoux }]}>{t('inscription.avertissement')}</Text>
                  </>
                ) : null}
              </View>
            ) : null}

            {courante === 'telephone' ? (
              <View style={styles.section}>
                <Champ
                  libelle={t('inscription.champ.telephoneContact')}
                  note={facultatif('telephone')}
                  etat={etats.telephone_contact?.texte ? etats.telephone_contact : etats.indicatif}
                >
                  <View style={styles.ligne}>
                    {champ('indicatif', {
                      largeur: 82,
                      keyboardType: 'phone-pad',
                      maxLength: 5,
                      accessibilityLabel: t('inscription.champ.indicatif'),
                      placeholder: `+${indicatifDefaut(config) || '225'}`,
                    })}
                    {champ('telephone_contact', {
                      flex: true,
                      keyboardType: 'phone-pad',
                      autoComplete: 'tel-national',
                      textContentType: 'telephoneNumber',
                      accessibilityLabel: t('inscription.champ.numero'),
                      placeholder: '07 00 00 00 00',
                    })}
                  </View>
                </Champ>
              </View>
            ) : null}

            {courante === 'mdp' ? (
              <View style={styles.section}>
                <Champ libelle={t('inscription.champ.mdp')} etat={etats.mot_de_passe}>
                  {champ('mot_de_passe', { secureTextEntry: true, autoComplete: 'new-password', textContentType: 'newPassword', autoCapitalize: 'none' })}
                  <View style={[styles.jauge, { backgroundColor: c.surfaceHaute }]}>
                    <View style={[styles.jaugeNiveau, { width: `${(points / 4) * 100}%`, backgroundColor: c.accent }]} />
                  </View>
                </Champ>
                <Champ libelle={t('inscription.champ.confirmation')} etat={etats.confirmation}>
                  {champ('confirmation', { secureTextEntry: true, autoComplete: 'new-password', textContentType: 'newPassword', autoCapitalize: 'none', returnKeyType: 'done' })}
                </Champ>
              </View>
            ) : null}

            {erreur ? (
              <Text accessibilityRole="alert" style={[styles.erreurGenerale, { color: c.danger }]}>
                {erreur}
              </Text>
            ) : null}

            <View style={styles.actions}>
              {rang > 0 ? (
                <BoutonLigne
                  libelle={t('inscription.retour')}
                  onPress={() => afficherEtape(liste[Math.max(0, rang - 1)])}
                  style={styles.retour}
                />
              ) : null}
              <BoutonOr
                libelle={creation ? t('inscription.creation') : derniere ? t('inscription.creer') : t('inscription.continuer')}
                enCours={creation}
                desactive={occupe}
                onPress={soumettre}
                style={styles.suivant}
              />
            </View>
          </>
        )}

        {config.google ? (
          <>
            {sansModes ? null : (
              <View style={styles.separateur}>
                <View style={[styles.trait, { backgroundColor: c.bordure }]} />
                <Text style={[styles.ou, { color: c.texteDiscret }]}>{t('inscription.ou')}</Text>
                <View style={[styles.trait, { backgroundColor: c.bordure }]} />
              </View>
            )}
            <BoutonLigne libelle={t('inscription.google')} icone={<IconeGoogle />} onPress={ouvrirConnexion} />
          </>
        ) : null}

        <Text style={[styles.basculer, { color: c.texteDiscret }]}>
          {t('inscription.dejaCompte')}{' '}
          <Text accessibilityRole="link" onPress={versConnexion} style={[styles.lien, { color: c.accentTexte }]}>
            {t('inscription.seConnecter')}
          </Text>
        </Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

/** Libellé, champ et message d'état dessous. */
function Champ({ libelle, note, etat, children }: { libelle: string; note?: string; etat?: EtatChamp; children: React.ReactNode }) {
  const c = usePalette();
  const couleur = etat?.classe === 'erreur' ? c.danger : etat?.classe === 'ok' ? c.succes : c.texteDiscret;
  return (
    <View style={styles.champBloc}>
      <Text style={[styles.libelle, { color: c.texte }]}>
        {libelle}
        {note ? <Text style={[styles.note, { color: c.texteDiscret }]}>{` ${note}`}</Text> : null}
      </Text>
      {children}
      {etat?.texte ? (
        <Text accessibilityLiveRegion="polite" style={[styles.etat, { color: couleur }]}>
          {etat.texte}
        </Text>
      ) : null}
    </View>
  );
}

/** « G » de Google (couleurs de la marque Google, comme sur le site). */
function IconeGoogle() {
  return (
    <Svg width={18} height={18} viewBox="0 0 48 48" accessible={false}>
      <Path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <Path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <Path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <Path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </Svg>
  );
}

/** Compte créé : « Bienvenue, … ! », puis la page de connexion s'ouvre toute seule. */
function Reussite({
  prenom: p,
  verification,
  onConnexion,
  reduit,
}: {
  prenom: string;
  verification: boolean;
  onConnexion: () => void;
  reduit: boolean;
}) {
  const c = usePalette();
  const marges = useSafeAreaInsets();
  const [eclat] = useState(() => new Animated.Value(reduit ? 1 : 0));

  useEffect(() => {
    if (!reduit) Animated.spring(eclat, { toValue: 1, useNativeDriver: true, friction: 5 }).start();
    const minuterie = setTimeout(onConnexion, reduit ? 1400 : 2600);
    return () => clearTimeout(minuterie);
  }, [eclat, onConnexion, reduit]);

  const titre = p ? remplir(t('inscription.fin.bienvenuePrenom'), { prenom: p }) : t('inscription.fin.bienvenue');
  const suite = verification ? t('inscription.fin.verification') : t('inscription.fin.motDePasse');
  return (
    <View style={[styles.reussite, { backgroundColor: c.fond, paddingTop: marges.top, paddingBottom: marges.bottom + 18 }]}>
      <Lueur />
      <View style={styles.eclat}>
        {Array.from({ length: 18 }, (_, i) => (
          <Animated.View
            key={i}
            style={[
              styles.eclatTrait,
              {
                backgroundColor: c.accent,
                opacity: eclat,
                transform: [{ rotate: `${i * 20}deg` }, { translateY: Animated.multiply(eclat, -(70 + (i % 3) * 18)) }],
              },
            ]}
          />
        ))}
        <Embleme taille={92} />
      </View>
      <TexteOr texte={titre} role="header" style={[styles.bienvenue, { color: c.texte }]} />
      <Text style={[styles.finTexte, { color: c.texteDiscret }]}>{`${t('inscription.fin.cree')} ${suite}`}</Text>
      <BoutonOr libelle={t('inscription.seConnecter')} onPress={onConnexion} style={styles.finBouton} />
      <Text style={[styles.finNote, { color: c.texteDiscret }]}>{t('inscription.fin.automatique')}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  racine: { flex: 1 },
  centre: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  contenu: { paddingHorizontal: 20, gap: 14, flexGrow: 1 },
  tete: { alignItems: 'center', gap: 8 },
  titre: { fontFamily: famille.titre, fontSize: 25, letterSpacing: -0.6, textAlign: 'center', marginTop: 4 },
  discret: { fontFamily: famille.texte, fontSize: 14, textAlign: 'center' },
  progression: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  segments: { flex: 1, flexDirection: 'row', gap: 5 },
  segment: { flex: 1, height: 4, borderRadius: 2 },
  numero: { fontFamily: famille.texteFort, fontSize: 12 },
  reponses: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  pastille: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, maxWidth: '100%' },
  pastilleTexte: { fontFamily: famille.texteFort, fontSize: 12 },
  bulleLigne: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  bulle: {
    flexShrink: 1,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderTopLeftRadius: 4,
    borderTopRightRadius: 18,
    borderBottomRightRadius: 18,
    borderBottomLeftRadius: 18,
    gap: 3,
  },
  question: { fontFamily: famille.texteFort, fontSize: 14.5, lineHeight: 20 },
  aide: { fontFamily: famille.texte, fontSize: 12, lineHeight: 17 },
  section: { gap: 12 },
  champBloc: { gap: 6 },
  libelle: { fontFamily: famille.texteFort, fontSize: 13 },
  note: { fontFamily: famille.texte, fontSize: 12 },
  champ: { height: 50, borderRadius: 14, borderWidth: 1, paddingHorizontal: 14, fontFamily: famille.texte, fontSize: 15 },
  etat: { fontFamily: famille.texte, fontSize: 12, lineHeight: 17 },
  ligne: { flexDirection: 'row', gap: 8 },
  boutonCode: { height: 50, paddingHorizontal: 12 },
  boutonCodeTexte: { fontSize: 12.5 },
  onglets: { flexDirection: 'row', gap: 4, padding: 4, borderRadius: 999, borderWidth: 1 },
  onglet: { flex: 1, height: 36, borderRadius: 999, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  ongletTexte: { fontFamily: famille.texteGras, fontSize: 12 },
  avertissement: { fontFamily: famille.texte, fontSize: 12.5, lineHeight: 18, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, overflow: 'hidden' },
  jauge: { height: 5, borderRadius: 3, overflow: 'hidden' },
  jaugeNiveau: { height: '100%', borderRadius: 3 },
  erreurGenerale: { fontFamily: famille.texteFort, fontSize: 13.5, textAlign: 'center' },
  actions: { flexDirection: 'row', gap: 8, marginTop: 2 },
  retour: { width: 110 },
  suivant: { flex: 1 },
  separateur: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  trait: { flex: 1, height: StyleSheet.hairlineWidth },
  ou: { fontFamily: famille.texte, fontSize: 12 },
  basculer: { fontFamily: famille.texte, fontSize: 13.5, textAlign: 'center' },
  lien: { fontFamily: famille.texteGras },
  reussite: { flex: 1, paddingHorizontal: 28, alignItems: 'center', justifyContent: 'center', gap: 14 },
  eclat: { width: 200, height: 200, alignItems: 'center', justifyContent: 'center' },
  eclatTrait: { position: 'absolute', left: 98, top: 94, width: 4, height: 12, borderRadius: 2 },
  bienvenue: { fontFamily: famille.titre, fontSize: 30, letterSpacing: -0.7, textAlign: 'center' },
  finTexte: { fontFamily: famille.texte, fontSize: 15, lineHeight: 22, textAlign: 'center' },
  finBouton: { alignSelf: 'stretch', marginTop: 10 },
  finNote: { fontFamily: famille.texte, fontSize: 12, textAlign: 'center' },
});
