import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';

import { useGestionSession } from '@/auth/SessionContexte';
import { t, type CleTexte } from '@/i18n';
import { changerReglages, envoyerEssai, lireReglages, type ReglagesNotifications } from '@/notifications/inscription';
import { useNotifications } from '@/notifications/NotificationsContexte';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

const TYPES: { cle: keyof ReglagesNotifications['types']; libelle: CleTexte }[] = [
  { cle: 'approbations', libelle: 'reglages.notifApprobations' },
  { cle: 'fin', libelle: 'reglages.notifFin' },
  { cle: 'echec', libelle: 'reglages.notifEchec' },
];

const HEURE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Réglages des notifications de ce téléphone, gardés par la cellule. */
export function SectionNotifications() {
  const c = usePalette();
  const gestion = useGestionSession();
  const { inscription } = useNotifications();
  const [reglages, setReglages] = useState<ReglagesNotifications | null>(null);
  const [heures, setHeures] = useState({ debut: '22:00', fin: '07:00' });
  const [message, setMessage] = useState<string | null>(null);
  const appel = (chemin: string, init?: RequestInit) => gestion.appel(chemin, init);

  useEffect(() => {
    if (inscription !== 'inscrit') return;
    let annule = false;
    lireReglages((chemin, init) => gestion.appel(chemin, init))
      .then((r) => {
        if (annule || !r) return;
        setReglages(r);
        setHeures({ debut: r.calme.debut, fin: r.calme.fin });
      })
      .catch(() => undefined);
    return () => {
      annule = true;
    };
  }, [inscription, gestion]);

  const changer = async (partiel: Partial<ReglagesNotifications>) => {
    const nouveaux = await changerReglages(appel, partiel).catch(() => null);
    if (nouveaux) setReglages(nouveaux);
  };

  const validerHeures = () => {
    if (!reglages || !HEURE.test(heures.debut) || !HEURE.test(heures.fin)) {
      if (reglages) setHeures({ debut: reglages.calme.debut, fin: reglages.calme.fin });
      return;
    }
    void changer({ calme: { ...reglages.calme, ...heures } });
  };

  if (inscription !== 'inscrit' || !reglages) {
    const texte =
      inscription === 'refuse' ? t('reglages.notifRefusees') : inscription === 'en_cours' ? '…' : t('reglages.notifIndisponibles');
    return (
      <View style={[styles.carte, { backgroundColor: c.surface, borderColor: c.bordure }]}>
        <Text style={[styles.aide, { color: c.texteDiscret }]}>{texte}</Text>
      </View>
    );
  }

  return (
    <View style={[styles.carte, { backgroundColor: c.surface, borderColor: c.bordure }]}>
      {TYPES.map(({ cle, libelle }) => (
        <View key={cle} style={styles.ligne}>
          <Text style={[styles.libelle, { color: c.texte }]}>{t(libelle)}</Text>
          <Switch
            {...({ activeThumbColor: '#FFFFFF' } as object)}
            accessibilityLabel={t(libelle)}
            value={reglages.types[cle]}
            onValueChange={(v) => {
              void changer({ types: { ...reglages.types, [cle]: v } });
            }}
            trackColor={{ true: c.accent, false: c.bordure }}
          />
        </View>
      ))}

      <View style={[styles.separateur, { backgroundColor: c.bordure }]} />
      <View style={styles.ligne}>
        <View style={styles.colonne}>
          <Text style={[styles.libelle, { color: c.texte }]}>{t('reglages.heuresCalmes')}</Text>
          <Text style={[styles.aide, { color: c.texteDiscret }]}>{t('reglages.heuresCalmesAide')}</Text>
        </View>
        <Switch
          {...({ activeThumbColor: '#FFFFFF' } as object)}
          accessibilityLabel={t('reglages.heuresCalmes')}
          value={reglages.calme.actif}
          onValueChange={(v) => {
            void changer({ calme: { ...reglages.calme, actif: v } });
          }}
          trackColor={{ true: c.accent, false: c.bordure }}
        />
      </View>
      {reglages.calme.actif ? (
        <View style={styles.heures}>
          <Text style={[styles.aide, { color: c.texteDiscret }]}>{t('reglages.de')}</Text>
          <TextInput
            value={heures.debut}
            onChangeText={(debut) => setHeures((h) => ({ ...h, debut }))}
            onEndEditing={validerHeures}
            keyboardType="numbers-and-punctuation"
            maxLength={5}
            accessibilityLabel={`${t('reglages.heuresCalmes')} ${t('reglages.de')}`}
            style={[styles.heure, { color: c.texte, borderColor: c.bordure }]}
          />
          <Text style={[styles.aide, { color: c.texteDiscret }]}>{t('reglages.a')}</Text>
          <TextInput
            value={heures.fin}
            onChangeText={(fin) => setHeures((h) => ({ ...h, fin }))}
            onEndEditing={validerHeures}
            keyboardType="numbers-and-punctuation"
            maxLength={5}
            accessibilityLabel={`${t('reglages.heuresCalmes')} ${t('reglages.a')}`}
            style={[styles.heure, { color: c.texte, borderColor: c.bordure }]}
          />
        </View>
      ) : null}

      <View style={[styles.separateur, { backgroundColor: c.bordure }]} />
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          void envoyerEssai(appel)
            .then((ok) => setMessage(ok ? t('reglages.essaiEnvoye') : t('reglages.notifIndisponibles')))
            .catch(() => setMessage(t('reglages.notifIndisponibles')));
        }}
        style={styles.lien}
      >
        <Text style={[styles.lienTexte, { color: c.accentTexte }]}>{t('reglages.essai')}</Text>
      </Pressable>
      {message ? <Text style={[styles.aide, { color: c.texteDiscret }]}>{message}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  carte: { borderWidth: 1, borderRadius: 18, padding: 16, gap: 12 },
  ligne: { flexDirection: 'row', alignItems: 'center', gap: 12, justifyContent: 'space-between' },
  colonne: { flex: 1, gap: 4 },
  libelle: { fontFamily: famille.texteFort, fontSize: 15, flexShrink: 1 },
  aide: { fontFamily: famille.texte, fontSize: 13, lineHeight: 18 },
  separateur: { height: 1 },
  heures: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  heure: { width: 72, height: 44, borderWidth: 1, borderRadius: 12, textAlign: 'center', fontFamily: famille.texteFort, fontSize: 15 },
  lien: { minHeight: 44, justifyContent: 'center' },
  lienTexte: { fontFamily: famille.texteFort, fontSize: 15 },
});
