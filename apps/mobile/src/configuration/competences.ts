/**
 * Compétences : la page Compétences de Mbiling Web (SkillsPage, SkillEditorDialog,
 * skill-hub-installed) — compétences installées (activer, chercher, filtrer par catégorie,
 * créer, modifier SKILL.md), ensembles d'outils, et catalogue (sources connectées, compétences
 * à la une, recherche, fiche, analyse de sécurité, installation, mise à jour).
 */
import { t } from '@/i18n';

import { corpsJson, demander, liste, nombre, objet, seg, texte, textes, type AppelCellule } from './api';

export type Competence = { nom: string; description: string; categorie: string; active: boolean };

export type EnsembleOutils = {
  nom: string;
  libelle: string;
  description: string;
  active: boolean;
  configure: boolean;
  outils: string[];
};

export type ResultatCatalogue = {
  nom: string;
  description: string;
  source: string;
  identifiant: string;
  confiance: string;
  depot: string;
  etiquettes: string[];
};

export type SourceCatalogue = { id: string; libelle: string; limite: boolean; disponible: boolean | null };

export type Installees = Record<string, { nom: string; confiance: string; verdict: string }>;

export type Accueil = { sources: SourceCatalogue[]; une: ResultatCatalogue[]; installees: Installees };

export type Recherche = {
  resultats: ResultatCatalogue[];
  parSource: Record<string, number>;
  horsDelai: string[];
  installees: Installees;
};

export type Apercu = ResultatCatalogue & { contenu: string; fichiers: string[] };

export type Constat = { gravite: string; categorie: string; fichier: string; ligne: number; description: string };

export type Analyse = {
  verdict: string;
  politique: 'allow' | 'ask' | 'block' | string;
  raison: string;
  confiance: string;
  constats: Constat[];
  parGravite: Record<string, number>;
};

// --- Lecture ---------------------------------------------------------------------------------

export function lireCompetences(corps: unknown): Competence[] {
  return liste(corps)
    .map(objet)
    .filter((s) => texte(s.name))
    .map((s) => ({ nom: texte(s.name), description: texte(s.description), categorie: texte(s.category), active: s.enabled === true }));
}

export function lireEnsembles(corps: unknown): EnsembleOutils[] {
  return liste(corps)
    .map(objet)
    .filter((e) => texte(e.name))
    .map((e) => ({
      nom: texte(e.name),
      libelle: texte(e.label).trim() || texte(e.name),
      description: texte(e.description),
      active: e.enabled === true,
      configure: e.configured === true,
      outils: textes(e.tools),
    }));
}

function lireResultat(brut: unknown): ResultatCatalogue {
  const r = objet(brut);
  return {
    nom: texte(r.name),
    description: texte(r.description),
    source: texte(r.source),
    identifiant: texte(r.identifier),
    confiance: texte(r.trust_level),
    depot: texte(r.repo),
    etiquettes: textes(r.tags),
  };
}

function lireInstallees(brut: unknown): Installees {
  const sortie: Installees = {};
  for (const [cle, v] of Object.entries(objet(brut))) {
    const e = objet(v);
    sortie[cle] = { nom: texte(e.name), confiance: texte(e.trust_level), verdict: texte(e.scan_verdict) };
  }
  return sortie;
}

export function lireAccueil(corps: unknown): Accueil {
  const r = objet(corps);
  return {
    sources: liste(r.sources)
      .map(objet)
      .filter((s) => texte(s.id))
      .map((s) => ({
        id: texte(s.id),
        libelle: texte(s.label) || texte(s.id),
        limite: s.rate_limited === true,
        disponible: typeof s.available === 'boolean' ? s.available : null,
      })),
    une: liste(r.featured).map(lireResultat).filter((x) => x.identifiant),
    installees: lireInstallees(r.installed),
  };
}

export function lireRecherche(corps: unknown): Recherche {
  const r = objet(corps);
  const parSource: Record<string, number> = {};
  for (const [k, v] of Object.entries(objet(r.source_counts))) parSource[k] = nombre(v);
  return {
    resultats: liste(r.results).map(lireResultat).filter((x) => x.identifiant),
    parSource,
    horsDelai: textes(r.timed_out),
    installees: lireInstallees(r.installed),
  };
}

export function lireApercu(corps: unknown): Apercu {
  const r = objet(corps);
  return { ...lireResultat(r), contenu: texte(r.skill_md), fichiers: textes(r.files) };
}

export function lireAnalyse(corps: unknown): Analyse {
  const r = objet(corps);
  const parGravite: Record<string, number> = {};
  for (const [k, v] of Object.entries(objet(r.severity_counts))) parGravite[k] = nombre(v);
  return {
    verdict: texte(r.verdict),
    politique: texte(r.policy),
    raison: texte(r.policy_reason),
    confiance: texte(r.trust_level),
    constats: liste(r.findings)
      .map(objet)
      .map((f) => ({
        gravite: texte(f.severity),
        categorie: texte(f.category),
        fichier: texte(f.file),
        ligne: nombre(f.line),
        description: texte(f.description),
      })),
    parGravite,
  };
}

// --- Filtres et compteurs --------------------------------------------------------------------

/** « 12/15 » : compétences activées sur le total. */
export function compteurCompetences(competences: readonly Competence[]): { actives: number; total: number } {
  return { actives: competences.filter((c) => c.active).length, total: competences.length };
}

const LIBELLES_CATEGORIES: Record<string, string> = {
  mlops: 'MLOps',
  'mlops/cloud': 'MLOps / Cloud',
  'mlops/evaluation': 'MLOps / Évaluation',
  'mlops/inference': 'MLOps / Inférence',
  'mlops/models': 'MLOps / Modèles',
  'mlops/training': 'MLOps / Entraînement',
  'mlops/vector-databases': 'MLOps / Bases vectorielles',
  mcp: 'MCP',
  'red-teaming': 'Red Teaming',
  ocr: 'OCR',
  p5js: 'p5.js',
  ai: 'IA',
  ux: 'UX',
  ui: 'UI',
};

export const SANS_CATEGORIE = '__none__';

export function nomCategorie(brute: string | null | undefined): string {
  if (!brute || brute === SANS_CATEGORIE) return t('configuration.competences.general');
  if (LIBELLES_CATEGORIES[brute]) return LIBELLES_CATEGORIES[brute];
  return brute
    .split(/[-_/]/)
    .map((m) => m.charAt(0).toUpperCase() + m.slice(1))
    .join(' ');
}

/** Catégories et leur nombre de compétences ; « Général » (sans catégorie) d'abord. */
export function categories(competences: readonly Competence[]): { cle: string; nom: string; nombre: number }[] {
  const n = new Map<string, number>();
  for (const c of competences) {
    const cle = c.categorie || SANS_CATEGORIE;
    n.set(cle, (n.get(cle) || 0) + 1);
  }
  return [...n.entries()]
    .sort((a, b) => (a[0] === SANS_CATEGORIE ? -1 : b[0] === SANS_CATEGORIE ? 1 : a[0].localeCompare(b[0])))
    .map(([cle, nombre]) => ({ cle, nom: nomCategorie(cle), nombre }));
}

/** La liste affichée : recherche (nom, description, catégorie) sinon la catégorie choisie, triée par nom. */
export function competencesAffichees(competences: readonly Competence[], recherche: string, categorie: string | null): Competence[] {
  const q = recherche.toLowerCase();
  if (recherche.trim()) {
    return competences.filter(
      (c) => c.nom.toLowerCase().includes(q) || c.description.toLowerCase().includes(q) || c.categorie.toLowerCase().includes(q),
    );
  }
  const filtrees = !categorie
    ? [...competences]
    : competences.filter((c) => (categorie === SANS_CATEGORIE ? !c.categorie : c.categorie === categorie));
  return filtrees.sort((a, b) => a.nom.localeCompare(b.nom));
}

export function ensemblesAffiches(ensembles: readonly EnsembleOutils[], recherche: string): EnsembleOutils[] {
  const q = recherche.toLowerCase();
  return ensembles.filter(
    (e) => !recherche || e.nom.toLowerCase().includes(q) || e.libelle.toLowerCase().includes(q) || e.description.toLowerCase().includes(q),
  );
}

/** Identifiant d'installation d'une compétence du catalogue (ClawHub : préfixe `clawhub/`). */
export function identifiantInstallation(r: Pick<ResultatCatalogue, 'identifiant' | 'nom' | 'source'>): string | null {
  const id = r.identifiant;
  if (!id) return r.source === 'built-in' ? null : r.source === 'optional' ? `official/${r.nom}` : r.nom;
  return r.source.toLowerCase() === 'clawhub' && !id.startsWith('clawhub/') ? `clawhub/${id}` : id;
}

export function estInstallee(installees: Installees, r: Pick<ResultatCatalogue, 'identifiant' | 'nom' | 'source'>): boolean {
  return Boolean(installees[r.identifiant] ?? installees[identifiantInstallation(r) ?? r.identifiant]);
}

export type Ton = 'succes' | 'secondaire' | 'alerte' | 'danger' | 'contour';

export function niveauConfiance(niveau: string): { ton: Ton; libelle: string } {
  switch (niveau) {
    case 'trusted':
      return { ton: 'succes', libelle: t('configuration.catalogue.confiance') };
    case 'builtin':
      return { ton: 'secondaire', libelle: t('configuration.catalogue.integree') };
    case 'community':
      return { ton: 'alerte', libelle: t('configuration.catalogue.communaute') };
    default:
      return { ton: 'contour', libelle: niveau || t('configuration.catalogue.inconnue') };
  }
}

export function verdictAnalyse(verdict: string): { ton: Ton; libelle: string } {
  switch (verdict) {
    case 'safe':
      return { ton: 'succes', libelle: t('configuration.analyse.sure') };
    case 'caution':
      return { ton: 'alerte', libelle: t('configuration.analyse.prudence') };
    case 'dangerous':
      return { ton: 'danger', libelle: t('configuration.analyse.dangereuse') };
    default:
      return { ton: 'alerte', libelle: verdict };
  }
}

export function politiqueAnalyse(p: string): { ton: Ton; libelle: string } {
  if (p === 'allow') return { ton: 'succes', libelle: t('configuration.analyse.autorisee') };
  if (p === 'ask') return { ton: 'alerte', libelle: t('configuration.analyse.confirmation') };
  return { ton: 'danger', libelle: t('configuration.analyse.bloquee') };
}

export const GRAVITES = ['critical', 'high', 'medium', 'low'] as const;

export function graviteAnalyse(g: string): { ton: Ton; libelle: string } {
  if (g === 'critical') return { ton: 'danger', libelle: t('configuration.analyse.critique') };
  if (g === 'high') return { ton: 'danger', libelle: t('configuration.analyse.elevee') };
  if (g === 'medium') return { ton: 'alerte', libelle: t('configuration.analyse.moyenne') };
  if (g === 'low') return { ton: 'secondaire', libelle: t('configuration.analyse.faible') };
  return { ton: 'contour', libelle: g };
}

/** Modèle de SKILL.md proposé pour une nouvelle compétence (le même que le site). */
export const MODELE_SKILL_MD = `---
name: my-skill
description: En une ligne, quand utiliser cette compétence.
---

# Ma compétence

Étapes numérotées, commandes exactes et pièges à éviter.
`;

/** Vérification avant l'enregistrement de l'éditeur : message d'erreur, ou null. */
export function verifierEditeur(creation: boolean, nom: string, contenu: string): string | null {
  if (creation && !nom.trim()) return t('configuration.editeur.nomRequis');
  if (!contenu.trim()) return t('configuration.editeur.contenuVide');
  return null;
}

// --- Réseau ----------------------------------------------------------------------------------

export async function chargerCompetences(appel: AppelCellule): Promise<Competence[]> {
  return lireCompetences(await demander(appel, '/api/skills'));
}

export async function chargerEnsembles(appel: AppelCellule): Promise<EnsembleOutils[]> {
  return lireEnsembles(await demander(appel, '/api/tools/toolsets'));
}

export async function basculerCompetence(appel: AppelCellule, nom: string, active: boolean): Promise<void> {
  await demander(appel, '/api/skills/toggle', corpsJson('PUT', { name: nom, enabled: active }));
}

export async function lireContenu(appel: AppelCellule, nom: string): Promise<string> {
  return texte(objet(await demander(appel, `/api/skills/content?name=${seg(nom)}`)).content);
}

function verifierEcriture(r: unknown): void {
  const o = objet(r);
  if (o.success === false) throw new Error(texte(o.error) || texte(o.message) || t('configuration.editeur.echec'));
}

export async function creerCompetence(appel: AppelCellule, nom: string, contenu: string, categorie: string): Promise<void> {
  const corps = { name: nom.trim(), content: contenu, ...(categorie.trim() ? { category: categorie.trim() } : {}) };
  verifierEcriture(await demander(appel, '/api/skills', corpsJson('POST', corps)));
}

export async function modifierCompetence(appel: AppelCellule, nom: string, contenu: string): Promise<void> {
  verifierEcriture(await demander(appel, '/api/skills/content', corpsJson('PUT', { name: nom, content: contenu })));
}

export async function chargerAccueilCatalogue(appel: AppelCellule): Promise<Accueil> {
  return lireAccueil(await demander(appel, '/api/skills/hub/sources'));
}

export async function chercherCatalogue(appel: AppelCellule, requete: string): Promise<Recherche> {
  return lireRecherche(await demander(appel, `/api/skills/hub/search?q=${seg(requete.trim())}&source=all&limit=20`));
}

export async function apercuCatalogue(appel: AppelCellule, identifiant: string): Promise<Apercu> {
  return lireApercu(await demander(appel, `/api/skills/hub/preview?identifier=${seg(identifiant)}`));
}

export async function analyserCatalogue(appel: AppelCellule, identifiant: string): Promise<Analyse> {
  return lireAnalyse(await demander(appel, `/api/skills/hub/scan?identifier=${seg(identifiant)}`));
}

/** Lance l'installation ; renvoie le nom de l'action à suivre. */
export async function installerDepuisCatalogue(appel: AppelCellule, identifiant: string): Promise<string> {
  return texte(objet(await demander(appel, '/api/skills/hub/install', corpsJson('POST', { identifier: identifiant }))).name);
}

export async function mettreAJourCatalogue(appel: AppelCellule): Promise<string> {
  return texte(objet(await demander(appel, '/api/skills/hub/update', corpsJson('POST', {}))).name);
}
