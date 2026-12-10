/**
 * Mon compte et Management dans le corps de Mbiling Web, comme les autres pages.
 * Ces espaces sont servis à part (/compte, /management) ; affichés ici dans un cadre de la même
 * origine, ils cachent leur propre barre (marque, compte, déconnexion) et ne gardent que leurs onglets.
 */
import { useCompteMbiling } from "@/components/mbiling/ParametresCompte";

function Cadre({ titre, adresse }: { titre: string; adresse: string }) {
  return (
    <div className="flex min-h-[calc(100dvh-8rem)] flex-col gap-3">
      <h1 className="text-xl font-semibold text-foreground">{titre}</h1>
      <iframe
        title={titre}
        src={adresse}
        className="w-full flex-1 rounded-2xl border border-border bg-card"
        style={{ minHeight: "calc(100dvh - 11rem)" }}
      />
    </div>
  );
}

export function MonComptePage() {
  return <Cadre titre="Mon compte" adresse="/compte/appareils" />;
}

export function ManagementPage() {
  const { compte, charge } = useCompteMbiling();
  if (!charge) return null;
  if (!compte?.management) {
    return <p className="text-sm text-muted-foreground">Cet espace est réservé aux administrateurs et aux modérateurs.</p>;
  }
  return <Cadre titre="Management" adresse="/management/" />;
}
