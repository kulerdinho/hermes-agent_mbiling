import { router, useFocusEffect, type Href } from 'expo-router';
import { useCallback, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useGestionSession } from '@/auth/SessionContexte';
import { chargerResume, RESUME_VIDE, textesResume, type ResumeConfiguration } from '@/configuration/resume';
import { t, type CleTexte } from '@/i18n';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

import { IconeBulle, IconeChevron, IconeEclair, IconeLien, IconeModele } from './Icones';

/**
 * Groupe « Configuration » des réglages (maquette Profil) : Modèles, Compétences, Connecteurs
 * MCP, Messageries, avec la valeur actuelle de chacun lue sur la cellule.
 */
export function SectionConfiguration() {
  const c = usePalette();
  const gestion = useGestionSession();
  const [resume, setResume] = useState<ResumeConfiguration>(RESUME_VIDE);

  useFocusEffect(
    useCallback(() => {
      let annule = false;
      chargerResume((ch, init) => gestion.appel(ch, init)).then((r) => !annule && setResume(r));
      return () => {
        annule = true;
      };
    }, [gestion]),
  );

  const textes = textesResume(resume);
  const lignes: { cle: CleTexte; route: string; valeur: string; icone: ReactNode; succes?: boolean }[] = [
    { cle: 'configuration.modeles.titre', route: '/configuration/modeles', valeur: textes.modele, icone: <IconeModele couleur={c.accentTexte} taille={17} /> },
    { cle: 'configuration.competences.titre', route: '/configuration/competences', valeur: textes.competences, icone: <IconeEclair couleur={c.accentTexte} taille={17} /> },
    { cle: 'configuration.mcp.titre', route: '/configuration/mcp', valeur: textes.connecteurs, icone: <IconeLien couleur={c.accentTexte} taille={17} /> },
    { cle: 'configuration.messageries.titre', route: '/configuration/messageries', valeur: textes.messageries, icone: <IconeBulle couleur={c.accentTexte} taille={17} />, succes: true },
  ];

  return (
    <View style={[styles.carte, { backgroundColor: c.surface, borderColor: c.bordure }]}>
      {lignes.map((l, i) => (
        <Pressable
          key={l.route}
          accessibilityRole="button"
          accessibilityLabel={`${t(l.cle)}${l.valeur ? `, ${l.valeur}` : ''}`}
          onPress={() => router.push(l.route as Href)}
          style={({ pressed }) => [styles.ligne, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.bordure }, pressed && { opacity: 0.7 }]}>
          <View style={[styles.tuile, { backgroundColor: c.surfaceHaute }]}>{l.icone}</View>
          <Text style={[styles.libelle, { color: c.texte }]}>{t(l.cle)}</Text>
          <Text numberOfLines={1} style={[styles.valeur, { color: l.succes && l.valeur ? c.succes : c.texteDiscret }]}>
            {l.valeur}
          </Text>
          <IconeChevron couleur={c.texteDiscret} taille={16} />
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  carte: { borderWidth: 1, borderRadius: 18, overflow: 'hidden' },
  ligne: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14 },
  tuile: { width: 30, height: 30, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  libelle: { fontFamily: famille.texteFort, fontSize: 15 },
  valeur: { flex: 1, textAlign: 'right', fontFamily: famille.texte, fontSize: 13 },
});
