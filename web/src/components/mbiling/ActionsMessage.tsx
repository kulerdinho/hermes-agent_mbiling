/**
 * Actions under a chat message (reply, copy, listen, share), shared by the one-to-one chat
 * and the bot groups, and the helpers to quote a message in a reply.
 */
import { Check, Copy, Reply, Share2, Square, Volume2 } from "lucide-react";
import { useEffect, useState } from "react";

/** Plain text for copying / reading aloud (Markdown marks removed). */
export function textePlat(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[*_`#>~]/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .trim();
}

/** First non-empty line, shortened: the quote of a reply. */
export const citationDe = (texte: string) => {
  const l = textePlat(texte).split("\n").map((x) => x.trim()).find(Boolean) ?? "";
  return l.length > 140 ? `${l.slice(0, 140)}…` : l;
};

/** Hover actions under a message: reply (when given), copy, listen, share. */
export function ActionsMessage({ texte, repondre }: { texte: string; repondre?: () => void }) {
  const [copie, setCopie] = useState(false);
  const [lecture, setLecture] = useState(false);
  const peutLire = typeof window !== "undefined" && "speechSynthesis" in window;
  const bouton =
    "flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-raised hover:text-foreground";

  // Leaving the page (or the message) stops its reading.
  useEffect(
    () => () => {
      if (lecture) window.speechSynthesis.cancel();
    },
    [lecture],
  );

  const copier = async () => {
    try {
      await navigator.clipboard.writeText(textePlat(texte));
      setCopie(true);
      window.setTimeout(() => setCopie(false), 1500);
    } catch {
      /* clipboard refused by the browser */
    }
  };
  const ecouter = () => {
    if (lecture) {
      window.speechSynthesis.cancel();
      setLecture(false);
      return;
    }
    const u = new SpeechSynthesisUtterance(textePlat(texte));
    u.lang = "fr-FR";
    u.onend = () => setLecture(false);
    u.onerror = () => setLecture(false);
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
    setLecture(true);
  };
  const partager = async () => {
    if (typeof navigator.share === "function") {
      await navigator.share({ text: textePlat(texte) }).catch(() => undefined);
      return;
    }
    await copier();
  };

  return (
    <div className="mt-1 flex items-center gap-0.5 opacity-0 transition-opacity group-hover/message:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100">
      {repondre && (
        <button type="button" className={bouton} onClick={repondre} title="Répondre" aria-label="Répondre">
          <Reply className="h-3.5 w-3.5" />
        </button>
      )}
      <button type="button" className={bouton} onClick={() => void copier()} title={copie ? "Copié" : "Copier"} aria-label="Copier">
        {copie ? <Check className="h-3.5 w-3.5" style={{ color: "var(--mb-ok)" }} /> : <Copy className="h-3.5 w-3.5" />}
      </button>
      {peutLire && (
        <button
          type="button"
          className={bouton}
          onClick={ecouter}
          title={lecture ? "Arrêter la lecture" : "Écouter"}
          aria-label={lecture ? "Arrêter la lecture" : "Écouter"}
        >
          {lecture ? <Square className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
        </button>
      )}
      <button type="button" className={bouton} onClick={() => void partager()} title="Partager" aria-label="Partager">
        <Share2 className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

/**
 * A one-to-one reply travels to the agent as a Markdown quote followed by the text, so the
 * agent knows which of its messages is answered and the history shows the quote again.
 */
export const avecCitation = (citation: string, texte: string) => `> ${citation}\n\n${texte}`;

/** The reverse of `avecCitation`: the quote (if any) and the text typed under it. */
export function separerCitation(texte: string): { citation: string | null; corps: string } {
  const m = /^> ([^\n]+)\n\n([\s\S]*)$/.exec(texte);
  return m ? { citation: m[1], corps: m[2] } : { citation: null, corps: texte };
}
