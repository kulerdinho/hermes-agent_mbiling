/**
 * Search field at the top of a side list (conversations, groups): filters the list as you type,
 * ignoring case and accents.
 */
import { Search, X } from "lucide-react";

/** Lower-case text without accents, so « reunion » finds « Réunion ». */
export function sansAccents(texte: string): string {
  return texte.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** True when `texte` contains every word of `requete` (accents and case ignored). */
export function correspond(texte: string, requete: string): boolean {
  const cible = sansAccents(texte);
  return sansAccents(requete)
    .split(/\s+/)
    .filter(Boolean)
    .every((mot) => cible.includes(mot));
}

export function RechercheListe({
  valeur,
  changer,
  placeholder,
}: {
  valeur: string;
  changer: (v: string) => void;
  placeholder: string;
}) {
  return (
    <div className="relative mb-2">
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
      <input
        type="search"
        value={valeur}
        onChange={(e) => changer(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && changer("")}
        placeholder={placeholder}
        aria-label={placeholder}
        className="h-9 w-full rounded-lg border border-border bg-background pl-8 pr-8 text-[13px] text-foreground placeholder:text-muted-foreground focus:border-[var(--mb-accent)] focus:outline-none [&::-webkit-search-cancel-button]:hidden"
      />
      {valeur && (
        <button
          type="button"
          onClick={() => changer("")}
          aria-label="Effacer la recherche"
          className="absolute right-1.5 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-raised hover:text-foreground"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}
