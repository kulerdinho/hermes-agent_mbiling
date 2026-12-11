/**
 * Quand verrouiller l'application (empreinte ou Face ID), sans dépendance à React ni au téléphone.
 *
 * - Option désactivée : jamais de verrou.
 * - Option activée : verrouillée au lancement, et au retour au premier plan si l'application est
 *   restée en arrière-plan au moins `delaiMs`.
 */
export class RegleVerrou {
  private quitteA: number | null = null;
  verrouille: boolean;

  constructor(
    public actif: boolean,
    private readonly delaiMs: number,
  ) {
    this.verrouille = actif;
  }

  /** Au lancement, une fois la préférence lue : verrouillée si l'option est active. */
  demarrer(actif: boolean): void {
    this.actif = actif;
    this.verrouille = actif;
  }

  activer(actif: boolean): void {
    this.actif = actif;
    if (!actif) this.verrouille = false;
  }

  passeEnArrierePlan(maintenantMs: number): void {
    if (this.quitteA === null) this.quitteA = maintenantMs;
  }

  revientAuPremierPlan(maintenantMs: number): void {
    if (this.actif && this.quitteA !== null && maintenantMs - this.quitteA >= this.delaiMs) {
      this.verrouille = true;
    }
    this.quitteA = null;
  }

  deverrouiller(): void {
    this.verrouille = false;
  }
}
