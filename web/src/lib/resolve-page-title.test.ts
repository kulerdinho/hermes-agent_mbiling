import { describe, expect, it } from "vitest";
import { resolvePageTitle } from "./resolve-page-title";
import type { Translations } from "@/i18n/types";

// Minimal translations stub — only the fields resolvePageTitle touches.
const t = {
  app: {
    webUi: "Web UI",
    nav: {
      analytics: "Analytics",
      chat: "Chat",
      config: "Config",
      cron: "Cron",
      documentation: "Documentation",
      keys: "Keys",
      logs: "Logs",
      models: "Models",
      profiles: "Profiles",
      plugins: "Plugins",
      sessions: "Sessions",
      skills: "Skills",
    },
  },
} as unknown as Translations;

describe("resolvePageTitle", () => {
  it("titles built-in pages with the Mbiling sidebar labels", () => {
    expect(resolvePageTitle("/sessions", t, [])).toBe("Conversations");
    expect(resolvePageTitle("/env", t, [])).toBe("Clés et secrets");
  });

  it("prefers plugin tab labels", () => {
    expect(
      resolvePageTitle("/mon-module", t, [{ path: "/mon-module", label: "Mon module" }]),
    ).toBe("Mon module");
  });

  it("falls back to capitalized path segment for unknown routes", () => {
    expect(resolvePageTitle("/whatever", t, [])).toBe("Whatever");
  });

  it("titles the root as the dashboard and treats trailing slashes as equivalent", () => {
    expect(resolvePageTitle("/", t, [])).toBe("Tableau de bord");
    expect(resolvePageTitle("/mcp/", t, [])).toBe("Connecteurs MCP");
  });

  it("titles an agent's own page as Agents, never the technical path", () => {
    expect(resolvePageTitle("/profiles/opsadmin", t, [])).toBe("Agents");
    expect(resolvePageTitle("/profiles/new", t, [])).toBe("Nouveau profil");
  });
});
