/**
 * Étape 3 des premiers pas : « Son cerveau », comme Mbiling Web. L'IA Mbiling d'abord (choisie par
 * défaut, avec ses modèles réglés dans Management), puis les fournisseurs proposés : clé API collée
 * sous le logo, abonnement ChatGPT par code (page OpenAI ouverte dans le navigateur, connexion
 * détectée toute seule), et « Autre API » compatible.
 */
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import {
  AUTRE_VIDE,
  apresListeAutre,
  apresVerificationCle,
  cerveauPret,
  corpsAbonnementModeles,
  corpsContinuer,
  corpsListerAutre,
  corpsVerifierCle,
  delaiSondageMs,
  etatsInitiaux,
  remplir,
  type AccueilApi,
  type Choix,
  type EtatAutre,
  type EtatFournisseur,
  type IdFournisseur,
  type ReglageAccueil,
} from '@/accueil/accueil';
import { FICHES, libelleBoutonMode, libelleModes } from '@/accueil/fournisseurs';
import { t } from '@/i18n';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

import {
  Aide,
  Attente,
  BoutonLigne,
  CadrePremiersPas,
  Champ,
  Erreur,
  Etapes,
  Etiquette,
  Lien,
  PiedNavigation,
  Titre,
  couleursAccueil,
} from './Habillage';
import { SpiraleMbiling, TuileAutre, TuileFournisseur } from './LogosFournisseurs';

const erreurDe = (e: unknown) => (e instanceof Error ? e.message : String(e));
const ouvrir = (adresse: string) => void WebBrowser.openBrowserAsync(adresse).catch(() => undefined);

export function EtapeCerveau({
  api,
  reglages,
  agent,
  retour,
  suivant,
}: {
  api: AccueilApi;
  reglages: ReglageAccueil;
  agent: string;
  retour: () => void;
  suivant: () => void;
}) {
  const c = usePalette();
  const a = couleursAccueil(c);
  const tx = reglages.textes;
  const modelesMbiling = reglages.modeles_mbiling ?? [];
  const [choix, setChoix] = useState<Choix>('mbiling');
  const [modeleMbiling, setModeleMbiling] = useState(modelesMbiling[0]?.id ?? '');
  const [etats, setEtats] = useState<Record<string, EtatFournisseur>>(() => etatsInitiaux(reglages.fournisseurs));
  const [autre, setAutre] = useState<EtatAutre>(AUTRE_VIDE);
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState('');
  const sondage = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sessionAppareil = useRef<string | null>(null);
  const vivant = useRef(true);

  const maj = (id: string, p: Partial<EtatFournisseur>) => {
    if (vivant.current) setEtats((e) => ({ ...e, [id]: { ...e[id], ...p } }));
  };

  useEffect(() => {
    vivant.current = true;
    return () => {
      vivant.current = false;
      if (sondage.current) clearTimeout(sondage.current);
      if (sessionAppareil.current) void api.annulerAbonnement(sessionAppareil.current).catch(() => undefined);
    };
  }, [api]);

  const verifierCle = async (id: IdFournisseur) => {
    const e = etats[id];
    if (!e.cle.trim()) return;
    maj(id, { enCours: true, message: '', verifie: false, modeles: [], modele: '' });
    try {
      maj(id, apresVerificationCle(await api.cerveau(corpsVerifierCle(id, e.cle))));
    } catch (err) {
      maj(id, { enCours: false, message: erreurDe(err) });
    }
  };

  const connecterAbonnement = async (id: IdFournisseur) => {
    maj(id, { enCours: true, message: '', appareil: undefined, verifie: false });
    try {
      const debut = await api.debutAbonnement();
      sessionAppareil.current = debut.session;
      maj(id, { enCours: false, appareil: debut });
      const sonder = async () => {
        try {
          const r = await api.sonderAbonnement(debut.session);
          if (!vivant.current) return;
          if (r.statut === 'pending') {
            sondage.current = setTimeout(sonder, delaiSondageMs(debut.intervalle));
            return;
          }
          sessionAppareil.current = null;
          if (r.statut !== 'approved') {
            maj(id, { appareil: undefined, message: r.message || t('premiersPas.cerveau.refusExpire') });
            return;
          }
          const m = await api.cerveau(corpsAbonnementModeles(id));
          const modeles = m.modeles ?? [];
          maj(id, { appareil: undefined, verifie: true, modeles, modele: modeles[0] ?? '' });
        } catch (err) {
          maj(id, { appareil: undefined, message: erreurDe(err) });
        }
      };
      sondage.current = setTimeout(sonder, delaiSondageMs(debut.intervalle));
    } catch (err) {
      maj(id, { enCours: false, message: erreurDe(err) });
    }
  };

  const listerAutre = async () => {
    const depart = { ...autre, enCours: true, message: '', modeles: [], modele: '' };
    setAutre(depart);
    try {
      const r = await api.cerveau(corpsListerAutre(depart));
      if (vivant.current) setAutre((x) => apresListeAutre(x, r));
    } catch (err) {
      if (vivant.current) setAutre((x) => ({ ...x, enCours: false, message: erreurDe(err) }));
    }
  };

  const pret = cerveauPret(choix, etats, autre);

  const continuer = async () => {
    setEnvoi(true);
    setErreur('');
    try {
      await api.cerveau(corpsContinuer(choix, modeleMbiling, etats, autre));
      suivant();
    } catch (err) {
      setErreur(erreurDe(err));
    } finally {
      if (vivant.current) setEnvoi(false);
    }
  };

  const bordure = (actif: boolean) => ({ borderColor: actif ? c.accent : a.ligne });
  const puce = (actif: boolean) => [
    styles.puce,
    { borderColor: actif ? c.accent : a.ligne, backgroundColor: actif ? c.accentDoux : a.carte },
  ];
  const texteP = (actif: boolean) => [styles.puceTexte, { color: actif ? c.accentTexte : c.texte }];

  return (
    <CadrePremiersPas
      etape={3}
      pied={<PiedNavigation retour={retour} continuer={() => void continuer()} desactive={!pret} enCours={envoi} />}
    >
      <Titre texte={tx.cerveau_titre ?? ''} />
      <Aide texte={remplir(tx.cerveau_aide ?? '', { agent })} />

      <Pressable
        accessibilityRole="radio"
        accessibilityState={{ selected: choix === 'mbiling' }}
        onPress={() => setChoix('mbiling')}
        style={[styles.carte, bordure(choix === 'mbiling'), { backgroundColor: choix === 'mbiling' ? c.accentDoux : a.carte }]}
      >
        <View style={styles.ligneHaut}>
          <SpiraleMbiling />
          <View style={styles.flex}>
            <Text style={[styles.nom, { color: c.texte }]}>{tx.mbiling_libelle ?? ''}</Text>
            <Aide texte={tx.mbiling_aide ?? ''} taille={12} />
          </View>
          {choix === 'mbiling' ? (
            <View style={[styles.coche, { backgroundColor: c.accent }]}>
              <Text style={styles.cocheTexte}>✓</Text>
            </View>
          ) : null}
        </View>
        {modelesMbiling.length > 1 ? (
          <View style={styles.puces}>
            {modelesMbiling.map((m) => {
              const actif = choix === 'mbiling' && modeleMbiling === m.id;
              return (
                <Pressable
                  key={m.id}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: actif }}
                  onPress={() => {
                    setChoix('mbiling');
                    setModeleMbiling(m.id);
                  }}
                  style={puce(actif)}
                >
                  <Text style={texteP(actif)}>{m.libelle}</Text>
                  {m.description ? <Text style={[styles.puceDetail, { color: a.discret }]}>{m.description}</Text> : null}
                </Pressable>
              );
            })}
          </View>
        ) : null}
      </Pressable>

      {reglages.fournisseurs.length > 0 || reglages.autre_api ? (
        <View style={styles.sep}>
          <View style={[styles.sepTrait, { backgroundColor: a.ligne }]} />
          <Text style={[styles.sepTexte, { color: a.discret }]}>{t('premiersPas.cerveau.ouConnectez')}</Text>
          <View style={[styles.sepTrait, { backgroundColor: a.ligne }]} />
        </View>
      ) : null}

      {reglages.fournisseurs.map((f) => {
        const fiche = FICHES[f.id];
        const e = etats[f.id];
        if (!fiche || !e) return null;
        const actif = choix === f.id;
        return (
          <View key={f.id} style={[styles.carte, styles.carteFourn, bordure(actif), { backgroundColor: a.carte }]}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: actif }}
              onPress={() => setChoix(f.id)}
              style={styles.ligneHaut}
            >
              <TuileFournisseur id={f.id} />
              <View style={styles.flex}>
                <Text style={[styles.nom, { color: c.texte }]}>{fiche.nom}</Text>
                <Text style={[styles.sous, { color: e.verifie ? c.succes : a.discret }]}>
                  {e.verifie ? t('premiersPas.cerveau.connecte') : libelleModes(f.modes, fiche)}
                </Text>
              </View>
            </Pressable>
            {actif ? (
              <View style={styles.corps}>
                {f.modes.length > 1 && !e.verifie ? (
                  <View style={styles.puces}>
                    {f.modes.map((m) => (
                      <Pressable key={m} accessibilityRole="radio" accessibilityState={{ selected: e.mode === m }} onPress={() => maj(f.id, { mode: m, message: '' })} style={puce(e.mode === m)}>
                        <Text style={texteP(e.mode === m)}>{libelleBoutonMode(m, fiche)}</Text>
                      </Pressable>
                    ))}
                  </View>
                ) : null}

                {!e.verifie && e.mode === 'api' ? (
                  <>
                    <View style={styles.ligneCle}>
                      <Champ
                        style={styles.flex}
                        hauteur={46}
                        secureTextEntry
                        autoCapitalize="none"
                        autoCorrect={false}
                        autoComplete="off"
                        placeholder={t('premiersPas.cerveau.collerCle').replace('{exemple}', fiche.exemple)}
                        value={e.cle}
                        onChangeText={(v) => maj(f.id, { cle: v, message: '' })}
                        onSubmitEditing={() => void verifierCle(f.id)}
                      />
                      <BoutonLigne
                        libelle={t('premiersPas.cerveau.verifier')}
                        hauteur={46}
                        desactive={!e.cle.trim()}
                        enCours={e.enCours}
                        onPress={() => void verifierCle(f.id)}
                      />
                    </View>
                    <View style={styles.liens}>
                      <Lien libelle={t('premiersPas.cerveau.creerCle')} onPress={() => ouvrir(fiche.pageCles)} taille={12.5} />
                      <Lien libelle={t('premiersPas.cerveau.commentFaire')} onPress={() => maj(f.id, { guide: !e.guide })} taille={12.5} />
                    </View>
                    {e.guide ? (
                      <Etapes
                        lignes={[
                          t('premiersPas.cerveau.guideCle1').replace('{nom}', fiche.nom),
                          t('premiersPas.cerveau.guideCle2'),
                          t('premiersPas.cerveau.guideCle3'),
                        ]}
                      />
                    ) : null}
                  </>
                ) : null}

                {!e.verifie && e.mode === 'abonnement' ? (
                  <>
                    {!e.appareil ? (
                      <BoutonLigne
                        libelle={t('premiersPas.cerveau.seConnecterAbonnement').replace('{nom}', fiche.abonnement ?? '').trim()}
                        hauteur={44}
                        enCours={e.enCours}
                        onPress={() => void connecterAbonnement(f.id)}
                      />
                    ) : (
                      <>
                        <Aide texte={t('premiersPas.cerveau.votreCode')} taille={13} />
                        <Text selectable accessibilityLabel={e.appareil.code} style={[styles.code, { color: c.accentTexte, borderColor: a.ligneForte }]}>
                          {e.appareil.code}
                        </Text>
                        <BoutonLigne libelle={t('premiersPas.cerveau.ouvrirPage')} hauteur={42} onPress={() => ouvrir(e.appareil!.adresse)} />
                        <Attente texte={t('premiersPas.cerveau.attente')} />
                      </>
                    )}
                    <Etapes
                      lignes={[t('premiersPas.cerveau.guideAbo1'), t('premiersPas.cerveau.guideAbo2'), t('premiersPas.cerveau.guideAbo3')]}
                    />
                  </>
                ) : null}

                {e.verifie ? (
                  <>
                    <Text style={[styles.ok, { color: c.succes }]}>
                      {t('premiersPas.cerveau.choisirModele').replace(
                        '{quoi}',
                        e.mode === 'api' ? t('premiersPas.cerveau.cleValide') : t('premiersPas.cerveau.aboConnecte'),
                      )}
                    </Text>
                    {e.modeles.length > 0 ? (
                      <View style={styles.puces}>
                        {e.modeles.map((m) => (
                          <Pressable key={m} accessibilityRole="radio" accessibilityState={{ selected: e.modele === m }} onPress={() => maj(f.id, { modele: m })} style={puce(e.modele === m)}>
                            <Text style={texteP(e.modele === m)}>{m}</Text>
                          </Pressable>
                        ))}
                      </View>
                    ) : (
                      <Champ
                        autoCapitalize="none"
                        autoCorrect={false}
                        placeholder={t('premiersPas.cerveau.nomModele')}
                        value={e.modele}
                        onChangeText={(v) => maj(f.id, { modele: v })}
                      />
                    )}
                  </>
                ) : null}
                <Erreur texte={e.message} />
              </View>
            ) : null}
          </View>
        );
      })}

      {reglages.autre_api ? (
        <View style={[styles.carte, styles.carteFourn, bordure(choix === 'autre'), { backgroundColor: a.carte }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: choix === 'autre' }}
            onPress={() => setChoix('autre')}
            style={styles.ligneHaut}
          >
            <TuileAutre fond={c.surfaceHaute} couleur={c.accentTexte} />
            <View style={styles.flex}>
              <Text style={[styles.nom, { color: c.texte }]}>{t('premiersPas.cerveau.autreApi')}</Text>
              <Text style={[styles.sous, { color: a.discret }]}>{t('premiersPas.cerveau.autreApiAide')}</Text>
            </View>
          </Pressable>
          {choix === 'autre' ? (
            <View style={styles.corps}>
              <Etiquette texte={t('premiersPas.cerveau.adresseApi')}>
                <Champ
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  placeholder="https://api.exemple.com/v1"
                  value={autre.adresse}
                  onChangeText={(v) => setAutre({ ...autre, adresse: v, message: '' })}
                />
              </Etiquette>
              <Etiquette texte={t('premiersPas.cerveau.boutonCle')}>
                <Champ
                  secureTextEntry
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="off"
                  value={autre.cle}
                  onChangeText={(v) => setAutre({ ...autre, cle: v, message: '' })}
                />
              </Etiquette>
              <BoutonLigne
                libelle={t('premiersPas.cerveau.verifierLister')}
                hauteur={44}
                desactive={!autre.adresse.trim()}
                enCours={autre.enCours}
                onPress={() => void listerAutre()}
              />
              {autre.modeles.length > 0 ? (
                <>
                  <Text style={[styles.ok, { color: c.succes }]}>
                    {t('premiersPas.cerveau.connexionReussie').replace('{n}', String(autre.modeles.length))}
                  </Text>
                  <View style={styles.puces}>
                    {autre.modeles.map((m) => (
                      <Pressable key={m} accessibilityRole="radio" accessibilityState={{ selected: autre.modele === m }} onPress={() => setAutre({ ...autre, modele: m })} style={puce(autre.modele === m)}>
                        <Text style={texteP(autre.modele === m)}>{m}</Text>
                      </Pressable>
                    ))}
                  </View>
                  <Etiquette texte={t('premiersPas.cerveau.nomAffiche')}>
                    <Champ
                      placeholder={t('premiersPas.cerveau.monApi')}
                      maxLength={60}
                      value={autre.nom}
                      onChangeText={(v) => setAutre({ ...autre, nom: v })}
                    />
                  </Etiquette>
                </>
              ) : null}
              <Erreur texte={autre.message} />
            </View>
          ) : null}
        </View>
      ) : null}

      <Erreur texte={erreur} />
    </CadrePremiersPas>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  carte: { borderWidth: 1.5, borderRadius: 16, padding: 14, gap: 12 },
  carteFourn: { paddingVertical: 12 },
  ligneHaut: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  nom: { fontFamily: famille.texteGras, fontSize: 15 },
  sous: { fontFamily: famille.texte, fontSize: 12 },
  coche: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  cocheTexte: { color: '#1f160b', fontFamily: famille.titre, fontSize: 13 },
  puces: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  puce: { minHeight: 34, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 17, borderWidth: 1, justifyContent: 'center' },
  puceTexte: { fontFamily: famille.texteFort, fontSize: 12.5 },
  puceDetail: { fontFamily: famille.texte, fontSize: 11 },
  sep: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  sepTrait: { flex: 1, height: 1 },
  sepTexte: { fontFamily: famille.texte, fontSize: 12.5 },
  corps: { gap: 10 },
  ligneCle: { flexDirection: 'row', gap: 8 },
  liens: { flexDirection: 'row', gap: 16 },
  code: {
    fontFamily: famille.titre,
    fontSize: 26,
    letterSpacing: 4,
    textAlign: 'center',
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
    borderStyle: 'dashed',
  },
  ok: { fontFamily: famille.texteFort, fontSize: 13 },
});
