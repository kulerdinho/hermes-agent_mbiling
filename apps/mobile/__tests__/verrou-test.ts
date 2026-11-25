import { RegleVerrou } from '@/securite/regleVerrou';

describe('verrou par empreinte', () => {
  it("n'intervient jamais quand l'option est désactivée", () => {
    const r = new RegleVerrou(false, 30_000);
    expect(r.verrouille).toBe(false);
    r.passeEnArrierePlan(0);
    r.revientAuPremierPlan(10 * 60_000);
    expect(r.verrouille).toBe(false);
  });

  it('verrouille au lancement quand l’option est active', () => {
    expect(new RegleVerrou(true, 30_000).verrouille).toBe(true);
  });

  it("ne reverrouille qu'après le délai passé en arrière-plan", () => {
    const r = new RegleVerrou(true, 30_000);
    r.deverrouiller();

    r.passeEnArrierePlan(1_000);
    r.revientAuPremierPlan(20_000);
    expect(r.verrouille).toBe(false);

    r.passeEnArrierePlan(50_000);
    r.revientAuPremierPlan(80_000);
    expect(r.verrouille).toBe(true);
  });

  it('désactiver l’option lève le verrou', () => {
    const r = new RegleVerrou(true, 30_000);
    r.activer(false);
    expect(r.verrouille).toBe(false);
  });
});
