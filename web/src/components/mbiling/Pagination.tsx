/**
 * Pagination courte des listes du tableau de bord et du centre de contrôle :
 * « Précédent · Page 2 / 5 · Suivant », masquée quand tout tient sur une page.
 * Les listes se rechargent toutes seules (sondage) : la page courante est ramenée
 * dans les bornes quand la liste rétrécit.
 */
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useState } from "react";

export interface EtatPagination<T> {
  page: number;
  pages: number;
  total: number;
  visibles: T[];
  allerA: (page: number) => void;
}

export function usePagination<T>(elements: T[], parPage: number): EtatPagination<T> {
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(elements.length / parPage));
  const courante = Math.min(page, pages - 1);
  useEffect(() => {
    if (page !== courante) setPage(courante);
  }, [page, courante]);
  return {
    page: courante,
    pages,
    total: elements.length,
    visibles: elements.slice(courante * parPage, (courante + 1) * parPage),
    allerA: (p) => setPage(Math.max(0, Math.min(p, pages - 1))),
  };
}

export function Pagination<T>({ etat, libelle }: { etat: EtatPagination<T>; libelle: string }) {
  if (etat.pages <= 1) return null;
  return (
    <nav aria-label={libelle} className="mt-3 flex items-center justify-between gap-2 border-t border-border pt-2 text-xs text-muted-foreground">
      <button
        type="button"
        className="mb-btn-ghost inline-flex h-7 items-center gap-1 px-2 text-xs disabled:opacity-40"
        disabled={etat.page === 0}
        onClick={() => etat.allerA(etat.page - 1)}
      >
        <ChevronLeft className="h-3.5 w-3.5" /> Précédent
      </button>
      <span aria-live="polite">
        Page {etat.page + 1} / {etat.pages}
      </span>
      <button
        type="button"
        className="mb-btn-ghost inline-flex h-7 items-center gap-1 px-2 text-xs disabled:opacity-40"
        disabled={etat.page >= etat.pages - 1}
        onClick={() => etat.allerA(etat.page + 1)}
      >
        Suivant <ChevronRight className="h-3.5 w-3.5" />
      </button>
    </nav>
  );
}
