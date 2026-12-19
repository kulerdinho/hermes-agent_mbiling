/** Marques sobres des fournisseurs d'IA proposés à l'étape « Son cerveau » (dessinées, pas les logos officiels). */
import type { IdFournisseur } from "@/lib/accueil";

export function LogoFournisseur({ id }: { id: IdFournisseur }) {
  switch (id) {
    case "openai":
      return (
        <svg viewBox="0 0 24 24" aria-hidden>
          <g fill="none" stroke="#fff" strokeWidth="1.7">
            <path d="M12 3.2a4.3 4.3 0 0 1 4.2 3.4l.3 1.5" />
            <path d="M19.6 8.1a4.3 4.3 0 0 1-.3 5.4l-1 1.1" />
            <path d="M18.9 16.6a4.3 4.3 0 0 1-4.9 2.2l-1.5-.4" />
            <path d="M12 20.8a4.3 4.3 0 0 1-4.2-3.4l-.3-1.5" />
            <path d="M4.4 15.9a4.3 4.3 0 0 1 .3-5.4l1-1.1" />
            <path d="M5.1 7.4A4.3 4.3 0 0 1 10 5.2l1.5.4" />
            <circle cx="12" cy="12" r="3.1" />
          </g>
        </svg>
      );
    case "anthropic":
      return (
        <svg viewBox="0 0 24 24" aria-hidden>
          <g stroke="#fff" strokeWidth="2" strokeLinecap="round">
            <path d="M12 3v6" /><path d="M12 15v6" /><path d="M3 12h6" /><path d="M15 12h6" />
            <path d="M5.6 5.6l4.2 4.2" /><path d="M14.2 14.2l4.2 4.2" /><path d="M18.4 5.6l-4.2 4.2" /><path d="M9.8 14.2l-4.2 4.2" />
          </g>
        </svg>
      );
    case "qwen":
      return (
        <svg viewBox="0 0 24 24" aria-hidden>
          <g fill="none" stroke="#fff" strokeWidth="1.8" strokeLinejoin="round">
            <path d="M12 3l7.8 4.5v9L12 21l-7.8-4.5v-9z" />
            <path d="M12 8.2l3.3 1.9v3.8L12 15.8l-3.3-1.9v-3.8z" />
          </g>
        </svg>
      );
    case "deepseek":
      return (
        <svg viewBox="0 0 24 24" aria-hidden>
          <path fill="#fff" d="M3 13.5c2.5 1.2 4.6.9 6.6-.6 1.4 2.6 4 4.3 7 4.3 2.2 0 3.9-.9 4.4-2.1-1.2.4-2.4.2-3.3-.5 1.5-.9 2.4-2.4 2.3-4.1-1 .9-2.3 1.2-3.5.9-.6-2.3-2.8-4-5.3-4C8.4 7.4 6.6 9 6 11.2c-1 .9-2 1.6-3 2.3z" />
        </svg>
      );
    default:
      return null;
  }
}

/** Ce que l'utilisateur voit de chaque fournisseur (nom, page où créer une clé, début d'une clé). */
export const FICHES: Record<IdFournisseur, { nom: string; pageCles: string; exemple: string; abonnement?: string }> = {
  openai: { nom: "OpenAI GPT", pageCles: "https://platform.openai.com/api-keys", exemple: "sk-…", abonnement: "ChatGPT" },
  anthropic: { nom: "Claude", pageCles: "https://console.anthropic.com/settings/keys", exemple: "sk-ant-…" },
  qwen: { nom: "Qwen", pageCles: "https://modelstudio.console.alibabacloud.com/", exemple: "sk-…" },
  deepseek: { nom: "DeepSeek", pageCles: "https://platform.deepseek.com/api_keys", exemple: "sk-…" },
};
