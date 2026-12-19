/**
 * Page d'un agent, comme Mbiling Web (`/profiles/<agent>`) : en haut sa carte d'identité (photo,
 * nom, rôle, « Discuter », « Équipe », ce qu'il manque pour qu'il soit complet), puis des onglets :
 * Aperçu, Qui il est, Ce qu'il sait, Routines, Cerveau, Compétences, Activité.
 */
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  adresseNouvelAgent,
  basculerCompetence,
  chargerChoixModeles,
  chargerCompetences,
  chargerEquipe,
  chargerFiche,
  chargerFichiers,
  chargerProfils,
  chargerRoutines,
  changerModele,
  completude,
  ecrireFiche,
  ficheModifiee,
  filtrerCompetences,
  FICHIERS_QUI,
  LIMITE_NOM,
  LIMITE_ROLE,
  ONGLETS,
  ongletDuFichier,
  poserRoutines,
  rattacher,
  rejouerPremiereRencontre,
  sousEquipe,
  type ChoixModele,
  type ChoixRoutines,
  type CleFichier,
  type Competence,
  type Equipe,
  type Fiche,
  type Onglet,
  type Profil,
  type ResumeFichier,
  type Routines,
} from '@/agents/equipe';
import { useGestionSession } from '@/auth/SessionContexte';
import { useConversations } from '@/cloud/CanalContexte';
import { BoutonLigne, BoutonOr, Carte, Champ, Interrupteur, MessageErreur, Puce } from '@/composants/agents/Elements';
import { aideFichier, EditeurFichier, ICONES_FICHIERS, MemoireAgent } from '@/composants/agents/EditeurFichier';
import { PhotoAgent } from '@/composants/agents/PhotoAgent';
import { dateCourte } from '@/discussion/libelles';
import { t } from '@/i18n';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

type Appel = (chemin: string, init?: RequestInit) => Promise<Response>;

const ONGLETS_VALIDES = new Set(ONGLETS.map(([o]) => o));

export default function EcranAgent() {
  const c = usePalette();
  const marges = useSafeAreaInsets();
  const gestion = useGestionSession();
  const appel = useCallback<Appel>((chemin, init) => gestion.appel(chemin, init), [gestion]);
  const params = useLocalSearchParams<{ nom: string; onglet?: string }>();
  const agent = String(params.nom || 'default');
  const [onglet, setOnglet] = useState<Onglet>(ONGLETS_VALIDES.has(params.onglet as Onglet) ? (params.onglet as Onglet) : 'apercu');

  const [profil, setProfil] = useState<Profil | null>(null);
  const [fiche, setFiche] = useState<Fiche | null>(null);
  const [fichiers, setFichiers] = useState<ResumeFichier[]>([]);
  const [routines, setRoutines] = useState<Routines | null>(null);
  const [equipe, setEquipe] = useState<Equipe | null>(null);
  const [erreur, setErreur] = useState('');
  const [fichierQui, setFichierQui] = useState<CleFichier>('ame');
  const [versionFiche, setVersionFiche] = useState(0);

  const recharger = useCallback(() => {
    Promise.all([
      chargerProfils(appel).then((l) => setProfil(l.find((p) => p.nom === agent) ?? null)),
      chargerFiche(appel, agent).then(setFiche),
      chargerFichiers(appel, agent).then(setFichiers),
      chargerRoutines(appel, agent).then(setRoutines),
      chargerEquipe(appel).then(setEquipe),
    ]).then(
      () => setErreur(''),
      (e: unknown) => setErreur(e instanceof Error ? e.message : String(e)),
    );
  }, [appel, agent]);

  useEffect(recharger, [recharger]);

  const parCle = useMemo(() => new Map(fichiers.map((f) => [f.cle, f])), [fichiers]);
  const membre = equipe?.agents.find((a) => a.agent === agent);
  const chef = membre?.responsable ? equipe?.agents.find((a) => a.agent === membre.responsable) : null;
  const equipeDirecte = equipe?.agents.filter((a) => a.responsable === agent) ?? [];
  const nomAffiche = fiche?.nom || membre?.nom || agent;
  const etat = completude(fichiers, { photo: !!fiche?.photo, role: !!fiche?.role, routine: !!routines?.routine.actif });
  const majFichier = (f: ResumeFichier) => setFichiers((liste) => liste.map((x) => (x.cle === f.cle ? { ...x, ...f } : x)));

  const retour = () => (router.canGoBack() ? router.back() : router.replace('/equipe'));
  const discuter = () => router.push({ pathname: '/discussion/[profil]/[session]', params: { profil: agent, session: 'nouvelle', nom: nomAffiche } });
  const ajouterEquipe = () => router.push(adresseNouvelAgent(agent) as Href);

  if (erreur && !fiche) {
    return (
      <View style={[styles.ecran, styles.centre, { backgroundColor: c.fond, paddingTop: marges.top + 20 }]}>
        <Text style={[styles.erreurTexte, { color: c.danger }]}>{t('agents.echecAgent').replace('{erreur}', erreur)}</Text>
        <BoutonLigne libelle={t('commun.reessayer')} onPress={recharger} />
        <BoutonLigne libelle={t('agents.equipeAgents')} onPress={retour} />
      </View>
    );
  }

  const nbEquipe = equipeDirecte.length;

  return (
    <ScrollView style={{ backgroundColor: c.fond }} contentContainerStyle={[styles.contenu, { paddingTop: marges.top + 8, paddingBottom: marges.bottom + 40 }]}>
      <Pressable accessibilityRole="link" onPress={retour} hitSlop={8} style={styles.lienRetour}>
        <Text style={[styles.texteRetour, { color: c.texteDiscret }]}>‹ {t('agents.equipeAgents')}</Text>
      </Pressable>

      {/* Carte d'identité */}
      <Carte style={styles.identite}>
        <PhotoAgent
          agent={agent}
          nom={nomAffiche}
          photo={!!fiche?.photo}
          taille={96}
          modifiable
          change={(photo) => setFiche((f) => (f ? { ...f, photo } : f))}
        />
        <Text style={[styles.nom, { color: c.texte }]}>{nomAffiche}</Text>
        <Text style={[styles.role, { color: c.accentTexte }]}>{fiche?.role || t('agents.roleAPreciser')}</Text>
        <View style={styles.rangee}>
          <View style={styles.espace}>
            <BoutonOr libelle={t('agents.discuter')} onPress={discuter} />
          </View>
          <BoutonLigne libelle={`+ ${t('agents.equipe')}`} onPress={ajouterEquipe} />
        </View>
        <View style={styles.lignes}>
          <LigneInfo libelle={t('agents.rendCompteA')} valeur={chef ? chef.nom : t('agents.vousSeul')} />
          <LigneInfo
            libelle={t('agents.equipe')}
            valeur={nbEquipe ? t(nbEquipe > 1 ? 'agents.nbAgents' : 'agents.unAgent').replace('{n}', String(nbEquipe)) : '—'}
          />
          <LigneInfo libelle={t('agents.cerveau')} valeur={profil?.modele || t('agents.aChoisir')} />
          <LigneInfo libelle={t('agents.identifiant')} valeur={agent} />
        </View>
        <Completude pourcent={etat.pourcent} />
        <View style={styles.manques}>
          {etat.faits.map((f) => (
            <Text key={f} style={[styles.manque, { color: c.texteDoux }]}>
              <Text style={{ color: c.succes }}>✓ </Text>
              {t(f)}
            </Text>
          ))}
          {etat.manques.map((m) => (
            <Pressable key={m.libelle} accessibilityRole="button" onPress={() => setOnglet(m.onglet)}>
              <Text style={[styles.manque, { color: c.texteDoux }]}>
                <Text style={{ color: c.texteDiscret }}>○ </Text>
                {t(m.libelle)} — <Text style={[styles.souligne, { color: c.accentTexte }]}>{t('agents.completer')}</Text>
              </Text>
            </Pressable>
          ))}
        </View>
      </Carte>

      {/* Onglets */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.onglets} accessibilityRole="tablist">
        {ONGLETS.map(([o, libelle]) => (
          <Puce key={o} libelle={t(libelle)} choisie={onglet === o} onPress={() => setOnglet(o)} />
        ))}
      </ScrollView>

      {onglet === 'apercu' ? (
        <View style={styles.pile}>
          {fichiers.map((f) => (
            <CarteFichier
              key={f.cle}
              resume={f}
              choisir={() => {
                if (ongletDuFichier(f.cle) === 'qui') setFichierQui(f.cle);
                setOnglet(ongletDuFichier(f.cle));
              }}
            />
          ))}
          {routines ? (
            <Text style={[styles.doux, { color: c.texteDiscret }]}>
              {t('agents.resumeRoutines')
                .replace('{routine}', routines.routine.actif ? t('agents.routineActive').replace('{f}', routines.routine.frequence) : t('agents.desactivee'))
                .replace('{demarrage}', routines.demarrage.actif ? t('agents.active') : t('agents.desactive'))
                .replace('{rencontre}', routines.premiereRencontre.faite ? t('agents.dejaFaite') : t('agents.aVenir'))}
            </Text>
          ) : null}
          <Activite agent={agent} court />
        </View>
      ) : null}

      {onglet === 'qui' ? (
        <View style={styles.pile}>
          {fiche && equipe ? (
            <FicheCourte
              key={versionFiche}
              appel={appel}
              agent={agent}
              fiche={fiche}
              equipe={equipe}
              enregistre={(f) => {
                setFiche(f);
                setVersionFiche((v) => v + 1);
                recharger();
              }}
            />
          ) : null}
          {FICHIERS_QUI.map((cle) => (
            <CarteFichier key={cle} cle={cle} resume={parCle.get(cle)} choisi={fichierQui === cle} choisir={() => setFichierQui(cle)} />
          ))}
          <EditeurFichier key={`${fichierQui}-${versionFiche}`} agent={agent} cle={fichierQui} enregistre={majFichier} />
        </View>
      ) : null}

      {onglet === 'sait' ? (
        <View style={styles.pile}>
          <MemoireAgent agent={agent} cle="utilisateur" enregistre={majFichier} />
          <MemoireAgent agent={agent} cle="memoire" enregistre={majFichier} />
        </View>
      ) : null}

      {onglet === 'routines' && routines ? <OngletRoutines appel={appel} agent={agent} routines={routines} change={setRoutines} majFichier={majFichier} /> : null}
      {onglet === 'cerveau' ? <OngletCerveau appel={appel} agent={agent} profil={profil} change={recharger} /> : null}
      {onglet === 'competences' ? <OngletCompetences appel={appel} agent={agent} /> : null}
      {onglet === 'activite' ? <Activite agent={agent} /> : null}
    </ScrollView>
  );
}

function LigneInfo({ libelle, valeur }: { libelle: string; valeur: string }) {
  const c = usePalette();
  return (
    <View style={styles.ligneInfo}>
      <Text style={[styles.doux, { color: c.texteDiscret }]}>{libelle}</Text>
      <Text numberOfLines={1} style={[styles.valeur, { color: c.texte }]}>
        {valeur}
      </Text>
    </View>
  );
}

function Completude({ pourcent }: { pourcent: number }) {
  const c = usePalette();
  return (
    <View style={styles.completude} accessible accessibilityLabel={t('agents.completA').replace('{n}', String(pourcent))}>
      <View style={[styles.jauge, { backgroundColor: c.surfaceHaute }]}>
        <View style={[styles.remplissage, { width: `${pourcent}%`, backgroundColor: c.accent }]} />
      </View>
      <Text style={[styles.pourcent, { color: c.accentTexte }]}>{pourcent} %</Text>
    </View>
  );
}

function etatFichier(f: ResumeFichier | undefined): { actif: boolean; texte: string } {
  if (!f || f.taille === 0) return { actif: false, texte: f?.modele ? t('agents.videModele') : t('agents.videFacultatif') };
  return { actif: true, texte: t('agents.actifCaracteres').replace('{n}', String(f.taille)) };
}

function CarteFichier({ cle, resume, choisi = false, choisir }: { cle?: CleFichier; resume?: ResumeFichier; choisi?: boolean; choisir(): void }) {
  const c = usePalette();
  const k = (resume?.cle ?? cle) as CleFichier;
  const etat = etatFichier(resume);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: choisi }}
      onPress={choisir}
      style={({ pressed }) => [
        styles.carteFichier,
        { backgroundColor: c.surface, borderColor: choisi ? c.accent : c.bordure, opacity: pressed ? 0.85 : 1 },
      ]}
    >
      <View style={styles.rangee}>
        <Text style={styles.icone}>{ICONES_FICHIERS[k]}</Text>
        <Text style={[styles.titreFichier, { color: c.texte }]}>{resume?.titre ?? k}</Text>
        {resume?.fichier ? <Text style={[styles.code, { color: c.texteDiscret }]}>{resume.fichier}</Text> : null}
      </View>
      <Text style={[styles.doux, { color: c.texteDiscret }]}>{aideFichier(k)}</Text>
      <Text style={[styles.etatFichier, { color: etat.actif ? c.succes : c.texteDiscret }]}>{etat.texte}</Text>
    </Pressable>
  );
}

function FicheCourte({ appel, agent, fiche, equipe, enregistre }: { appel: Appel; agent: string; fiche: Fiche; equipe: Equipe; enregistre(f: Fiche): void }) {
  const c = usePalette();
  const membre = equipe.agents.find((a) => a.agent === agent);
  const [nom, setNom] = useState(fiche.nom || agent);
  const [role, setRole] = useState(fiche.role);
  const [chef, setChef] = useState<string>(membre?.responsable ?? '');
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState('');
  const modifie = ficheModifiee(fiche, agent, { nom, role, chef }, membre?.responsable ?? null);
  const exclus = useMemo(() => sousEquipe(agent, equipe.agents), [agent, equipe.agents]);
  const estPrincipal = agent === equipe.principal;

  const enregistrer = async () => {
    setEnvoi(true);
    setErreur('');
    try {
      const f = await ecrireFiche(appel, agent, fiche, nom, role);
      if (!estPrincipal && chef !== (membre?.responsable ?? '')) await rattacher(appel, agent, chef || null);
      enregistre({ ...f, photo: fiche.photo });
    } catch (e) {
      setErreur(e instanceof Error ? e.message : String(e));
    } finally {
      setEnvoi(false);
    }
  };

  return (
    <Carte>
      <Champ libelle={t('agents.nom')} maxLength={LIMITE_NOM} value={nom} onChangeText={setNom} />
      <Champ libelle={t('agents.role')} maxLength={LIMITE_ROLE} value={role} placeholder={t('agents.roleExemple')} onChangeText={setRole} />
      <Text style={[styles.libelle, { color: c.texte }]}>{t('agents.rendCompteA')}</Text>
      {estPrincipal ? (
        <Text style={[styles.doux, { color: c.texteDoux }]}>{t('agents.vousSeul')}</Text>
      ) : (
        <View style={styles.choix}>
          {equipe.agents
            .filter((a) => !exclus.has(a.agent))
            .map((a) => (
              <Puce key={a.agent} libelle={a.role ? `${a.nom} — ${a.role}` : a.nom} choisie={chef === a.agent} onPress={() => setChef(a.agent)} />
            ))}
        </View>
      )}
      <MessageErreur texte={erreur} />
      <BoutonOr libelle={envoi ? '…' : t('agents.enregistrerFiche')} actif={modifie && !!nom.trim() && !!role.trim()} enCours={envoi} onPress={() => void enregistrer()} />
    </Carte>
  );
}

function OngletRoutines({
  appel,
  agent,
  routines,
  change,
  majFichier,
}: {
  appel: Appel;
  agent: string;
  routines: Routines;
  change(r: Routines): void;
  majFichier(f: ResumeFichier): void;
}) {
  const c = usePalette();
  const [erreur, setErreur] = useState('');
  const poser = async (choix: ChoixRoutines) => {
    setErreur('');
    try {
      change(await poserRoutines(appel, agent, choix, routines));
    } catch (e) {
      setErreur(e instanceof Error ? e.message : String(e));
    }
  };
  const rejouer = () => rejouerPremiereRencontre(appel, agent).then(() => change({ ...routines, premiereRencontre: { faite: false } }), (e: unknown) => setErreur(e instanceof Error ? e.message : String(e)));

  return (
    <View style={styles.pile}>
      <MessageErreur texte={erreur} />
      <Carte>
        <View style={styles.rangee}>
          <Text style={styles.icone}>💓</Text>
          <Text style={[styles.titreFichier, styles.espace, { color: c.texte }]}>{t('agents.routineReguliere')}</Text>
          <Interrupteur actif={routines.routine.actif} libelle={t('agents.activerRoutine')} basculer={() => void poser({ routine: { actif: !routines.routine.actif } })} />
        </View>
        <Text style={[styles.doux, { color: c.texteDiscret }]}>
          {aideFichier('routine')} {t('agents.routineSilence')}
        </Text>
        <View style={styles.choix}>
          {routines.frequences.map((f) => (
            <Puce key={f.programme} libelle={f.libelle} choisie={routines.routine.frequence === f.programme} onPress={() => void poser({ routine: { frequence: f.programme } })} />
          ))}
        </View>
      </Carte>
      <EditeurFichier agent={agent} cle="routine" enregistre={majFichier} />

      <Carte>
        <View style={styles.rangee}>
          <Text style={styles.icone}>🚀</Text>
          <Text style={[styles.titreFichier, styles.espace, { color: c.texte }]}>{t('agents.auDemarrage')}</Text>
          <Interrupteur actif={routines.demarrage.actif} libelle={t('agents.activerDemarrage')} basculer={() => void poser({ demarrage: { actif: !routines.demarrage.actif } })} />
        </View>
        <Text style={[styles.doux, { color: c.texteDiscret }]}>{aideFichier('demarrage')}</Text>
      </Carte>
      <EditeurFichier agent={agent} cle="demarrage" enregistre={majFichier} />

      <Carte>
        <View style={styles.rangee}>
          <Text style={styles.icone}>👋</Text>
          <Text style={[styles.titreFichier, styles.espace, { color: c.texte }]}>{t('agents.premiereRencontre')}</Text>
        </View>
        <Text style={[styles.doux, { color: c.texteDiscret }]}>{aideFichier('premiere_rencontre')}</Text>
        {routines.premiereRencontre.faite ? (
          <BoutonLigne libelle={t('agents.dejaFaiteRejouer')} onPress={() => void rejouer()} />
        ) : (
          <Text style={[styles.doux, { color: c.texteDoux }]}>{t('agents.prochaineConversation')}</Text>
        )}
      </Carte>
      <EditeurFichier agent={agent} cle="premiere_rencontre" enregistre={majFichier} />
    </View>
  );
}

function OngletCerveau({ appel, agent, profil, change }: { appel: Appel; agent: string; profil: Profil | null; change(): void }) {
  const c = usePalette();
  const [choix, setChoix] = useState<ChoixModele[] | null>(null);
  const [valeur, setValeur] = useState<ChoixModele | null>(null);
  const [message, setMessage] = useState('');
  const [filtre, setFiltre] = useState('');

  useEffect(() => {
    chargerChoixModeles(appel).then(setChoix, () => setChoix([]));
  }, [appel]);

  const appliquer = async () => {
    if (!valeur) return;
    setMessage('');
    try {
      await changerModele(appel, agent, valeur);
      setMessage(t('agents.cerveauChange').replace('{modele}', valeur.modele));
      change();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    }
  };

  const visibles = (choix ?? []).filter((x) => x.libelle.toLowerCase().includes(filtre.toLowerCase())).slice(0, 80);

  return (
    <Carte>
      <Text style={[styles.titreFichier, { color: c.texte }]}>🧠 {t('agents.sonCerveau')}</Text>
      <Text style={[styles.doux, { color: c.texteDoux }]}>
        {t('agents.aujourdhui')} <Text style={{ fontFamily: famille.texteGras }}>{profil?.modele || t('agents.aucunModele')}</Text>
        {profil?.fournisseur ? ` (${profil.fournisseur})` : ''}. {t('agents.clesFournisseurs')}
      </Text>
      {choix === null ? (
        <Text style={[styles.doux, { color: c.texteDiscret }]}>{t('agents.chargementModeles')}</Text>
      ) : (
        <>
          <Champ placeholder={t('agents.choisirModele')} value={filtre} onChangeText={setFiltre} autoCapitalize="none" autoCorrect={false} />
          <View style={styles.choix}>
            {visibles.map((x) => (
              <Puce
                key={`${x.fournisseur}-${x.modele}`}
                libelle={x.libelle}
                choisie={valeur?.fournisseur === x.fournisseur && valeur.modele === x.modele}
                onPress={() => setValeur(x)}
              />
            ))}
          </View>
        </>
      )}
      <BoutonOr libelle={t('agents.appliquer')} actif={!!valeur} onPress={() => void appliquer()} />
      {message ? <Text style={[styles.doux, { color: c.texteDoux }]}>{message}</Text> : null}
    </Carte>
  );
}

function OngletCompetences({ appel, agent }: { appel: Appel; agent: string }) {
  const c = usePalette();
  const [competences, setCompetences] = useState<Competence[] | null>(null);
  const [filtre, setFiltre] = useState('');
  const [erreur, setErreur] = useState('');

  useEffect(() => {
    chargerCompetences(appel, agent).then(setCompetences, (e: unknown) => setErreur(e instanceof Error ? e.message : String(e)));
  }, [appel, agent]);

  const basculer = async (s: Competence) => {
    const marquer = (active: boolean) => setCompetences((l) => l?.map((x) => (x.nom === s.nom ? { ...x, active } : x)) ?? null);
    marquer(!s.active);
    try {
      await basculerCompetence(appel, agent, s.nom, !s.active);
    } catch (e) {
      setErreur(e instanceof Error ? e.message : String(e));
      marquer(s.active);
    }
  };

  const actives = (competences ?? []).filter((s) => s.active).length;
  const visibles = filtrerCompetences(competences ?? [], filtre).slice(0, 60);

  return (
    <View style={styles.pile}>
      <Text style={[styles.titreFichier, { color: c.texte }]}>
        {t(actives > 1 ? 'agents.competencesActives' : 'agents.competenceActive')
          .replace('{n}', String(actives))
          .replace('{total}', competences ? String(competences.length) : '…')}
      </Text>
      <Champ placeholder={t('agents.chercherCompetence')} value={filtre} onChangeText={setFiltre} autoCapitalize="none" autoCorrect={false} />
      <MessageErreur texte={erreur} />
      {competences === null && !erreur ? <ActivityIndicator color={c.accentTexte} /> : null}
      {visibles.map((s) => (
        <Carte key={s.nom} style={styles.competence}>
          <View style={styles.espace}>
            <Text style={[styles.valeur, { color: c.texte }]}>
              {s.nom} {s.categorie ? <Text style={[styles.doux, { color: c.texteDiscret }]}>· {s.categorie}</Text> : null}
            </Text>
            <Text numberOfLines={2} style={[styles.doux, { color: c.texteDiscret }]}>
              {s.description}
            </Text>
          </View>
          <Interrupteur actif={s.active} libelle={t('agents.activerCompetence').replace('{nom}', s.nom)} basculer={() => void basculer(s)} />
        </Carte>
      ))}
    </View>
  );
}

/** Ses conversations ; en toucher une l'ouvre (comme l'onglet « Parler à un agent »). */
function Activite({ agent, court = false }: { agent: string; court?: boolean }) {
  const c = usePalette();
  const { donnees, erreur } = useConversations(agent);
  const sessions = donnees ? donnees.slice(0, court ? 5 : 20) : null;
  return (
    <View style={styles.pile}>
      <Text style={[styles.titreFichier, { color: c.texte }]}>{court ? t('agents.dernieresConversations') : t('agents.sesConversations')}</Text>
      {sessions === null && !erreur ? <Text style={[styles.doux, { color: c.texteDiscret }]}>{t('agents.chargementCourt')}</Text> : null}
      {sessions?.length === 0 || (erreur && !sessions) ? <Text style={[styles.doux, { color: c.texteDiscret }]}>{t('agents.pasDeConversation')}</Text> : null}
      {sessions?.map((s) => (
        <Pressable
          key={s.id}
          accessibilityRole="button"
          onPress={() => router.push({ pathname: '/discussion/[profil]/[session]', params: { profil: agent, session: s.id } })}
          style={({ pressed }) => [styles.session, { backgroundColor: c.surface, borderColor: c.bordure, opacity: pressed ? 0.85 : 1 }]}
        >
          <View style={styles.espace}>
            <Text numberOfLines={1} style={[styles.valeur, { color: c.texte }]}>
              {s.titre || s.apercu || t('agents.conversation')}
            </Text>
            <Text style={[styles.doux, { color: c.texteDiscret }]}>{t('agents.nbMessages').replace('{n}', String(s.nbMessages))}</Text>
          </View>
          <Text style={[styles.doux, { color: c.texteDiscret }]}>{dateCourte(s.activite)}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  ecran: { flex: 1 },
  centre: { alignItems: 'center', gap: 14, paddingHorizontal: 24 },
  erreurTexte: { fontFamily: famille.texteMoyen, fontSize: 14, textAlign: 'center' },
  contenu: { paddingHorizontal: 16, gap: 14 },
  lienRetour: { alignSelf: 'flex-start', paddingVertical: 6 },
  texteRetour: { fontFamily: famille.texteMoyen, fontSize: 13.5 },
  identite: { alignItems: 'center', gap: 8, padding: 18 },
  nom: { fontFamily: famille.titre, fontSize: 22, letterSpacing: -0.4, textAlign: 'center' },
  role: { fontFamily: famille.texteGras, fontSize: 14, textAlign: 'center' },
  rangee: { flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'stretch' },
  espace: { flex: 1, minWidth: 0 },
  lignes: { alignSelf: 'stretch', gap: 6, marginTop: 6 },
  ligneInfo: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  valeur: { fontFamily: famille.texteFort, fontSize: 14, flexShrink: 1 },
  completude: { flexDirection: 'row', alignItems: 'center', gap: 10, alignSelf: 'stretch', marginTop: 6 },
  jauge: { flex: 1, height: 8, borderRadius: 4, overflow: 'hidden' },
  remplissage: { height: 8, borderRadius: 4 },
  pourcent: { fontFamily: famille.titre, fontSize: 15 },
  manques: { alignSelf: 'stretch', gap: 4 },
  manque: { fontFamily: famille.texte, fontSize: 13, lineHeight: 19 },
  souligne: { textDecorationLine: 'underline' },
  onglets: { gap: 8, paddingVertical: 2 },
  pile: { gap: 12 },
  doux: { fontFamily: famille.texte, fontSize: 12.5, lineHeight: 18 },
  libelle: { fontFamily: famille.texteFort, fontSize: 13 },
  choix: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  carteFichier: { borderRadius: 16, borderWidth: 1, padding: 14, gap: 6 },
  icone: { fontSize: 16 },
  titreFichier: { fontFamily: famille.texteGras, fontSize: 14.5 },
  code: { fontFamily: 'monospace', fontSize: 11.5 },
  etatFichier: { fontFamily: famille.texteFort, fontSize: 12 },
  competence: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12 },
  session: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 14, borderWidth: 1 },
});
