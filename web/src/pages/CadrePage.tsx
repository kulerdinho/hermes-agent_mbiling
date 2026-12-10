/**
 * Management dans le corps de Mbiling Web, comme les autres pages. La console est servie à part
 * (/management) ; affichée ici dans un cadre de la même origine, elle cache sa barre latérale et ne
 * garde que ses rubriques. (Mon compte s'ouvre dans la fenêtre des paramètres du compte.)
 */
import { useCompteMbiling } from "@/components/mbiling/ParametresCompte";

function Cadre({ titre, adresse }: { titre: string; adresse: string }) {
  return (
    <div className="flex min-h-[calc(100dvh-8rem)] flex-col">
      <iframe
        title={titre}
        src={adresse}
        className="w-full flex-1 rounded-2xl border border-border bg-card"
        style={{ minHeight: "calc(100dvh - 11rem)" }}
      />
    </div>
  );
}

export function ManagementPage() {
  const { compte, charge } = useCompteMbiling();
  if (!charge) return null;
  if (!compte?.management) {
    return <p className="text-sm text-muted-foreground">Cet espace est réservé aux administrateurs et aux modérateurs.</p>;
  }
  return <Cadre titre="Management" adresse="/management/" />;
}
