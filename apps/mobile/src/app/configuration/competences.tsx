import { router, useFocusEffect, type Href } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useGestionSession } from '@/auth/SessionContexte';
import { FicheCompetence } from '@/composants/configuration/FicheCompetence';
import { IconeCrayon, IconePlus } from '@/composants/configuration/Icones';
import {
  Bouton,
  Carte,
  Chargement,
  Ecran,
  Erreur,
  Interrupteur,
  Pastille,
  Puce,
  Recherche,
  Segments,
  TexteDiscret,
  Vide,
  stylesConfig,
  useAvis,
} from '@/composants/configuration/ui';
import { etatAction, texteErreur } from '@/configuration/api';
import {
  basculerCompetence,
  categories,
  chargerAccueilCatalogue,
  chargerCompetences,
  chargerEnsembles,
  chercherCatalogue,
  competencesAffichees,
  compteurCompetences,
  ensemblesAffiches,
  estInstallee,
  installerDepuisCatalogue,
  mettreAJourCatalogue,
  niveauConfiance,
  nomCategorie,
  type Accueil,
  type Competence,
  type EnsembleOutils,
  type Installees,
  type Recherche as RechercheCatalogue,
  type ResultatCatalogue,
} from '@/configuration/competences';
import { t } from '@/i18n';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

type Vue = 'toutes' | 'outils' | 'catalogue';

/** Compétences : la page Compétences du site (installées, ensembles d'outils, catalogue). */
export default function EcranCompetences() {
  const c = usePalette();
  const gestion = useGestionSession();
  const appel = useCallback((ch: string, init?: RequestInit) => gestion.appel(ch, init), [gestion]);
  const { avis, montrer } = useAvis();
  const [competences, setCompetences] = useState<Competence[]>([]);
  const [ensembles, setEnsembles] = useState<EnsembleOutils[]>([]);
  const [chargement, setChargement] = useState(true);
  const [erreur, setErreur] = useState<string | null>(null);
  const [vue, setVue] = useState<Vue>('toutes');
  const [recherche, setRecherche] = useState('');
  const [categorie, setCategorie] = useState<string | null>(null);
  const [basculement, setBasculement] = useState<Set<string>>(new Set());
  const [requeteCatalogue, setRequeteCatalogue] = useState('');

  const charger = useCallback(() => {
    Promise.all([chargerCompetences(appel), chargerEnsembles(appel)])
      .then(([s, e]) => {
        setCompetences(s);
        setEnsembles(e);
        setErreur(null);
      })
      .catch((e) => setErreur(texteErreur(e)))
      .finally(() => setChargement(false));
  }, [appel]);

  // Au retour de l'éditeur, la liste est relue (nouvelle compétence, description modifiée).
  useFocusEffect(
    useCallback(() => {
      charger();
    }, [charger]),
  );

  const basculer = async (s: Competence) => {
    setBasculement((p) => new Set(p).add(s.nom));
    try {
      await basculerCompetence(appel, s.nom, !s.active);
      setCompetences((p) => p.map((x) => (x.nom === s.nom ? { ...x, active: !x.active } : x)));
      montrer(`${s.nom} ${s.active ? t('configuration.competences.desactivee') : t('configuration.competences.activee')}`);
    } catch {
      montrer(`${t('configuration.competences.echecBascule')} ${s.nom}`, 'danger');
    } finally {
      setBasculement((p) => {
        const n = new Set(p);
        n.delete(s.nom);
        return n;
      });
    }
  };

  const changerVue = (v: Vue) => {
    setVue(v);
    setRecherche('');
    if (v === 'toutes') setCategorie(null);
  };

  const compteur = compteurCompetences(competences);
  const enRecherche = recherche.trim().length > 0;
  const affichees = useMemo(() => competencesAffichees(competences, recherche, categorie), [competences, recherche, categorie]);
  const cats = useMemo(() => categories(competences), [competences]);
  const outils = useMemo(() => ensemblesAffiches(ensembles, recherche), [ensembles, recherche]);

  return (
    <Ecran
      titre={t('configuration.competences.titre')}
      sousTitre={chargement ? undefined : t('configuration.competences.activees').replace('{n}', String(compteur.actives)).replace('{total}', String(compteur.total))}>
      <Recherche
        valeur={vue === 'catalogue' ? requeteCatalogue : recherche}
        onChange={vue === 'catalogue' ? setRequeteCatalogue : setRecherche}
        placeholder={vue === 'catalogue' ? t('configuration.catalogue.rechercher') : t('configuration.competences.rechercher')}
      />
      <Segments<Vue>
        options={[
          ['toutes', `${t('configuration.competences.toutes')} (${competences.length})`],
          ['outils', `${t('configuration.competences.ensembles')} (${ensembles.length})`],
          ['catalogue', t('configuration.competences.catalogue')],
        ]}
        valeur={vue}
        onChange={changerVue}
      />
      {erreur ? <Erreur texte={t('configuration.competences.erreurChargement').replace('{erreur}', erreur)} onReessayer={charger} /> : null}
      {chargement ? (
        <Chargement />
      ) : vue === 'toutes' ? (
        <>
          <View style={stylesConfig.enLigne}>
            <Bouton
              petit
              icone={<IconePlus couleur={c.texte} taille={15} />}
              libelle={t('configuration.competences.nouvelle')}
              onPress={() => router.push('/configuration/competence-editeur' as Href)}
            />
          </View>
          {!enRecherche && cats.length > 0 ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.puces}>
              <Puce libelle={t('configuration.competences.toutesCategories')} choisie={!categorie} onPress={() => setCategorie(null)} />
              {cats.map((k) => (
                <Puce key={k.cle} libelle={`${k.nom} · ${k.nombre}`} choisie={categorie === k.cle} onPress={() => setCategorie(categorie === k.cle ? null : k.cle)} />
              ))}
            </ScrollView>
          ) : null}
          {enRecherche ? (
            <TexteDiscret style={styles.petit}>
              {t(affichees.length === 1 ? 'configuration.competences.resultat' : 'configuration.competences.resultats').replace('{n}', String(affichees.length))}
            </TexteDiscret>
          ) : null}
          {erreur ? null : affichees.length === 0 ? (
            <Vide texte={competences.length === 0 ? t('configuration.competences.aucune') : t('configuration.competences.aucuneCorrespond')}>
              {competences.length === 0 ? (
                <View style={stylesConfig.enLigne}>
                  <Bouton petit variante="or" libelle={t('configuration.competences.parcourir')} onPress={() => changerVue('catalogue')} />
                  <Bouton petit libelle={t('configuration.competences.creer')} onPress={() => router.push('/configuration/competence-editeur' as Href)} />
                </View>
              ) : null}
            </Vide>
          ) : (
            affichees.map((s) => (
              <Carte key={s.nom} style={styles.carte}>
                <View style={stylesConfig.colonne}>
                  <View style={stylesConfig.enLigne}>
                    <Text style={[stylesConfig.mono, styles.nomCompetence, { color: s.active ? c.texte : c.texteDiscret }]}>{s.nom}</Text>
                    <Pastille libelle={nomCategorie(s.categorie)} />
                  </View>
                  <TexteDiscret style={styles.petit}>{s.description || t('configuration.competences.sansDescription')}</TexteDiscret>
                </View>
                <View style={styles.actionsCompetence}>
                  <Interrupteur libelle={s.nom} valeur={s.active} desactive={basculement.has(s.nom)} onChange={() => void basculer(s)} />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('configuration.competences.modifier').replace('{nom}', s.nom)}
                    hitSlop={8}
                    onPress={() => router.push({ pathname: '/configuration/competence-editeur', params: { nom: s.nom } } as unknown as Href)}>
                    <IconeCrayon couleur={c.texteDiscret} taille={18} />
                  </Pressable>
                </View>
              </Carte>
            ))
          )}
        </>
      ) : vue === 'outils' ? (
        outils.length === 0 ? (
          <Vide texte={t('configuration.competences.aucunEnsemble')} />
        ) : (
          outils.map((e) => (
            <Carte key={e.nom} style={stylesConfig.carteInterieur}>
              <View style={stylesConfig.enLigne}>
                <Text style={[stylesConfig.nom, { color: c.texte }]}>{e.libelle}</Text>
                <Pastille ton={e.active ? 'succes' : 'contour'} libelle={e.active ? t('configuration.actif') : t('configuration.inactif')} />
              </View>
              <TexteDiscret style={styles.petit}>{e.description}</TexteDiscret>
              {e.active && !e.configure ? <Text style={[styles.petit, { color: c.alerte }]}>{t('configuration.competences.configNecessaire')}</Text> : null}
              {e.outils.length > 0 ? (
                <Text style={[stylesConfig.mono, { color: c.texteDiscret, fontSize: 11.5 }]}>{e.outils.join(' · ')}</Text>
              ) : (
                <TexteDiscret style={styles.petit}>
                  {e.active ? t('configuration.competences.ensembleLibelle').replace('{nom}', e.nom) : t('configuration.competences.desactiveCli')}
                </TexteDiscret>
              )}
            </Carte>
          ))
        )
      ) : (
        <Catalogue requete={requeteCatalogue} montrer={montrer} />
      )}
      {avis}
    </Ecran>
  );
}

/** Onglet Catalogue (HubBrowser du site). */
function Catalogue({ requete, montrer }: { requete: string; montrer: (texte: string, ton?: 'succes' | 'danger') => void }) {
  const c = usePalette();
  const gestion = useGestionSession();
  const appel = useCallback((ch: string, init?: RequestInit) => gestion.appel(ch, init), [gestion]);
  const [accueil, setAccueil] = useState<Accueil | null>(null);
  const [accueilEnCours, setAccueilEnCours] = useState(true);
  const [installees, setInstallees] = useState<Installees>({});
  const [resultats, setResultats] = useState<RechercheCatalogue | null>(null);
  const [recherche, setRecherche] = useState(false);
  const [duree, setDuree] = useState<number | null>(null);
  const [action, setAction] = useState<string | null>(null);
  const [journal, setJournal] = useState<string[]>([]);
  const [actionEnCours, setActionEnCours] = useState(false);
  const [fiche, setFiche] = useState<ResultatCatalogue | null>(null);
  const monte = useRef(true);

  useEffect(() => {
    monte.current = true;
    chargerAccueilCatalogue(appel)
      .then((a) => {
        if (!monte.current) return;
        setAccueil(a);
        setInstallees(a.installees);
      })
      .catch(() => undefined)
      .finally(() => monte.current && setAccueilEnCours(false));
    return () => {
      monte.current = false;
    };
  }, [appel]);

  // Suivi de l'installation ou de la mise à jour en cours.
  useEffect(() => {
    if (!action) return;
    let annule = false;
    let minuteur: ReturnType<typeof setTimeout> | null = null;
    const sonder = async () => {
      try {
        const e = await etatAction(appel, action, 200);
        if (annule) return;
        setJournal(e.lignes);
        setActionEnCours(e.enCours);
        if (e.enCours) minuteur = setTimeout(sonder, 1200);
        else
          chargerAccueilCatalogue(appel)
            .then((a) => !annule && setInstallees(a.installees))
            .catch(() => undefined);
      } catch {
        if (!annule) setActionEnCours(false);
      }
    };
    void sonder();
    return () => {
      annule = true;
      if (minuteur) clearTimeout(minuteur);
    };
  }, [action, appel]);

  const chercher = async () => {
    const q = requete.trim();
    if (!q) return;
    setRecherche(true);
    const debut = Date.now();
    try {
      const r = await chercherCatalogue(appel, q);
      setResultats(r);
      setInstallees((p) => ({ ...p, ...r.installees }));
    } catch (e) {
      montrer(t('configuration.catalogue.echecRecherche').replace('{erreur}', texteErreur(e)), 'danger');
      setResultats({ resultats: [], parSource: {}, horsDelai: [], installees: {} });
    } finally {
      setDuree(Date.now() - debut);
      setRecherche(false);
    }
  };

  const installer = async (identifiant: string) => {
    try {
      const nom = await installerDepuisCatalogue(appel, identifiant);
      montrer(t('configuration.catalogue.installation').replace('{nom}', identifiant));
      setJournal([]);
      setActionEnCours(true);
      setAction(nom);
      setFiche(null);
    } catch (e) {
      montrer(t('configuration.catalogue.echecInstallation').replace('{erreur}', texteErreur(e)), 'danger');
    }
  };

  const toutMettreAJour = async () => {
    try {
      const nom = await mettreAJourCatalogue(appel);
      montrer(t('configuration.catalogue.miseAJour'));
      setJournal([]);
      setActionEnCours(true);
      setAction(nom);
    } catch (e) {
      montrer(t('configuration.catalogue.echecMiseAJour').replace('{erreur}', texteErreur(e)), 'danger');
    }
  };

  const liste = resultats ? resultats.resultats : accueil?.une ?? [];
  const sources = accueil?.sources ?? [];
  return (
    <>
      <View style={stylesConfig.enLigne}>
        <Bouton petit variante="or" libelle={t('configuration.catalogue.chercher')} enCours={recherche} desactive={!requete.trim()} onPress={() => void chercher()} />
        <Bouton petit libelle={t('configuration.catalogue.toutMettreAJour')} onPress={() => void toutMettreAJour()} />
      </View>
      {accueilEnCours ? (
        <TexteDiscret style={styles.petit}>{t('configuration.catalogue.connexion')}</TexteDiscret>
      ) : sources.length === 0 ? (
        <TexteDiscret style={styles.petit}>{t('configuration.catalogue.memesSources')}</TexteDiscret>
      ) : (
        <View style={stylesConfig.enLigne}>
          <TexteDiscret style={styles.petit}>{t('configuration.catalogue.connectes')}</TexteDiscret>
          {sources.map((s) => {
            const coupe = (s.id === 'mbiling-index' && s.disponible === false) || (s.id === 'github' && s.limite);
            return <Pastille key={s.id} ton={coupe ? 'contour' : 'secondaire'} libelle={`${s.libelle}${s.id === 'github' && s.limite ? ` ${t('configuration.catalogue.limite')}` : ''}`} />;
          })}
        </View>
      )}
      {action ? (
        <Carte style={stylesConfig.carteInterieur}>
          <View style={stylesConfig.enLigne}>
            <Text style={[stylesConfig.mono, { color: c.texte }]}>{action}</Text>
            <Pastille ton={actionEnCours ? 'alerte' : 'succes'} libelle={actionEnCours ? t('configuration.catalogue.enCours') : t('configuration.catalogue.termine')} />
            {!actionEnCours ? <Bouton petit variante="texte" libelle={t('configuration.masquer')} onPress={() => setAction(null)} /> : null}
          </View>
          <Text style={[stylesConfig.mono, { color: c.texteDiscret, fontSize: 11 }]}>{journal.length ? journal.slice(-40).join('\n') : t('configuration.catalogue.demarrage')}</Text>
        </Carte>
      ) : null}
      {recherche ? <Chargement /> : null}
      {!recherche && resultats ? (
        <View style={stylesConfig.enLigne}>
          <Pastille ton="secondaire" libelle={t(resultats.resultats.length === 1 ? 'configuration.competences.resultat' : 'configuration.competences.resultats').replace('{n}', String(resultats.resultats.length))} />
          {duree != null ? <TexteDiscret style={styles.petit}>{(duree / 1000).toFixed(1)}s</TexteDiscret> : null}
          {Object.entries(resultats.parSource)
            .filter(([, n]) => n > 0)
            .map(([s, n]) => (
              <Text key={s} style={[stylesConfig.mono, { color: c.texteDiscret, fontSize: 11 }]}>
                {s}:{n}
              </Text>
            ))}
          {resultats.horsDelai.length ? (
            <Text style={[styles.petit, { color: c.alerte }]}>{t('configuration.catalogue.horsDelai').replace('{sources}', resultats.horsDelai.join(', '))}</Text>
          ) : null}
        </View>
      ) : null}
      {!recherche && !resultats && !accueilEnCours && liste.length > 0 ? <Text style={[styles.titreSection, { color: c.texte }]}>{t('configuration.catalogue.une')}</Text> : null}
      {!recherche && !accueilEnCours && liste.length === 0 ? (
        <Vide texte={resultats ? t('configuration.catalogue.aucunResultat') : t('configuration.catalogue.invite')} />
      ) : null}
      {!recherche
        ? liste.map((r) => {
            const inst = estInstallee(installees, r);
            const confiance = niveauConfiance(r.confiance);
            return (
              <Carte key={r.identifiant} style={stylesConfig.carteInterieur}>
                <Pressable accessibilityRole="button" accessibilityLabel={t('configuration.catalogue.ouvrir').replace('{nom}', r.nom)} onPress={() => setFiche(r)}>
                  <View style={stylesConfig.enLigne}>
                    <Text style={[stylesConfig.mono, { color: c.texte, fontSize: 13.5 }]}>{r.nom}</Text>
                    <Pastille ton={confiance.ton} libelle={confiance.libelle} />
                    {r.source ? <Pastille libelle={r.source} /> : null}
                    {inst ? <Pastille ton="succes" libelle={t('configuration.catalogue.installee')} /> : null}
                  </View>
                  <TexteDiscret style={[styles.petit, styles.marge]}>{r.description}</TexteDiscret>
                  {r.etiquettes.length ? (
                    <Text style={[stylesConfig.mono, styles.marge, { color: c.texteDiscret, fontSize: 11 }]}>
                      {r.etiquettes.slice(0, 5).map((e) => `#${e}`).join('  ')}
                    </Text>
                  ) : null}
                </Pressable>
                <View style={stylesConfig.enLigne}>
                  <Bouton petit libelle={t('configuration.catalogue.details')} onPress={() => setFiche(r)} />
                  {inst ? (
                    <Bouton petit libelle={t('configuration.catalogue.installee')} desactive onPress={() => undefined} />
                  ) : (
                    <Bouton petit variante="or" libelle={t('configuration.catalogue.installer')} onPress={() => void installer(r.identifiant)} />
                  )}
                </View>
              </Carte>
            );
          })
        : null}
      <FicheCompetence
        resultat={fiche}
        installee={fiche ? estInstallee(installees, fiche) : false}
        onFermer={() => setFiche(null)}
        onInstaller={() => fiche && void installer(fiche.identifiant)}
        montrer={montrer}
      />
    </>
  );
}

const styles = StyleSheet.create({
  petit: { fontFamily: famille.texte, fontSize: 12, lineHeight: 17 },
  puces: { gap: 6, paddingRight: 8 },
  carte: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, padding: 14 },
  nomCompetence: { fontSize: 13.5 },
  actionsCompetence: { alignItems: 'center', gap: 10 },
  titreSection: { fontFamily: famille.texteFort, fontSize: 13 },
  marge: { marginTop: 4 },
});
