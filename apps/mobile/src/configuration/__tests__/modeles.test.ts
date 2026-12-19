import { classer, pliage, requeteTrouveSeulementFournisseur } from '../recherche';
import {
  ajouterPreset,
  ajouterReference,
  choisirModeleMoa,
  filtrerFournisseurs,
  filtrerModeles,
  formatCout,
  formatJetons,
  fournisseurInitial,
  libellePrincipal,
  lignesAux,
  lireAuxiliaires,
  lireOptions,
  resumeAux,
  retirerReference,
  routeAux,
  supprimerPreset,
  TACHES_AUX_INTEGREES,
  type ConfigMoa,
  type Fournisseur,
} from '../modeles';

const fournisseur = (slug: string, modeles: string[], actuel = false): Fournisseur => ({
  slug,
  nom: slug.toUpperCase(),
  modeles,
  total: modeles.length,
  actuel,
  avertissement: '',
});

describe('recherche approchée', () => {
  it('ignore la casse et les séparateurs, sans changer la longueur', () => {
    expect(pliage('GPT-4o_mini.v2')).toBe('gpt 4o mini v2');
  });

  it('classe les éléments qui correspondent et écarte les autres', () => {
    expect(classer(['gpt-5', 'claude-sonnet', 'gemini'], 'son', (x) => x)).toEqual(['claude-sonnet']);
    expect(classer(['b', 'a'], '', (x) => x)).toEqual(['b', 'a']);
  });

  it('reconnaît une recherche qui ne vise que le fournisseur', () => {
    expect(requeteTrouveSeulementFournisseur({ nom: 'OpenRouter', slug: 'openrouter' }, ['x/y'], 'openrouter')).toBe(true);
  });
});

describe('choix du modèle', () => {
  it('lit les options envoyées par la cellule', () => {
    const o = lireOptions({ providers: [{ slug: 'openai', name: 'OpenAI', models: ['gpt-5'], is_current: true }, { name: 'sans slug' }], model: 'gpt-5', provider: 'openai' });
    expect(o.fournisseurs).toHaveLength(1);
    expect(o.fournisseurs[0]).toMatchObject({ slug: 'openai', nom: 'OpenAI', total: 1, actuel: true });
  });

  it('met les fournisseurs sans modèles à la fin quand on ne cherche rien', () => {
    const l = filtrerFournisseurs([fournisseur('vide', []), fournisseur('openai', ['gpt-5'])], '');
    expect(l.map((f) => f.slug)).toEqual(['openai', 'vide']);
  });

  it('part du fournisseur actuel, sinon de celui marqué, sinon du premier', () => {
    const l = [fournisseur('a', ['1']), fournisseur('b', ['2'], true)];
    expect(fournisseurInitial(l, 'a')).toBe('a');
    expect(fournisseurInitial(l, 'auto')).toBe('b');
    expect(fournisseurInitial([fournisseur('c', [])], '')).toBe('c');
  });

  it('filtre les modèles du fournisseur choisi', () => {
    expect(filtrerModeles(fournisseur('openai', ['gpt-5', 'gpt-4o-mini']), 'mini')).toEqual(['gpt-4o-mini']);
    expect(filtrerModeles(null, 'x')).toEqual([]);
  });
});

describe('tâches auxiliaires', () => {
  const aux = lireAuxiliaires({
    main: { provider: 'openai', model: 'gpt-5' },
    tasks: [
      { task: 'vision', provider: 'google', model: 'gemini' },
      { task: 'compression', provider: 'auto', model: '' },
      { task: 'mon_extension', label: 'Mon extension', hint: 'aide', inherit_from: 'vision', provider: 'auto', effective: { provider: 'google', model: 'gemini' } },
    ],
  });

  it('liste les tâches intégrées puis celles des extensions', () => {
    const lignes = lignesAux(aux.taches);
    expect(lignes).toHaveLength(TACHES_AUX_INTEGREES.length + 1);
    expect(lignes[lignes.length - 1]).toMatchObject({ cle: 'mon_extension', libelle: 'Mon extension', heriteDe: 'vision' });
  });

  it('résume les tâches personnalisées', () => {
    expect(resumeAux(aux)).toBe(`1 personnalisée · ${TACHES_AUX_INTEGREES.length} en auto`);
    expect(resumeAux(null)).toBe(`${TACHES_AUX_INTEGREES.length} tâches · toutes en auto`);
  });

  it('montre la route réelle de chaque tâche', () => {
    const lignes = lignesAux(aux.taches);
    expect(routeAux(aux, lignes.find((l) => l.cle === 'vision')!)).toMatchObject({ texte: 'google · gemini', auto: false });
    expect(routeAux(aux, lignes.find((l) => l.cle === 'compression')!)).toMatchObject({ texte: 'auto (modèle principal)', auto: true });
    expect(routeAux(aux, lignes.find((l) => l.cle === 'mon_extension')!).texte).toBe('suit Vision · google · gemini');
  });

  it('écrit le modèle principal comme le site', () => {
    expect(libellePrincipal(aux)).toBe('openai · gpt-5');
    expect(libellePrincipal(null)).toBe('(non défini)(non défini)');
  });
});

describe("mélange d'agents", () => {
  const preset = {
    reference_models: [{ provider: 'a', model: 'm1' }],
    aggregator: { provider: 'b', model: 'm2' },
    reference_temperature: 0.6,
    aggregator_temperature: 0.4,
    reference_timeout: null,
    degraded_reference_policy: 'skip',
    enabled: true,
  };
  const moa: ConfigMoa = { ...preset, default_preset: 'base', active_preset: '', presets: { base: preset } };

  it('ajoute un préréglage copié du préréglage choisi', () => {
    const r = ajouterPreset(moa, 'base', ' rapide ')!;
    expect(r.choisi).toBe('rapide');
    expect(r.moa.presets.rapide.aggregator).toEqual(preset.aggregator);
    expect(ajouterPreset(moa, 'base', 'base')).toBeNull();
  });

  it('garde au moins un préréglage et un modèle de référence', () => {
    expect(supprimerPreset(moa, 'base')).toBeNull();
    const deux = ajouterPreset(moa, 'base', 'autre')!.moa;
    expect(supprimerPreset(deux, 'base')).toMatchObject({ choisi: 'autre', moa: { default_preset: 'autre' } });
    expect(retirerReference(moa, 'base', 0).presets.base.reference_models).toHaveLength(1);
    expect(retirerReference(ajouterReference(moa, 'base'), 'base', 0).presets.base.reference_models).toEqual([{ provider: 'b', model: 'm2', enabled: true }]);
  });

  it('refuse le mélange comme modèle de lui-même', () => {
    expect(choisirModeleMoa(moa, 'base', { type: 'agregateur' }, 'moa', 'x')).toHaveProperty('erreur');
    const r = choisirModeleMoa(moa, 'base', { type: 'reference', index: 0 }, 'c', 'm3');
    expect('moa' in r && r.moa.presets.base.reference_models[0]).toEqual({ provider: 'c', model: 'm3' });
  });
});

describe('mise en forme', () => {
  it('abrège les jetons et les coûts', () => {
    expect(formatJetons(1_500_000)).toBe('1.5M');
    expect(formatJetons(2_300)).toBe('2.3K');
    expect(formatJetons(12)).toBe('12');
    expect(formatCout(0)).toBe('$0');
    expect(formatCout(0.005)).toBe('$0.0050');
    expect(formatCout(3)).toBe('$3.00');
  });
});
