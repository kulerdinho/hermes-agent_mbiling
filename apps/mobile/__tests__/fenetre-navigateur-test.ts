import { ACTIVITE_NULLE, chargerActivite, fenetreVisible, lireActivite } from '@/navigateur/ecranPC';

function reponse(statut: number, corps: unknown = {}): Response {
  return { ok: statut >= 200 && statut < 300, status: statut, json: async () => corps } as Response;
}

describe('fenêtre flottante du navigateur du PC (mobile)', () => {
  it("lit l'activité de la cellule", () => {
    expect(lireActivite({ actif: true, vue: true, flottant: true, debut: 5 })).toEqual({ actif: true, flottant: true, debut: 5 });
    expect(lireActivite({ actif: true, vue: false }).actif).toBe(false);
    expect(lireActivite(null)).toEqual(ACTIVITE_NULLE);
  });

  it("s'ouvre sur toutes les pages sauf l'écran complet, et reste fermée jusqu'à la série suivante", () => {
    const active = { actif: true, flottant: true, debut: 10 };
    expect(fenetreVisible(active, null, '/')).toBe(true);
    expect(fenetreVisible(active, null, '/discussion/agent/s1')).toBe(true);
    expect(fenetreVisible(active, null, '/navigateur')).toBe(false);
    expect(fenetreVisible(active, 10, '/')).toBe(false);
    expect(fenetreVisible({ ...active, debut: 20 }, 10, '/')).toBe(true);
    expect(fenetreVisible({ ...active, flottant: false }, null, '/')).toBe(false);
  });

  it('une cellule plus ancienne (404) ou un refus ne montre rien', async () => {
    const appels: string[] = [];
    const ancienne = async (chemin: string) => {
      appels.push(chemin);
      return reponse(404);
    };
    await expect(chargerActivite(ancienne)).resolves.toEqual(ACTIVITE_NULLE);
    expect(appels).toEqual(['/api/plugins/mbiling_mains/ecran/activite']);
    await expect(chargerActivite(async () => reponse(200, { actif: true, flottant: true, debut: 3 }))).resolves.toEqual({
      actif: true,
      flottant: true,
      debut: 3,
    });
  });
});
