/**
 * Éditeur d'un fichier de l'agent (Identité, Personnalité, Règles de travail…), comme le web : modes
 * Écrire, Aperçu et Fichier brut, compteur, « Remettre le modèle Mbiling », Annuler / Enregistrer.
 * Et « Ce qu'il sait de vous » / « Sa mémoire » : un souvenir par entrée (séparateur « § »).
 */
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import {
  chargerFichier,
  decouperMemoire,
  ecrireFichier,
  joindreMemoire,
  modeleFichier,
  type CleFichier,
  type Fichier,
} from '@/agents/equipe';
import { useGestionSession } from '@/auth/SessionContexte';
import { dateCourte } from '@/discussion/libelles';
import { t } from '@/i18n';
import type { CleTexte } from '@/i18n/fr';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

import { BoutonLigne, BoutonOr, Carte, Champ, MessageErreur, Puce } from './Elements';

export const ICONES_FICHIERS: Record<CleFichier, string> = {
  identite: '🪪',
  ame: '✨',
  regles: '🤝',
  outils: '🧰',
  utilisateur: '👤',
  memoire: '🧠',
  routine: '💓',
  demarrage: '🚀',
  premiere_rencontre: '👋',
};

export const aideFichier = (cle: CleFichier) => t(`agents.aide.${cle}` as CleTexte);
const exempleFichier = (cle: CleFichier) => t(`agents.exemple.${cle}` as CleTexte);

function quand(horodatage: number | null): string {
  if (!horodatage) return t('agents.jamaisEnregistre');
  const minutes = Math.round((Date.now() / 1000 - horodatage) / 60);
  if (minutes < 1) return t('agents.enregistreInstant');
  if (minutes < 60) return t('agents.enregistreMinutes').replace('{n}', String(minutes));
  return t('agents.enregistreLe').replace('{date}', dateCourte(horodatage));
}

type Mode = 'ecrire' | 'apercu' | 'brut';
const MODES: [Mode, CleTexte][] = [
  ['ecrire', 'agents.modeEcrire'],
  ['apercu', 'agents.modeApercu'],
  ['brut', 'agents.modeBrut'],
];

const useAppel = () => {
  const gestion = useGestionSession();
  return (chemin: string, init?: RequestInit) => gestion.appel(chemin, init);
};

export function EditeurFichier({ agent, cle, enregistre }: { agent: string; cle: CleFichier; enregistre?(f: Fichier): void }) {
  const c = usePalette();
  const appel = useAppel();
  const [fichier, setFichier] = useState<Fichier | null>(null);
  const [texte, setTexte] = useState('');
  const [mode, setMode] = useState<Mode>('ecrire');
  const [erreur, setErreur] = useState('');
  const [envoi, setEnvoi] = useState(false);

  useEffect(() => {
    let vivant = true;
    chargerFichier(appel, agent, cle).then(
      (f) => {
        if (!vivant) return;
        setFichier(f);
        setTexte(f.contenu);
      },
      (e: unknown) => vivant && setErreur(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      vivant = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agent, cle]);

  const modifie = fichier !== null && texte !== fichier.contenu;

  const enregistrer = async () => {
    setEnvoi(true);
    setErreur('');
    try {
      const f = await ecrireFichier(appel, agent, cle, texte);
      setFichier(f);
      setTexte(f.contenu);
      enregistre?.(f);
    } catch (e) {
      setErreur(e instanceof Error ? e.message : String(e));
    } finally {
      setEnvoi(false);
    }
  };

  const remettreModele = async () => {
    setErreur('');
    try {
      const m = await modeleFichier(appel, agent, cle);
      if (m) setTexte(m);
    } catch (e) {
      setErreur(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Carte>
      <Text style={[styles.titre, { color: c.texte }]}>
        {ICONES_FICHIERS[cle]} {fichier?.titre ?? '…'}
      </Text>
      <View style={styles.rangee}>
        {MODES.map(([m, libelle]) => (
          <Puce key={m} libelle={t(libelle)} choisie={mode === m} onPress={() => setMode(m)} />
        ))}
      </View>
      {fichier?.modele ? (
        <Pressable accessibilityRole="button" onPress={() => void remettreModele()}>
          <Text style={[styles.lienOr, { color: c.accentTexte }]}>✦ {t('agents.remettreModele')}</Text>
        </Pressable>
      ) : null}
      {fichier === null && !erreur ? (
        <Text style={[styles.doux, { color: c.texteDiscret }]}>{t('agents.chargementCourt')}</Text>
      ) : mode === 'apercu' ? (
        <View style={[styles.apercu, { backgroundColor: c.barre, borderColor: c.bordure }]}>
          <Text style={[styles.texte, { color: texte.trim() ? c.texte : c.texteDiscret }]}>{texte.trim() ? texte : t('agents.rienEcrit')}</Text>
        </View>
      ) : (
        <Champ
          multiligne
          value={texte}
          onChangeText={setTexte}
          placeholder={exempleFichier(cle)}
          accessibilityLabel={fichier?.titre}
          spellCheck={mode === 'ecrire'}
          autoCorrect={mode === 'ecrire'}
          style={mode === 'brut' ? styles.brut : undefined}
        />
      )}
      <Text style={[styles.doux, { color: c.texteDiscret }]}>
        {quand(fichier?.modifieLe ?? null)} · {texte.trim().length} / {fichier?.limite ?? '…'} {t('agents.caracteres')}
        {fichier?.fichier ? ` · ${fichier.fichier}` : ''}
      </Text>
      <MessageErreur texte={erreur} />
      <View style={styles.rangee}>
        <BoutonLigne libelle={t('commun.annuler')} actif={modifie && !envoi} onPress={() => setTexte(fichier?.contenu ?? '')} />
        <View style={styles.espace}>
          <BoutonOr libelle={t('agents.enregistrer')} actif={modifie} enCours={envoi} onPress={() => void enregistrer()} />
        </View>
      </View>
    </Carte>
  );
}

export function MemoireAgent({ agent, cle, enregistre }: { agent: string; cle: 'utilisateur' | 'memoire'; enregistre?(f: Fichier): void }) {
  const c = usePalette();
  const appel = useAppel();
  const [fichier, setFichier] = useState<Fichier | null>(null);
  const [entrees, setEntrees] = useState<string[]>([]);
  const [erreur, setErreur] = useState('');
  const [envoi, setEnvoi] = useState(false);

  useEffect(() => {
    let vivant = true;
    chargerFichier(appel, agent, cle).then(
      (f) => {
        if (!vivant) return;
        setFichier(f);
        setEntrees(decouperMemoire(f.contenu));
      },
      (e: unknown) => vivant && setErreur(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      vivant = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agent, cle]);

  const total = joindreMemoire(entrees).length;
  const limite = fichier?.limite ?? 0;
  const modifie = fichier !== null && joindreMemoire(entrees) !== joindreMemoire(decouperMemoire(fichier.contenu));

  const enregistrer = async () => {
    setEnvoi(true);
    setErreur('');
    try {
      const f = await ecrireFichier(appel, agent, cle, joindreMemoire(entrees));
      setFichier(f);
      setEntrees(decouperMemoire(f.contenu));
      enregistre?.(f);
    } catch (e) {
      setErreur(e instanceof Error ? e.message : String(e));
    } finally {
      setEnvoi(false);
    }
  };

  return (
    <Carte>
      <Text style={[styles.titre, { color: c.texte }]}>
        {ICONES_FICHIERS[cle]} {fichier?.titre ?? '…'}
      </Text>
      <Text style={[styles.doux, { color: c.texteDiscret }]}>{aideFichier(cle)}</Text>
      {fichier === null && !erreur ? <Text style={[styles.doux, { color: c.texteDiscret }]}>{t('agents.chargementCourt')}</Text> : null}
      {fichier !== null && entrees.length === 0 ? <Text style={[styles.doux, { color: c.texteDiscret }]}>{t('agents.memoireVide')}</Text> : null}
      {entrees.map((e, i) => (
        <View key={i} style={styles.souvenir}>
          <View style={styles.espace}>
            <Champ
              multiligne
              value={e}
              accessibilityLabel={t('agents.souvenir').replace('{n}', String(i + 1))}
              placeholder={exempleFichier(cle)}
              onChangeText={(v) => setEntrees((liste) => liste.map((x, j) => (j === i ? v : x)))}
              style={styles.zoneCourte}
            />
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('agents.retirer')}
            onPress={() => setEntrees((liste) => liste.filter((_, j) => j !== i))}
            hitSlop={8}
            style={styles.retirer}
          >
            <Text style={[styles.croix, { color: c.texteDiscret }]}>✕</Text>
          </Pressable>
        </View>
      ))}
      <View style={styles.rangee}>
        <BoutonLigne libelle={`+ ${t('agents.ajouter')}`} onPress={() => setEntrees((l) => [...l, ''])} />
      </View>
      <Text style={[styles.doux, { color: total > limite && limite > 0 ? c.danger : c.texteDiscret }]}>
        {total} / {limite || '…'} {t('agents.caracteres')}
        {fichier?.fichier ? ` · ${fichier.fichier}` : ''}
      </Text>
      <MessageErreur texte={erreur} />
      <View style={styles.rangee}>
        <BoutonLigne libelle={t('commun.annuler')} actif={modifie && !envoi} onPress={() => setEntrees(decouperMemoire(fichier?.contenu ?? ''))} />
        <View style={styles.espace}>
          <BoutonOr
            libelle={t('agents.enregistrer')}
            actif={modifie && !(limite > 0 && total > limite)}
            enCours={envoi}
            onPress={() => void enregistrer()}
          />
        </View>
      </View>
    </Carte>
  );
}

const styles = StyleSheet.create({
  titre: { fontFamily: famille.texteGras, fontSize: 15 },
  rangee: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  espace: { flex: 1 },
  lienOr: { fontFamily: famille.texteFort, fontSize: 13 },
  doux: { fontFamily: famille.texte, fontSize: 12.5, lineHeight: 18 },
  apercu: { borderRadius: 14, borderWidth: 1, padding: 14, minHeight: 160 },
  texte: { fontFamily: famille.texte, fontSize: 14.5, lineHeight: 21 },
  brut: { fontFamily: 'monospace', fontSize: 13 },
  souvenir: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  zoneCourte: { minHeight: 64 },
  retirer: { paddingTop: 14 },
  croix: { fontSize: 16 },
});
