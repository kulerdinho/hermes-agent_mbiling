/**
 * Premiers pas d'un nouvel espace Mbiling, après la première connexion et avant le tableau de bord,
 * comme la page `/accueil` de Mbiling Web : 1. Votre organisation · 2. Votre agent principal ·
 * 3. Son cerveau · 4. Discussion avec l'agent, puis la mise en place. Textes, agent proposé, rôles,
 * modèles, fournisseurs et consigne viennent de Management (`GET /api/accueil`).
 */
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';

import {
  AUTRE_ROLE,
  INSTRUCTIONS_MAX,
  NOM_AGENT_MAX,
  ORGANISATION_MAX,
  ROLE_LIBRE_MAX,
  corpsAgent,
  creerAccueilApi,
  departAgent,
  erreurAgent,
  erreurOrganisation,
  etapeDeReprise,
  initiale,
  nettoyerOrganisation,
  nombreQuestions,
  prenomUtilisateur,
  remplir,
  roleEffectif,
  rolesProposes,
  type EtatAccueil,
  type Mission,
} from '@/accueil/accueil';
import { chargerBrouillon, ecrireBrouillon, oublierBrouillon } from '@/accueil/brouillon';
import { marquerAccueilFait } from '@/accueil/garde';
import { choisirPhotoAgent } from '@/accueil/photo';
import { useGestionSession } from '@/auth/SessionContexte';
import { ChoixRole } from '@/composants/accueil/ChoixRole';
import { EntretienAgent } from '@/composants/accueil/EntretienAgent';
import { EtapeCerveau } from '@/composants/accueil/EtapeCerveau';
import {
  Aide,
  Attente,
  BoutonOr,
  CadrePremiersPas,
  Champ,
  Erreur,
  Etiquette,
  Lien,
  PiedNavigation,
  Titre,
  couleursAccueil,
} from '@/composants/accueil/Habillage';
import { MiseEnPlace } from '@/composants/accueil/MiseEnPlace';
import { t } from '@/i18n';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

const erreurDe = (e: unknown) => (e instanceof Error ? e.message : String(e));

export default function PremiersPas() {
  const c = usePalette();
  const a = couleursAccueil(c);
  const gestion = useGestionSession();
  const api = useMemo(() => creerAccueilApi((chemin, init) => gestion.appel(chemin, init)), [gestion]);
  const brouillon = useMemo(() => chargerBrouillon(), []);
  const [tour, setTour] = useState(0);
  const [etat, setEtat] = useState<EtatAccueil | null>(null);
  const [erreurChargement, setErreurChargement] = useState('');
  const [etape, setEtape] = useState(etapeDeReprise(brouillon));
  const [organisation, setOrganisation] = useState(brouillon.organisation ?? '');
  const [utilisateur, setUtilisateur] = useState('');
  const [nom, setNom] = useState(brouillon.nom ?? '');
  const [roleChoisi, setRoleChoisi] = useState(brouillon.role ?? '');
  const [roleLibre, setRoleLibre] = useState('');
  const [instructions, setInstructions] = useState(brouillon.instructions ?? '');
  const [photo, setPhoto] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState('');
  const [fin, setFin] = useState<{ mission: Mission | null; passe: boolean } | null>(null);

  useEffect(() => {
    let vivant = true;
    Promise.all([api.etat(), api.organisation(), api.moi()])
      .then(([e, org, moi]) => {
        if (!vivant) return;
        if (!e.actif || !e.reglages) {
          router.replace('/');
          return;
        }
        setEtat(e);
        const r = e.reglages;
        setOrganisation((o) => o || org?.nom || '');
        setUtilisateur(prenomUtilisateur(moi, org?.utilisateur ?? ''));
        const depart = departAgent(e, r, org?.nom || '', {});
        setNom((n) => n || depart.nom);
        setRoleChoisi((x) => x || depart.role);
        setInstructions((x) => x || depart.instructions);
        if (e.agent?.photo) {
          void api.lirePhoto().then((p) => {
            if (vivant && p) setPhoto((x) => x ?? p);
          });
        }
      })
      .catch((err: unknown) => vivant && setErreurChargement(erreurDe(err)));
    return () => {
      vivant = false;
    };
  }, [api, tour]);

  useEffect(() => {
    ecrireBrouillon({ etape, organisation, nom, role: roleChoisi === AUTRE_ROLE ? roleLibre : roleChoisi, instructions });
  }, [etape, organisation, nom, roleChoisi, roleLibre, instructions]);

  const terminer = useCallback(() => {
    oublierBrouillon();
    marquerAccueilFait();
    router.replace('/');
  }, []);

  if (erreurChargement) {
    return (
      <CadrePremiersPas pied={<BoutonOr libelle={t('premiersPas.reessayer')} onPress={() => {
            setErreurChargement('');
            setTour((n) => n + 1);
          }} />}>
        <Titre texte={t('premiersPas.instant')} />
        <Aide texte={t('premiersPas.neRepondPas').replace('{erreur}', erreurChargement)} />
      </CadrePremiersPas>
    );
  }
  if (!etat?.reglages) {
    return (
      <CadrePremiersPas>
        <View style={styles.attente}>
          <Attente texte={t('premiersPas.preparation')} />
        </View>
      </CadrePremiersPas>
    );
  }

  const r = etat.reglages;
  const tx = r.textes;
  const roles = rolesProposes(r.agent.roles, roleChoisi);
  const role = roleEffectif(roleChoisi, roleLibre);
  const valeurs = { organisation, agent: nom, role, utilisateur: utilisateur || t('premiersPas.utilisateur'), questions: nombreQuestions(r) };

  const etapeOrganisation = async () => {
    const refus = erreurOrganisation(organisation);
    if (refus) {
      setErreur(refus);
      return;
    }
    setEnvoi(true);
    setErreur('');
    try {
      setOrganisation(await api.nommerOrganisation(nettoyerOrganisation(organisation)));
      setEtape(2);
    } catch (e) {
      setErreur(erreurDe(e));
    } finally {
      setEnvoi(false);
    }
  };

  const etapeAgent = async () => {
    const refus = erreurAgent(nom, role);
    if (refus) {
      setErreur(refus);
      return;
    }
    setEnvoi(true);
    setErreur('');
    try {
      await api.agent(corpsAgent(nom, role, instructions));
      setEtape(3);
    } catch (e) {
      setErreur(erreurDe(e));
    } finally {
      setEnvoi(false);
    }
  };

  const choisirPhoto = async () => {
    setErreur('');
    try {
      const choisie = await choisirPhotoAgent();
      if (!choisie) return;
      await api.poserPhoto(choisie.image);
      setPhoto(choisie.uri);
    } catch (e) {
      setErreur(erreurDe(e));
    }
  };

  const retirerPhoto = async () => {
    try {
      await api.retirerPhoto();
      setPhoto(null);
    } catch (e) {
      setErreur(erreurDe(e));
    }
  };

  if (fin) {
    return (
      <MiseEnPlace
        api={api}
        agent={nom}
        photo={photo}
        phrase={remplir(tx.mise_en_place ?? '', valeurs)}
        bouton={tx.pret ?? t('premiersPas.continuer')}
        mission={fin.mission}
        passe={fin.passe}
        organisation={organisation}
        termine={terminer}
      />
    );
  }

  if (etape === 1) {
    return (
      <CadrePremiersPas
        etape={1}
        pied={
          <PiedNavigation
            continuer={() => void etapeOrganisation()}
            desactive={organisation.trim().length < 2}
            enCours={envoi}
          />
        }
      >
        <Titre texte={tx.organisation_titre ?? ''} />
        <Aide texte={remplir(tx.organisation_aide ?? '', valeurs)} />
        <Etiquette texte={t('premiersPas.nomOrganisation')}>
          <Champ
            autoFocus
            maxLength={ORGANISATION_MAX}
            value={organisation}
            onChangeText={setOrganisation}
            returnKeyType="next"
            onSubmitEditing={() => void etapeOrganisation()}
            accessibilityLabel={t('premiersPas.nomOrganisation')}
          />
        </Etiquette>
        <Erreur texte={erreur} />
      </CadrePremiersPas>
    );
  }

  if (etape === 2) {
    return (
      <CadrePremiersPas
        etape={2}
        pied={
          <PiedNavigation
            retour={() => {
              setErreur('');
              setEtape(1);
            }}
            continuer={() => void etapeAgent()}
            desactive={!nom.trim() || !role}
            enCours={envoi}
          />
        }
      >
        <Titre texte={tx.agent_titre ?? ''} />
        <Aide texte={remplir(tx.agent_aide ?? '', valeurs)} />
        <View style={[styles.carteAgent, { backgroundColor: a.carte, borderColor: a.ligne }]}>
          <View style={[styles.avatar, { backgroundColor: c.accentDoux, borderColor: c.accent }]}>
            {photo ? (
              <Image source={{ uri: photo }} style={styles.avatarImage} accessible={false} />
            ) : (
              <Text style={[styles.avatarLettre, { color: c.accentTexte }]}>{initiale(nom)}</Text>
            )}
          </View>
          <View style={styles.photoActions}>
            <View style={[styles.pastille, { backgroundColor: c.accentDoux }]}>
              <Text style={[styles.pastilleTexte, { color: c.accentTexte }]}>{t('premiersPas.agentPrincipal')}</Text>
            </View>
            <View style={styles.liens}>
              <Lien libelle={photo ? t('premiersPas.changerPhoto') : t('premiersPas.ajouterPhoto')} onPress={() => void choisirPhoto()} />
              {photo ? <Lien libelle={t('premiersPas.retirerPhoto')} onPress={() => void retirerPhoto()} /> : null}
            </View>
          </View>
        </View>
        <Etiquette texte={t('premiersPas.nom')}>
          <Champ maxLength={NOM_AGENT_MAX} value={nom} onChangeText={setNom} accessibilityLabel={t('premiersPas.nom')} />
        </Etiquette>
        <Etiquette texte={t('premiersPas.role')}>
          <ChoixRole roles={roles} valeur={roleChoisi} choisir={setRoleChoisi} />
          {roleChoisi === AUTRE_ROLE ? (
            <Champ
              autoFocus
              maxLength={ROLE_LIBRE_MAX}
              placeholder={t('premiersPas.decrireRole')}
              value={roleLibre}
              onChangeText={setRoleLibre}
              accessibilityLabel={t('premiersPas.decrireRole')}
            />
          ) : null}
        </Etiquette>
        <Etiquette texte={t('premiersPas.instructions')}>
          <Champ
            multiline
            hauteur={140}
            maxLength={INSTRUCTIONS_MAX}
            value={instructions}
            onChangeText={setInstructions}
            accessibilityLabel={t('premiersPas.instructions')}
          />
          <Text style={[styles.compteur, { color: a.discret }]}>
            {instructions.length} / {INSTRUCTIONS_MAX}
          </Text>
        </Etiquette>
        <Erreur texte={erreur} />
      </CadrePremiersPas>
    );
  }

  if (etape === 3) {
    return <EtapeCerveau api={api} reglages={r} agent={nom} retour={() => setEtape(2)} suivant={() => setEtape(4)} />;
  }

  return (
    <EntretienAgent
      consigne={remplir(r.entretien.consigne, valeurs)}
      questions={valeurs.questions}
      agent={nom}
      photo={photo}
      titre={remplir(tx.entretien_titre ?? '', valeurs)}
      aide={remplir(tx.entretien_aide ?? '', valeurs)}
      texteBoutonPasser={tx.passer ?? t('premiersPas.passer')}
      fini={(mission, passe) => setFin({ mission, passe })}
      changerCerveau={() => setEtape(3)}
    />
  );
}

const styles = StyleSheet.create({
  attente: { alignItems: 'center', paddingTop: 120 },
  carteAgent: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 14, borderRadius: 16, borderWidth: 1 },
  avatar: { width: 64, height: 64, borderRadius: 32, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  avatarImage: { width: 64, height: 64 },
  avatarLettre: { fontFamily: famille.titre, fontSize: 26 },
  photoActions: { flex: 1, gap: 8, alignItems: 'flex-start' },
  pastille: { borderRadius: 999, paddingHorizontal: 9, paddingVertical: 2 },
  pastilleTexte: { fontFamily: famille.texteFort, fontSize: 12 },
  liens: { flexDirection: 'row', flexWrap: 'wrap', gap: 14 },
  compteur: { alignSelf: 'flex-end', fontFamily: famille.texte, fontSize: 12 },
});
