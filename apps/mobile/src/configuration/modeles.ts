/**
 * Écran « Modèles » de la configuration : la même logique que la page Modèles de Mbiling Web
 * (ModelsPage, ModelPickerDialog, aux-tasks, model-picker-current) — modèle principal, tâches
 * auxiliaires, mélange d'agents, utilisation par modèle. La liste des fournisseurs et des modèles
 * vient toujours de la cellule (`/api/model/options`) : rien n'est écrit en dur.
 */
import { t, type CleTexte } from '@/i18n';

import { corpsJson, demander, liste, nombre, objet, texte, textes, type AppelCellule } from './api';
import { classer, requeteTrouveSeulementFournisseur, texteRechercheModele } from './recherche';

// --- Types ----------------------------------------------------------------------------------

export type Fournisseur = {
  slug: string;
  nom: string;
  modeles: string[];
  total: number;
  actuel: boolean;
  avertissement: string;
};

export type OptionsModeles = { fournisseurs: Fournisseur[]; modele: string; fournisseur: string };

export type Affectation = { modele: string; fournisseur: string };

export type TacheAux = {
  tache: string;
  fournisseur: string;
  modele: string;
  libelle: string;
  aide: string;
  heriteDe: string | null;
  effectif: Affectation | null;
};

export type Auxiliaires = { taches: TacheAux[]; principal: Affectation };

export type LigneAux = { cle: string; libelle: string; aide: string; heriteDe?: string };

export type ReponseAffectation = { confirmationRequise: boolean; messageConfirmation: string; avis: string };

export type EmplacementMoa = { provider: string; model: string; enabled?: boolean; reasoning_effort?: string };

export type PresetMoa = {
  reference_models: EmplacementMoa[];
  aggregator: EmplacementMoa;
  reference_temperature: number;
  aggregator_temperature: number;
  reference_timeout: number | null;
  degraded_reference_policy: string;
  fanout?: string;
  enabled: boolean;
};

/** Configuration du mélange d'agents, renvoyée telle quelle au serveur à l'enregistrement. */
export type ConfigMoa = PresetMoa & {
  default_preset: string;
  active_preset: string;
  presets: Record<string, PresetMoa>;
};

export type UsageModele = {
  modele: string;
  fournisseur: string;
  entree: number;
  sortie: number;
  cache: number;
  raisonnement: number;
  cout: number;
  sessions: number;
  appelsApi: number;
  appelsOutils: number;
  dernierUsage: number;
  moyenneParSession: number;
  outils: boolean;
  vision: boolean;
  raisonne: boolean;
  contexte: number;
  sortieMax: number;
  famille: string;
};

export type Totaux = {
  modeles: number;
  entree: number;
  sortie: number;
  cout: number;
  sessions: number;
};

export type Utilisation = { modeles: UsageModele[]; totaux: Totaux };

// --- Lecture des réponses -------------------------------------------------------------------

export function lireOptions(corps: unknown): OptionsModeles {
  const r = objet(corps);
  const fournisseurs = liste(r.providers)
    .map(objet)
    .filter((p) => texte(p.slug))
    .map((p) => {
      const modeles = textes(p.models);
      return {
        slug: texte(p.slug),
        nom: texte(p.name) || texte(p.slug),
        modeles,
        total: typeof p.total_models === 'number' ? p.total_models : modeles.length,
        actuel: p.is_current === true,
        avertissement: texte(p.warning),
      };
    });
  return { fournisseurs, modele: texte(r.model), fournisseur: texte(r.provider) };
}

export function lireAuxiliaires(corps: unknown): Auxiliaires {
  const r = objet(corps);
  const principal = objet(r.main);
  const taches = liste(r.tasks)
    .map(objet)
    .filter((x) => texte(x.task))
    .map((x) => {
      const eff = objet(x.effective);
      return {
        tache: texte(x.task),
        fournisseur: texte(x.provider),
        modele: texte(x.model),
        libelle: texte(x.label),
        aide: texte(x.hint),
        heriteDe: texte(x.inherit_from) || null,
        effectif: x.effective ? { fournisseur: texte(eff.provider), modele: texte(eff.model) } : null,
      };
    });
  return { taches, principal: { fournisseur: texte(principal.provider), modele: texte(principal.model) } };
}

export function lireUtilisation(corps: unknown): Utilisation {
  const r = objet(corps);
  const tot = objet(r.totals);
  const modeles = liste(r.models)
    .map(objet)
    .filter((m) => texte(m.model))
    .map((m) => {
      const cap = objet(m.capabilities);
      return {
        modele: texte(m.model),
        fournisseur: texte(m.provider),
        entree: nombre(m.input_tokens),
        sortie: nombre(m.output_tokens),
        cache: nombre(m.cache_read_tokens),
        raisonnement: nombre(m.reasoning_tokens),
        cout: nombre(m.estimated_cost),
        sessions: nombre(m.sessions),
        appelsApi: nombre(m.api_calls),
        appelsOutils: nombre(m.tool_calls),
        dernierUsage: nombre(m.last_used_at),
        moyenneParSession: nombre(m.avg_tokens_per_session),
        outils: cap.supports_tools === true,
        vision: cap.supports_vision === true,
        raisonne: cap.supports_reasoning === true,
        contexte: nombre(cap.context_window),
        sortieMax: nombre(cap.max_output_tokens),
        famille: texte(cap.model_family),
      };
    });
  return {
    modeles,
    totaux: {
      modeles: nombre(tot.distinct_models),
      entree: nombre(tot.total_input),
      sortie: nombre(tot.total_output),
      cout: nombre(tot.total_estimated_cost),
      sessions: nombre(tot.total_sessions),
    },
  };
}

/** `dashboard.show_token_analytics` : les jetons et coûts ne sont montrés que s'il vaut `true`. */
export function jetonsVisibles(config: unknown): boolean {
  return objet(objet(config).dashboard).show_token_analytics === true;
}

export function lireReponseAffectation(corps: unknown): ReponseAffectation {
  const r = objet(corps);
  return {
    confirmationRequise: r.confirm_required === true,
    messageConfirmation: texte(r.confirm_message) || texte(r.warning) || t('configuration.modeles.coutEleve'),
    avis: texte(r.notice),
  };
}

// --- Tâches auxiliaires -----------------------------------------------------------------------

/** Tâches auxiliaires intégrées, dans l'ordre où la cellule les sert (`_AUX_TASK_SLOTS`). */
export const TACHES_AUX_INTEGREES = [
  'vision',
  'compression',
  'skills_hub',
  'approval',
  'mcp',
  'title_generation',
  'review',
  'voice_chat',
  'triage_specifier',
  'kanban_decomposer',
  'profile_describer',
  'curator',
] as const;

const cleAux = (tache: string, suffixe: 'nom' | 'aide') => `configuration.aux.${tache}.${suffixe}` as CleTexte;

/** Les lignes à afficher : les tâches intégrées, puis celles déclarées par les extensions. */
export function lignesAux(taches: readonly TacheAux[] | null | undefined): LigneAux[] {
  const integrees = new Set<string>(TACHES_AUX_INTEGREES);
  const base: LigneAux[] = TACHES_AUX_INTEGREES.map((cle) => ({ cle, libelle: t(cleAux(cle, 'nom')), aide: t(cleAux(cle, 'aide')) }));
  const extra = (taches ?? [])
    .filter((x) => !integrees.has(x.tache))
    .map((x) => ({ cle: x.tache, libelle: x.libelle || x.tache, aide: x.aide, ...(x.heriteDe ? { heriteDe: x.heriteDe } : {}) }));
  return [...base, ...extra];
}

export function libelleAux(taches: readonly TacheAux[] | null | undefined, cle: string): string {
  return lignesAux(taches).find((l) => l.cle === cle)?.libelle ?? cle;
}

const estAuto = (fournisseur: string | undefined) => !fournisseur || fournisseur === 'auto';

/** « 2 personnalisées · 10 en auto » ou « 12 tâches · toutes en auto ». */
export function resumeAux(aux: Auxiliaires | null): string {
  const total = lignesAux(aux?.taches).length;
  const perso = aux?.taches.filter((a) => !estAuto(a.fournisseur)).length ?? 0;
  if (perso > 0) {
    return t(perso > 1 ? 'configuration.modeles.auxPersoPluriel' : 'configuration.modeles.auxPerso')
      .replace('{n}', String(perso))
      .replace('{auto}', String(total - perso));
  }
  return t('configuration.modeles.auxToutAuto').replace('{n}', String(total));
}

/** Ce qu'une tâche utilise vraiment, et si elle peut « suivre » la tâche dont elle hérite. */
export function routeAux(aux: Auxiliaires | null, ligne: LigneAux): { texte: string; auto: boolean; peutSuivre: boolean } {
  const actuelle = aux?.taches.find((a) => a.tache === ligne.cle);
  const auto = !actuelle || estAuto(actuelle.fournisseur);
  const parDefaut = t('configuration.modeles.defautFournisseur');
  const modelePrincipal = t('configuration.modeles.autoPrincipal');
  const eff = actuelle?.effectif;
  const effectif = eff?.fournisseur && eff.fournisseur !== 'auto' ? `${eff.fournisseur} · ${eff.modele || parDefaut}` : modelePrincipal;
  const texteRoute =
    auto && ligne.heriteDe
      ? `${t('configuration.modeles.herite').replace('{tache}', libelleAux(aux?.taches, ligne.heriteDe))} · ${effectif}`
      : auto
        ? modelePrincipal
        : `${actuelle?.fournisseur} · ${actuelle?.modele || parDefaut}`;
  return { texte: texteRoute, auto, peutSuivre: !!ligne.heriteDe && !auto };
}

// --- Choix du modèle -------------------------------------------------------------------------

/** Pour une tâche auxiliaire : « auto » si rien n'est épinglé. */
export function affectationVersActuel(a: { modele?: string; fournisseur?: string } | null | undefined): Affectation {
  const fournisseur = (a?.fournisseur ?? '').trim();
  if (!fournisseur || fournisseur.toLowerCase() === 'auto') return { modele: '', fournisseur: 'auto' };
  return { modele: (a?.modele ?? '').trim(), fournisseur };
}

/** Le modèle « actuel » du choix : celui de l'emplacement s'il est donné, sinon le principal. */
export function actuelDuChoix(options: OptionsModeles | null, emplacement?: Affectation | null): Affectation {
  if (emplacement) return { modele: emplacement.modele, fournisseur: emplacement.fournisseur };
  return { modele: options?.modele ?? '', fournisseur: options?.fournisseur ?? '' };
}

export const estAutoActuel = (a: Affectation) => estAuto(a.fournisseur.trim().toLowerCase());

export function libelleActuel(a: Affectation): string {
  if (estAutoActuel(a)) return t('configuration.modeles.autoPrincipal');
  const modele = a.modele.trim() || t('configuration.modeles.inconnu');
  return a.fournisseur.trim() ? `${modele} · ${a.fournisseur.trim()}` : modele;
}

export function fournisseurInitial(fournisseurs: readonly Fournisseur[], actuel: string): string {
  const slug = actuel.trim();
  if (slug && slug.toLowerCase() !== 'auto') {
    const trouve = fournisseurs.find((f) => f.slug === slug);
    if (trouve) return trouve.slug;
  }
  return (fournisseurs.find((f) => f.actuel) ?? fournisseurs[0])?.slug ?? '';
}

/** Fournisseurs filtrés ; sans recherche, ceux qui ont des modèles d'abord. */
export function filtrerFournisseurs(fournisseurs: readonly Fournisseur[], requete: string): Fournisseur[] {
  const q = requete.trim();
  const classes = classer(fournisseurs, q, (f) => `${f.nom} ${f.slug} ${f.modeles.join(' ')}`);
  if (q) return classes;
  return [...classes.filter((f) => f.modeles.length > 0), ...classes.filter((f) => f.modeles.length === 0)];
}

export function filtrerModeles(fournisseur: Fournisseur | null, requete: string): string[] {
  const modeles = fournisseur?.modeles ?? [];
  const q = requete.trim();
  const seulFournisseur = requeteTrouveSeulementFournisseur(fournisseur && { nom: fournisseur.nom, slug: fournisseur.slug }, modeles, q);
  return classer(modeles, seulFournisseur ? '' : q, texteRechercheModele);
}

// --- Mélange d'agents (brouillon modifié localement, enregistré d'un coup) --------------------

export function lireMoa(corps: unknown): ConfigMoa | null {
  const r = objet(corps);
  if (!r.presets || typeof r.presets !== 'object' || !r.aggregator) return null;
  return corps as ConfigMoa;
}

export const nomsPresets = (moa: ConfigMoa) => Object.keys(moa.presets || {});

export function presetInitial(moa: ConfigMoa): string {
  return moa.default_preset || nomsPresets(moa)[0] || 'default';
}

export function libelleEmplacement(e: EmplacementMoa): string {
  return `${e.provider || t('configuration.moa.sansFournisseur')} · ${e.model || t('configuration.moa.sansModele')}`;
}

const nomCourt = (modele: string) => {
  const i = modele.indexOf('/');
  return i > 0 ? modele.slice(i + 1) : modele;
};

/** « 3 modèles de référence · openrouter/claude… » */
export function resumeMoa(moa: ConfigMoa | null): string {
  if (!moa) return t('configuration.moa.nonCharge');
  const n = moa.reference_models?.length ?? 0;
  return `${t(n === 1 ? 'configuration.moa.reference' : 'configuration.moa.references').replace('{n}', String(n))} · ${moa.aggregator.provider}/${nomCourt(moa.aggregator.model)}`;
}

function changerPreset(moa: ConfigMoa, choisi: string, f: (p: PresetMoa) => PresetMoa): ConfigMoa {
  return { ...moa, presets: { ...moa.presets, [choisi]: f(moa.presets[choisi]) } };
}

export function ajouterPreset(moa: ConfigMoa, choisi: string, nom: string): { moa: ConfigMoa; choisi: string } | null {
  const n = nom.trim();
  if (!n || moa.presets[n]) return null;
  const base: PresetMoa = moa.presets[choisi] ?? {
    reference_models: moa.reference_models,
    aggregator: moa.aggregator,
    reference_temperature: moa.reference_temperature,
    aggregator_temperature: moa.aggregator_temperature,
    reference_timeout: moa.reference_timeout,
    degraded_reference_policy: moa.degraded_reference_policy,
    enabled: moa.enabled,
  };
  return {
    moa: {
      ...moa,
      default_preset: moa.default_preset || n,
      presets: { ...moa.presets, [n]: { ...base, reference_models: [...base.reference_models] } },
    },
    choisi: n,
  };
}

export function supprimerPreset(moa: ConfigMoa, choisi: string): { moa: ConfigMoa; choisi: string } | null {
  const noms = nomsPresets(moa);
  if (noms.length <= 1) return null;
  const suivant = noms.filter((n) => n !== choisi)[0];
  const presets = { ...moa.presets };
  delete presets[choisi];
  return {
    moa: {
      ...moa,
      presets,
      default_preset: moa.default_preset === choisi ? suivant : moa.default_preset,
      active_preset: moa.active_preset === choisi ? '' : moa.active_preset,
    },
    choisi: suivant,
  };
}

export const definirPresetParDefaut = (moa: ConfigMoa, choisi: string): ConfigMoa => ({ ...moa, default_preset: choisi });

export const basculerReference = (moa: ConfigMoa, choisi: string, i: number, actif: boolean) =>
  changerPreset(moa, choisi, (p) => ({ ...p, reference_models: p.reference_models.map((e, j) => (j === i ? { ...e, enabled: actif } : e)) }));

export const retirerReference = (moa: ConfigMoa, choisi: string, i: number) =>
  changerPreset(moa, choisi, (p) =>
    p.reference_models.length <= 1 ? p : { ...p, reference_models: p.reference_models.filter((_, j) => j !== i) },
  );

export const ajouterReference = (moa: ConfigMoa, choisi: string) =>
  changerPreset(moa, choisi, (p) => ({ ...p, reference_models: [...p.reference_models, { ...p.aggregator, enabled: true }] }));

export type CibleMoa = { type: 'reference'; index: number } | { type: 'agregateur' };

/** Applique un modèle choisi ; refuse le fournisseur « Mixture of Agents » lui-même (comme le site). */
export function choisirModeleMoa(
  moa: ConfigMoa,
  choisi: string,
  cible: CibleMoa,
  fournisseur: string,
  modele: string,
): { moa: ConfigMoa } | { erreur: string } {
  if ((fournisseur || '').toLowerCase() === 'moa') return { erreur: t('configuration.moa.pasMoa') };
  return {
    moa: changerPreset(moa, choisi, (p) =>
      cible.type === 'agregateur'
        ? { ...p, aggregator: { provider: fournisseur, model: modele } }
        : { ...p, reference_models: p.reference_models.map((e, j) => (j === cible.index ? { ...e, provider: fournisseur, model: modele } : e)) },
    ),
  };
}

// --- Mise en forme ---------------------------------------------------------------------------

export function formatJetons(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

export function formatCout(n: number): string {
  if (n >= 1) return `$${n.toFixed(2)}`;
  if (n >= 0.01) return `$${n.toFixed(3)}`;
  if (n > 0) return `$${n.toFixed(4)}`;
  return '$0';
}

/** Fournisseur d'une carte d'utilisation : le sien, sinon le préfixe du modèle (`anthropic/…`). */
export function fournisseurUsage(u: UsageModele): string {
  if (u.fournisseur) return u.fournisseur;
  const i = u.modele.indexOf('/');
  return i > 0 ? u.modele.slice(0, i) : '';
}

export { nomCourt as nomCourtModele };

/** Le modèle principal en une ligne : « openai-codex · gpt-5 », ou « (non défini) ». */
export function libellePrincipal(aux: Auxiliaires | null): string {
  const f = aux?.principal.fournisseur ?? '';
  const m = aux?.principal.modele ?? '';
  const nd = t('configuration.modeles.nonDefini');
  return `${f || nd}${f && m ? ' · ' : ''}${m || nd}`;
}

// --- Réseau ----------------------------------------------------------------------------------

export const PERIODES = [7, 30, 90] as const;

export async function chargerOptions(appel: AppelCellule, actualiser = false): Promise<OptionsModeles> {
  const qs = actualiser ? 'refresh=1&include_unconfigured=1' : 'include_unconfigured=1';
  return lireOptions(await demander(appel, `/api/model/options?${qs}`));
}

export async function chargerAuxiliaires(appel: AppelCellule): Promise<Auxiliaires> {
  return lireAuxiliaires(await demander(appel, '/api/model/auxiliary'));
}

export async function chargerUtilisation(appel: AppelCellule, jours: number): Promise<Utilisation> {
  return lireUtilisation(await demander(appel, `/api/analytics/models?days=${jours}`));
}

export async function chargerJetonsVisibles(appel: AppelCellule): Promise<boolean> {
  try {
    return jetonsVisibles(await demander(appel, '/api/config'));
  } catch {
    return false; // masqués par défaut, comme le site
  }
}

export type DemandeAffectation = {
  scope: 'main' | 'auxiliary';
  task: string;
  provider: string;
  model: string;
  confirm_expensive_model?: boolean;
};

export async function affecterModele(appel: AppelCellule, corps: DemandeAffectation): Promise<ReponseAffectation> {
  return lireReponseAffectation(await demander(appel, '/api/model/set', corpsJson('POST', corps)));
}

/** « Tout remettre en auto » : la tâche spéciale `__reset__`. */
export const corpsReinitialiserAux = (): DemandeAffectation => ({ scope: 'auxiliary', task: '__reset__', provider: '', model: '' });

/** « Suivre … » : la tâche repasse sur `auto` et hérite de nouveau. */
export const corpsSuivreAux = (tache: string): DemandeAffectation => ({ scope: 'auxiliary', task: tache, provider: 'auto', model: '' });

export async function chargerMoa(appel: AppelCellule): Promise<ConfigMoa | null> {
  return lireMoa(await demander(appel, '/api/model/moa'));
}

export async function enregistrerMoa(appel: AppelCellule, moa: ConfigMoa): Promise<ConfigMoa> {
  const r = await demander(appel, '/api/model/moa', corpsJson('PUT', moa));
  return lireMoa(r) ?? moa;
}
