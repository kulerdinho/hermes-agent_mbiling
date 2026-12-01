import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { descriptionMessagerie, texteChamp } from "@/lib/messageries-fr";
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  ExternalLink,
  Info,
  PlugZap,
  QrCode,
  Radio,
  RotateCw,
  Save,
  Settings2,
  WifiOff,
  X,
} from "lucide-react";
import * as QRCode from "qrcode";
import { Badge } from "@nous-research/ui/ui/components/badge";
import { Button } from "@nous-research/ui/ui/components/button";
import { Card, CardContent } from "@nous-research/ui/ui/components/card";
import { Input } from "@nous-research/ui/ui/components/input";
import { Label } from "@nous-research/ui/ui/components/label";
import { Spinner } from "@nous-research/ui/ui/components/spinner";
import { Switch } from "@nous-research/ui/ui/components/switch";
import { Toast } from "@nous-research/ui/ui/components/toast";
import { useToast } from "@nous-research/ui/hooks/use-toast";
import { api } from "@/lib/api";
import type {
  MessagingPlatform,
  MessagingPlatformEnvVar,
  MessagingPlatformUpdate,
  TelegramOnboardingStartResponse,
  WhatsAppOnboardingStartResponse,
} from "@/lib/api";
import { useModalBehavior } from "@/hooks/useModalBehavior";
import { AllowlistInput } from "@/components/AllowlistInput";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { usePageHeader } from "@/contexts/usePageHeader";
import { cn, themedBody } from "@/lib/utils";
import { errorMessage } from "@/lib/api-error";
import { RelayLinkPanel } from "./ChannelsRelayLink";

// State → badge mapping. The backend emits a small, fixed vocabulary plus
// whatever the live gateway runtime reports (connected/disconnected/fatal).
const STATE_BADGE: Record<
  string,
  { tone: "success" | "warning" | "destructive" | "secondary" | "outline"; label: string }
> = {
  connected: { tone: "success", label: "Connectée" },
  pending_restart: { tone: "warning", label: "Redémarrage requis" },
  gateway_stopped: { tone: "warning", label: "Passerelle arrêtée" },
  startup_failed: { tone: "destructive", label: "Échec du démarrage" },
  disconnected: { tone: "warning", label: "Déconnectée" },
  not_configured: { tone: "outline", label: "Non configurée" },
  disabled: { tone: "secondary", label: "Désactivée" },
  fatal: { tone: "destructive", label: "Erreur" },
};

// Badge tone → status dot colour (Mbiling palette tokens).
const TONE_COLOR: Record<string, string> = {
  success: "var(--mb-ok)",
  warning: "var(--mb-warn)",
  destructive: "var(--mb-danger)",
  secondary: "var(--mb-info)",
  outline: "var(--mb-muted)",
};

function stateBadge(state: string) {
  return STATE_BADGE[state] ?? { tone: "outline" as const, label: state };
}

function platformBadge(platform: MessagingPlatform) {
  if (platform.relay_exclusive) return { tone: "secondary" as const, label: "Via Team Gateway" };
  if (platform.disabled_by_relay) return { tone: "secondary" as const, label: "Gérée par Team Gateway" };
  return stateBadge(platform.state);
}

// The relay-exclusive rule turns this platform off on every gateway start (#141175):
// a plain "Disabled" plus a live toggle reads as a setting that will not save.
export function RelayManagedNote({ platform }: { platform: MessagingPlatform }) {
  // A platform the shared bot carries gets the link panel instead of this dead end.
  if (!platform.disabled_by_relay || platform.relay_exclusive) return null;
  return (
    <span id={`relay-note-${platform.id}`} className="text-xs text-muted-foreground">
      Team Gateway assure la messagerie sur ce déploiement : la passerelle coupe donc la
      connexion directe à {platform.name} à chaque démarrage. Pour la garder en parallèle du
      relais, définissez{" "}
      <code className="font-mono">GATEWAY_RELAY_ALLOW_DIRECT_PLATFORMS=true</code> dans
      l'environnement de la passerelle (une connexion directe empêche l'instance de se mettre
      en veille et peut livrer les messages en double).
    </span>
  );
}

const TELEGRAM_USER_ID_RE = /^\d+$/;
const TELEGRAM_BOT_TOKEN_RE = /^\d+:[A-Za-z0-9_-]{30,}$/;
const SLACK_MEMBER_ID_RE = /^[UW][A-Z0-9]{2,}$/;
const SLACK_TOKEN_PREFIXES: Record<string, string> = {
  SLACK_BOT_TOKEN: "xoxb-",
  SLACK_APP_TOKEN: "xapp-",
};

function validateMessagingEnvField(field: MessagingPlatformEnvVar, value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;

  if (field.key === "TELEGRAM_BOT_TOKEN" && !TELEGRAM_BOT_TOKEN_RE.test(trimmed)) {
    return "Collez le jeton complet fourni par @BotFather (par exemple 123456789:ABC…).";
  }

  if (field.key === "TELEGRAM_ALLOWED_USERS") {
    const invalid = trimmed
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean)
      .find((part) => !TELEGRAM_USER_ID_RE.test(part));
    if (invalid) {
      return `${invalid} n'est pas un identifiant Telegram numérique.`;
    }
  }

  const expectedPrefix = SLACK_TOKEN_PREFIXES[field.key];
  if (expectedPrefix && !trimmed.startsWith(expectedPrefix)) {
    return `${texteChamp(field.key, field.prompt, field.description).prompt} doit commencer par ${expectedPrefix}.`;
  }

  if (field.key === "SLACK_ALLOWED_USERS") {
    // Mirror the gateway's parse (gateway/platforms/slack.py): drop empty
    // entries so a trailing/interior comma isn't rejected here. "*" is the
    // allow-all wildcard the gateway honors.
    const parts = trimmed
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);
    const invalid = parts.find((part) => part !== "*" && !SLACK_MEMBER_ID_RE.test(part));
    if (invalid) {
      return `${invalid} ne ressemble pas à un identifiant de membre Slack. Utilisez des identifiants comme U01ABC2DEF3.`;
    }
  }

  return null;
}

function formatExpiry(expiresAt: string): string {
  const ms = Date.parse(expiresAt) - Date.now();
  if (!Number.isFinite(ms) || ms <= 0) return "expiré";
  const seconds = Math.ceil(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `${minutes}:${rest.toString().padStart(2, "0")}`;
}

function isTerminalTelegramOnboardingError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /\b410\b/.test(message) && /\b(expired|claimed|gone)\b/i.test(message);
}

function isTerminalWhatsAppOnboardingError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /\b410\b/.test(message) && /\b(expired|gone)\b/i.test(message);
}

function normalizeWhatsAppMode(mode: unknown): "bot" | "self-chat" | null {
  return mode === "bot" || mode === "self-chat" ? mode : null;
}

export default function ChannelsPage() {
  const [platforms, setPlatforms] = useState<MessagingPlatform[]>([]);
  const [envPath, setEnvPath] = useState("~/.mbiling/.env");
  const [gatewayStartCommand, setGatewayStartCommand] = useState(
    "mbiling gateway start",
  );
  const [loading, setLoading] = useState(true);
  const { toast, showToast } = useToast();
  const { setEnd } = usePageHeader();

  // Config modal state
  const [editing, setEditing] = useState<MessagingPlatform | null>(null);
  const [draftEnv, setDraftEnv] = useState<Record<string, string>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const closeEdit = useCallback(() => {
    setEditing(null);
    setFieldErrors({});
  }, []);
  const editModalRef = useModalBehavior({ open: editing !== null, onClose: closeEdit });

  // Per-card busy + restart-needed tracking
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [restartNeeded, setRestartNeeded] = useState(false);
  const [restarting, setRestarting] = useState(false);

  const gatewayRunning = platforms.length > 0 && platforms[0].gateway_running;

  const load = useCallback(() => {
    return api
      .getMessagingPlatforms()
      .then((res) => {
        setPlatforms(res.platforms);
        setEnvPath(res.env_path || "~/.mbiling/.env");
        setGatewayStartCommand(res.gateway_start_command || "mbiling gateway start");
      })
      .catch((e) => showToast(`Impossible de charger les messageries : ${errorMessage(e)}. Actualisez la page pour réessayer.`, "error"));
  }, [showToast]);

  useEffect(() => {
    load().finally(() => setLoading(false));
  }, [load]);

  const openConfig = (platform: MessagingPlatform) => {
    const initial: Record<string, string> = {};
    platform.env_vars.forEach((v) => {
      // Allowlists open with their saved entries (they are IDs, not secrets).
      initial[v.key] = v.is_list ? v.value || "" : "";
    });
    setDraftEnv(initial);
    setFieldErrors({});
    setEditing(platform);
  };

  const handleSave = async () => {
    if (!editing) return;
    // Only send fields the user actually filled in — leaving a field blank
    // preserves the existing value rather than clobbering it.
    const env: Record<string, string> = {};
    const clearEnv: string[] = [];
    editing.env_vars.forEach((field) => {
      const v = (draftEnv[field.key] || "").trim();
      if (field.is_list) {
        // Allowlists are prefilled, so an unchanged one is not an edit and an emptied one is a clear.
        if (v === (field.value || "")) return;
        if (v) env[field.key] = v;
        else if (field.is_set) clearEnv.push(field.key);
      } else if (v) {
        env[field.key] = v;
      }
    });
    if (Object.keys(env).length === 0 && clearEnv.length === 0) {
      showToast("Rien à enregistrer : remplissez au moins un champ.", "error");
      return;
    }
    const missing = editing.env_vars.filter(
      (v) => v.required && !v.is_set && !env[v.key],
    );
    if (missing.length > 0) {
      showToast(`Le champ « ${texteChamp(missing[0].key, missing[0].prompt, missing[0].description).prompt} » est obligatoire.`, "error");
      return;
    }
    const nextFieldErrors: Record<string, string> = {};
    editing.env_vars.forEach((field) => {
      const message = validateMessagingEnvField(field, draftEnv[field.key] || "");
      if (message) nextFieldErrors[field.key] = message;
    });
    if (Object.keys(nextFieldErrors).length > 0) {
      setFieldErrors(nextFieldErrors);
      showToast("Corrigez les champs signalés avant d'enregistrer.", "error");
      return;
    }
    setSaving(true);
    try {
      const body: MessagingPlatformUpdate = {
        env,
        enabled: true,
        ...(clearEnv.length ? { clear_env: clearEnv } : {}),
      };
      const result = await api.updateMessagingPlatform(editing.id, body);
      showToast(
        result.hot_served
          ? `Paramètres de ${editing.name} enregistrés ; la passerelle établit la connexion.`
          : `Paramètres de ${editing.name} enregistrés.`,
        "success",
      );
      setEditing(null);
      if (!result.hot_served) setRestartNeeded(true);
      await load();
      if (result.hot_served) setTimeout(() => void load(), 4000);
    } catch (e) {
      showToast(`Échec de l'enregistrement : ${errorMessage(e)}`, "error");
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (platform: MessagingPlatform) => {
    const next = !platform.enabled;
    setTogglingId(platform.id);
    try {
      const result = await api.updateMessagingPlatform(platform.id, { enabled: next });
      setPlatforms((prev) =>
        prev.map((p) =>
          p.id === platform.id
            ? { ...p, enabled: next, state: next ? "pending_restart" : "disabled" }
            : p,
        ),
      );
      if (result.hot_served) setTimeout(() => void load(), 4000);
      else setRestartNeeded(true);
    } catch (e) {
      showToast(`Impossible de modifier la messagerie : ${errorMessage(e)}`, "error");
    } finally {
      setTogglingId(null);
    }
  };

  const handleTest = async (platform: MessagingPlatform) => {
    setTestingId(platform.id);
    try {
      const res = await api.testMessagingPlatform(platform.id);
      showToast(`${platform.name}: ${res.message}`, res.ok ? "success" : "error");
    } catch (e) {
      showToast(`Impossible de tester la messagerie : ${errorMessage(e)}`, "error");
    } finally {
      setTestingId(null);
    }
  };

  const handleRestart = async () => {
    setRestarting(true);
    try {
      await api.restartGateway();
      showToast("Redémarrage de la passerelle…", "success");
      setRestartNeeded(false);
      // Give the gateway a moment to come up, then refresh status.
      setTimeout(() => void load(), 4000);
    } catch (e) {
      showToast(`Échec du redémarrage : ${errorMessage(e)}. Réessayez ou lancez la commande de démarrage.`, "error");
    } finally {
      setRestarting(false);
    }
  };

  useLayoutEffect(() => {
    setEnd(
      <Button
        size="sm"
        onClick={handleRestart}
        disabled={restarting}
        prefix={restarting ? <Spinner /> : <RotateCw className="h-4 w-4" />}
      >
        {restarting ? "Redémarrage…" : "Redémarrer la passerelle"}
      </Button>,
    );
    return () => setEnd(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setEnd, restarting]);

  const configured = useMemo(
    () => platforms.filter((p) => p.configured).length,
    [platforms],
  );

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24">
        <Spinner className="text-2xl text-primary" />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <Toast toast={toast} />

      {/* Restart banner */}
      {restartNeeded && (
        <Card className="border-warning/50">
          <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2 text-sm">
              <AlertTriangle className="h-4 w-4 shrink-0 text-warning" />
              <span>
                Modifications enregistrées. Redémarrez la passerelle pour les appliquer.
              </span>
            </div>
            <Button
              size="sm"
              className="shrink-0"
              onClick={handleRestart}
              disabled={restarting}
              prefix={restarting ? <Spinner /> : <RotateCw className="h-4 w-4" />}
            >
              {restarting ? "Redémarrage…" : "Redémarrer maintenant"}
            </Button>
          </CardContent>
        </Card>
      )}

      {!gatewayRunning && !restartNeeded && (
        <Card className="border-border">
          <CardContent className="flex items-center gap-2 p-4 text-sm text-muted-foreground">
            <WifiOff className="h-4 w-4 shrink-0" />
            <span>
              La passerelle est arrêtée. Configurez vos messageries ici, puis démarrez la
              passerelle avec <code className="font-courier">{gatewayStartCommand}</code>{" "}
              (ou le bouton « Redémarrer la passerelle » en haut).
            </span>
          </CardContent>
        </Card>
      )}

      <p className="text-xs text-muted-foreground">
        {configured} messagerie(s) configurée(s) sur {platforms.length}. Les identifiants
        sont enregistrés dans <code className="font-courier">{envPath}</code> ; la
        passerelle connecte chaque messagerie activée à son prochain redémarrage.
      </p>

      {/* Config modal */}
      {editing && (
        <div
          ref={editModalRef}
          className={cn(
            "fixed inset-0 z-[100] flex min-h-dvh items-start justify-center overflow-y-auto bg-background/85 px-4",
            "pb-[calc(1rem+env(safe-area-inset-bottom))] pt-[calc(1rem+env(safe-area-inset-top))]",
            "sm:items-center sm:p-4",
          )}
          onClick={(e) => e.target === e.currentTarget && setEditing(null)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="channel-config-title"
        >
          <div
            className={cn(
              themedBody,
              "relative flex max-h-[calc(100dvh-2rem)] w-full max-w-lg flex-col border border-border bg-card shadow-2xl sm:max-h-[90dvh]",
            )}
          >
            <Button
              ghost
              size="icon"
              onClick={() => setEditing(null)}
              className="absolute right-2 top-2 text-muted-foreground hover:text-foreground"
              aria-label="Fermer"
            >
              <X />
            </Button>

            <header className="p-5 pb-3 border-b border-border">
              <h2
                id="channel-config-title"
                className="font-mondwest text-display text-base tracking-wider"
              >
                {editing.id === "telegram"
                  ? "Utiliser votre propre bot Telegram"
                  : `Configurer ${editing.name}`}
              </h2>
              {editing.docs_url && (
                <a
                  href={editing.docs_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-1 inline-flex items-center gap-1 text-xs text-primary hover:underline"
                >
                  {editing.id === "telegram" ? "Guide BotFather" : "Guide de configuration"}
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </header>

            <div className="grid gap-4 overflow-y-auto overscroll-contain p-4 sm:p-5">
              {editing.id === "telegram" && (
                <div className="grid gap-3 text-sm text-muted-foreground">
                  <p>
                    Connectez un bot qui vous appartient déjà, ou créez-en un dans
                    Telegram avant de remplir ce formulaire.
                  </p>
                  <ol className="grid list-decimal gap-1.5 pl-5">
                    <li>
                      Ouvrez <span className="text-foreground">@BotFather</span>, envoyez
                      <code className="mx-1 font-courier text-xs">/newbot</code> et
                      suivez ses instructions.
                    </li>
                    <li>Copiez le jeton complet que BotFather vous donne.</li>
                    <li>
                      Écrivez à <span className="text-foreground">@userinfobot</span> pour
                      connaître votre identifiant Telegram numérique, puis ajoutez-le
                      ci-dessous pour un accès immédiat.
                    </li>
                  </ol>
                  <div className="flex flex-wrap gap-x-4 gap-y-2 text-xs">
                    <a
                      href="https://t.me/BotFather"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-primary hover:underline"
                    >
                      Ouvrir @BotFather <ExternalLink className="h-3 w-3" />
                    </a>
                    <a
                      href="https://t.me/userinfobot"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-primary hover:underline"
                    >
                      Trouver mon identifiant <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                  <p className="text-xs">
                    Vous pouvez laisser la liste des utilisateurs autorisés vide. Mbiling
                    enverra alors à chaque nouvel interlocuteur en message privé un code
                    à approuver depuis la page Appareils.
                  </p>
                </div>
              )}
              <p className="text-xs text-muted-foreground">
                {descriptionMessagerie(editing.id, editing.description)}
              </p>
              {editing.env_vars.map((field: MessagingPlatformEnvVar) => (
                <div className="grid gap-1.5" key={field.key}>
                  <div className="flex items-center gap-1.5">
                    <Label htmlFor={`field-${field.key}`}>
                      {texteChamp(field.key, field.prompt, field.description).prompt}
                      {field.required ? " *" : ""}
                    </Label>
                    {field.help && (
                      <span
                        aria-label={field.help}
                        className="inline-flex text-muted-foreground hover:text-foreground"
                        role="img"
                        title={field.help}
                      >
                        <Info className="h-3.5 w-3.5" />
                      </span>
                    )}
                  </div>
                  {field.description && (
                    <span className="text-xs text-muted-foreground">
                      {texteChamp(field.key, field.prompt, field.description).description}
                    </span>
                  )}
                  {field.is_list ? (
                    <AllowlistInput
                      id={`field-${field.key}`}
                      label={texteChamp(field.key, field.prompt, field.description).prompt}
                      value={draftEnv[field.key] ?? ""}
                      invalid={Boolean(fieldErrors[field.key])}
                      onChange={(nextValue) => {
                        setDraftEnv((prev) => ({ ...prev, [field.key]: nextValue }));
                        setFieldErrors((prev) => {
                          if (!prev[field.key]) return prev;
                          const next = { ...prev };
                          delete next[field.key];
                          return next;
                        });
                      }}
                    />
                  ) : (
                  <Input
                    id={`field-${field.key}`}
                    type={field.is_password ? "password" : "text"}
                    className="text-base leading-6 sm:text-xs sm:leading-4"
                    placeholder={
                      field.is_set
                        ? field.redacted_value || "•••••• (défini — laissez vide pour conserver)"
                        : field.key
                    }
                    value={draftEnv[field.key] ?? ""}
                    aria-invalid={Boolean(fieldErrors[field.key])}
                    onChange={(e) => {
                      const nextValue = e.target.value;
                      setDraftEnv((prev) => ({ ...prev, [field.key]: nextValue }));
                      setFieldErrors((prev) => {
                        if (!prev[field.key]) return prev;
                        const next = { ...prev };
                        delete next[field.key];
                        return next;
                      });
                    }}
                  />
                  )}
                  {fieldErrors[field.key] && (
                    <span className="text-xs text-destructive">
                      {fieldErrors[field.key]}
                    </span>
                  )}
                </div>
              ))}

              <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
                <Button
                  ghost
                  size="sm"
                  className="w-full sm:w-auto"
                  onClick={() => setEditing(null)}
                >
                  Annuler
                </Button>
                <Button
                  className="w-full sm:w-auto"
                  size="sm"
                  onClick={handleSave}
                  disabled={saving}
                  prefix={saving ? <Spinner /> : undefined}
                >
                  {saving ? "Enregistrement…" : "Enregistrer et activer"}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {platforms.length === 0 && (
        <div className="mb-card flex flex-col items-center gap-3 px-4 py-10 text-center">
          <Radio className="h-6 w-6 text-muted-foreground" />
          <p className="text-sm text-muted-foreground">
            Aucune messagerie à afficher. Vérifiez que la passerelle est installée, puis
            actualisez la liste.
          </p>
          <Button size="sm" ghost onClick={() => void load()} prefix={<RotateCw className="h-4 w-4" />}>
            Actualiser
          </Button>
        </div>
      )}

      {/* Platform list */}
      <div className="grid gap-3">
        {platforms.map((platform) => {
          // Under an exclusive relay the direct bot never runs: setup is the shared-bot link below.
          const viaRelay = Boolean(platform.relay_exclusive);
          const badge = platformBadge(platform);
          const busy = togglingId === platform.id;
          const StateIcon =
            platform.state === "connected"
              ? CheckCircle2
              : platform.state === "fatal" || platform.state === "startup_failed"
                ? AlertTriangle
                : Radio;
          return (
            <section
              key={platform.id}
              className="mb-card flex flex-col gap-4 p-4"
              aria-label={platform.name}
            >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-start gap-3 min-w-0">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-raised">
                      <StateIcon
                        className={cn(
                          "h-4.5 w-4.5",
                          platform.state === "connected"
                            ? "text-success"
                            : platform.state === "fatal" ||
                                platform.state === "startup_failed"
                              ? "text-destructive"
                              : "text-muted-foreground",
                        )}
                      />
                    </span>
                    <div className="flex flex-col gap-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="normal-case text-sm font-semibold text-foreground">
                          {platform.name}
                        </span>
                        <span className="mb-chip h-6 text-xs">
                          <span
                            className="mb-dot"
                            style={{ background: TONE_COLOR[badge.tone] }}
                            aria-hidden="true"
                          />
                          {badge.label}
                        </span>
                      </div>
                      <span className="text-xs text-muted-foreground">
                        {descriptionMessagerie(platform.id, platform.description)}
                      </span>
                      <RelayManagedNote platform={platform} />
                      {platform.error_message && (
                        <span className="text-xs text-destructive">
                          {platform.error_message}
                        </span>
                      )}
                      {platform.ingress_url && (
                        <span className="text-xs text-muted-foreground break-all">
                          URL de rappel (écouteur partagé) :{" "}
                          <code className="font-mono">{platform.ingress_url}</code>
                        </span>
                      )}
                    </div>
                  </div>

                  {!viaRelay && (
                  <div className="flex items-center gap-2 shrink-0 self-start sm:self-center">
                    <div className="flex items-center gap-1.5">
                      {busy ? (
                        <Spinner className="text-sm" />
                      ) : (
                        <Switch
                          checked={platform.enabled}
                          onCheckedChange={() => void handleToggle(platform)}
                          aria-label={`Activer ${platform.name}`}
                          disabled={platform.disabled_by_relay}
                          aria-describedby={
                            platform.disabled_by_relay ? `relay-note-${platform.id}` : undefined
                          }
                        />
                      )}
                    </div>
                    <Button
                      ghost
                      size="sm"
                      onClick={() => handleTest(platform)}
                      disabled={testingId === platform.id}
                      prefix={
                        testingId === platform.id ? (
                          <Spinner />
                        ) : (
                          <PlugZap className="h-4 w-4" />
                        )
                      }
                    >
                      Tester
                    </Button>
                    {platform.id !== "telegram" && (
                      <Button
                        size="sm"
                        onClick={() => openConfig(platform)}
                        prefix={<Settings2 className="h-4 w-4" />}
                      >
                        Configurer
                      </Button>
                    )}
                  </div>
                  )}
                </div>
                {platform.relay_fronted && (
                  <RelayLinkPanel platform={platform} showToast={showToast} />
                )}
                {platform.id === "telegram" && !viaRelay && (
                  <TelegramOnboardingPanel
                    onManualSetup={() => openConfig(platform)}
                    onChanged={load}
                    onRestartNeeded={() => setRestartNeeded(true)}
                    platform={platform}
                    setRestartNeeded={setRestartNeeded}
                    showToast={showToast}
                  />
                )}
                {platform.id === "whatsapp" && !viaRelay && (
                  <WhatsAppOnboardingPanel
                    onChanged={load}
                    onRestartNeeded={() => setRestartNeeded(true)}
                    platform={platform}
                    setRestartNeeded={setRestartNeeded}
                    showToast={showToast}
                  />
                )}
            </section>
          );
        })}
      </div>
    </div>
  );
}

export function WhatsAppOnboardingPanel({
  onChanged,
  onRestartNeeded,
  platform,
  setRestartNeeded,
  showToast,
}: {
  onChanged: () => Promise<void>;
  onRestartNeeded: () => void;
  platform: MessagingPlatform;
  setRestartNeeded: (needed: boolean) => void;
  showToast: (message: string, type: "success" | "error") => void;
}) {
  const configuredMode = useMemo(
    () => normalizeWhatsAppMode(platform.whatsapp_setup?.mode),
    [platform.whatsapp_setup?.mode],
  );
  const [setup, setSetup] = useState<WhatsAppOnboardingStartResponse | null>(
    null,
  );
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [phase, setPhase] = useState<
    "idle" | "starting" | "waiting" | "connected" | "applying"
  >("idle");
  const [mode, setMode] = useState<"bot" | "self-chat">(
    configuredMode ?? "bot",
  );
  const [allowedUsers, setAllowedUsers] = useState("");
  const [confirmRepair, setConfirmRepair] = useState(false);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!setup && phase === "idle" && configuredMode) {
      setMode(configuredMode);
    }
  }, [configuredMode, phase, setup]);

  const updateQr = useCallback(async (payload?: string | null) => {
    if (!payload) return;
    const dataUrl = await QRCode.toDataURL(payload, {
      errorCorrectionLevel: "M",
      margin: 3,
      width: 240,
    });
    setQrDataUrl(dataUrl);
  }, []);

  useEffect(() => {
    if (!setup || phase !== "waiting") return;
    let cancelled = false;
    let timeout: ReturnType<typeof setTimeout> | null = null;

    const poll = async () => {
      try {
        const status = await api.getWhatsAppOnboardingStatus(setup.pairing_id);
        if (cancelled) return;
        setSetup(status);
        if (status.qr_payload && status.qr_payload !== setup.qr_payload) {
          await updateQr(status.qr_payload);
        }
        if (cancelled) return;
        if (status.status === "connected") {
          setPhase("connected");
          setError("");
          return;
        }
        if (status.status === "error") {
          setError(status.error || "La configuration de WhatsApp a échoué. Réessayez l'appairage par QR code.");
          setSetup(null);
          setQrDataUrl("");
          setPhase("idle");
          return;
        }
        setError("");
        timeout = setTimeout(poll, 1500);
      } catch (pollError) {
        if (cancelled) return;
        const expiresAt = Date.parse(setup.expires_at);
        const expired =
          Number.isFinite(expiresAt) && Date.now() >= expiresAt;
        if (isTerminalWhatsAppOnboardingError(pollError) || expired) {
          setSetup(null);
          setQrDataUrl("");
          setPhase("idle");
          setError("Le QR code WhatsApp a expiré. Relancez l'appairage par QR code pour réessayer.");
          return;
        }
        setError(`Toujours en attente de WhatsApp. Nouvel essai après cette erreur : ${pollError}`);
        timeout = setTimeout(poll, 2000);
      }
    };

    timeout = setTimeout(poll, 1000);
    return () => {
      cancelled = true;
      if (timeout) clearTimeout(timeout);
    };
  }, [phase, setup, updateQr]);

  useEffect(() => {
    if (!setup) return;
    const timer = setInterval(() => setTick((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, [setup]);

  const resetSetup = () => {
    setSetup(null);
    setQrDataUrl("");
    setPhase("idle");
    setError("");
  };

  const start = async (resetSession = false) => {
    setConfirmRepair(false);
    setSetup(null);
    setPhase("starting");
    setError("");
    setQrDataUrl("");
    try {
      const res = await api.startWhatsAppOnboarding({
        mode,
        allowed_users: allowedUsers,
        reset_session: resetSession,
      });
      setSetup(res);
      if (res.qr_payload) {
        await updateQr(res.qr_payload);
      }
      if (res.status === "error") {
        setError(res.error || "La configuration de WhatsApp a échoué. Réessayez l'appairage par QR code.");
        setSetup(null);
        setPhase("idle");
      } else {
        setPhase(res.status === "connected" ? "connected" : "waiting");
      }
    } catch (startError) {
      setPhase("idle");
      setError(String(startError));
    }
  };

  const cancel = async () => {
    if (setup) {
      try {
        await api.cancelWhatsAppOnboarding(setup.pairing_id);
      } catch {
        /* local cleanup still wins */
      }
    }
    resetSetup();
  };

  const watchRestartOutcome = async () => {
    for (let i = 0; i < 20; i++) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      try {
        const st = await api.getActionStatus("gateway-restart", 5);
        if (st.running) continue;
        if (st.exit_code !== 0 && st.exit_code !== null) {
          onRestartNeeded();
          showToast(
            `Échec du redémarrage de la passerelle (code ${st.exit_code}). Redémarrez-la manuellement.`,
            "error",
          );
        }
        return;
      } catch {
        // transient fetch error; keep polling
      }
    }
  };

  const apply = async () => {
    if (!setup) return;
    setPhase("applying");
    setError("");
    try {
      const result = await api.applyWhatsAppOnboarding(setup.pairing_id, {
        mode,
        allowed_users: allowedUsers,
      });
      resetSetup();
      if (result.restart_started) {
        showToast("WhatsApp enregistré ; redémarrage de la passerelle…", "success");
        setRestartNeeded(false);
        setTimeout(() => void onChanged(), 4000);
        void watchRestartOutcome();
      } else {
        onRestartNeeded();
        const detail = result.restart_error ? ` : ${result.restart_error}` : ".";
        showToast(`WhatsApp enregistré, mais le redémarrage de la passerelle a échoué${detail}`, "error");
      }
      await onChanged();
    } catch (applyError) {
      setPhase("connected");
      setError(String(applyError));
    }
  };

  const expiresIn = useMemo(
    () => (setup ? formatExpiry(setup.expires_at) : ""),
    // tick keeps the memo fresh without recalculating on every render branch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [setup, tick],
  );
  const setupStatusLabel =
    setup?.status === "installing"
      ? "préparation"
      : setup?.status === "starting"
        ? "démarrage"
        : "en attente";
  const setupHelp =
    phase === "connected" || phase === "applying"
      ? "WhatsApp est associé, mais Mbiling n'écoute pas encore. Enregistrez et redémarrez la passerelle pour terminer."
      : setup?.status === "installing"
        ? "Préparation du pont WhatsApp. Le QR code s'affichera ici dès qu'il sera prêt."
        : setup?.status === "starting"
          ? "Démarrage du pont d'appairage WhatsApp. Le QR code s'affichera ici dès qu'il sera prêt."
          : "Ouvrez WhatsApp sur votre téléphone, allez dans Appareils connectés et scannez depuis cet écran. Ce QR code n'est pas une adresse web.";
  const linkedAccountLabel = setup?.account_phone
    ? `+${setup.account_phone}`
    : setup?.account_name || setup?.account_id || "";
  const linkedAccountDetail =
    setup?.account_phone || setup?.account_id
      ? "Mbiling est maintenant connecté à ce compte WhatsApp."
      : "Mbiling est connecté au compte WhatsApp qui a scanné le QR code.";
  const linkedAccountChatUrl = setup?.account_phone
    ? `https://wa.me/${setup.account_phone}`
    : "";
  const messageInstruction =
    mode === "self-chat"
      ? "Après le redémarrage, ouvrez la discussion avec vous-même sur le compte associé et envoyez un message à Mbiling."
      : "Après le redémarrage, depuis un autre compte WhatsApp, ouvrez une discussion avec le compte associé et envoyez un message à Mbiling.";
  const hasSavedAllowedUsers = Boolean(platform.whatsapp_setup?.allowed_users_set);
  const pairingInstruction =
    mode === "self-chat" && !allowedUsers.trim()
      ? hasSavedAllowedUsers
        ? "Mbiling conservera la liste des numéros autorisés déjà enregistrée."
        : "En mode discussion avec soi-même, le compte associé sera autorisé automatiquement à l'enregistrement."
      : !allowedUsers.trim() && hasSavedAllowedUsers
        ? "Mbiling conservera la liste des numéros autorisés déjà enregistrée."
        : "Si aucun numéro autorisé n'a été saisi, Mbiling répond par un code d'appairage. Approuvez-le depuis la page Appareils.";
  const pairingBusy = ["starting", "waiting", "applying"].includes(phase);

  return (
    <div className="rounded-lg border border-border bg-background/35 p-4">
      <div className="grid gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            onClick={() => void start()}
            disabled={pairingBusy}
            prefix={phase === "starting" ? <Spinner /> : <QrCode className="h-4 w-4" />}
          >
            {phase === "starting" ? "Démarrage…" : "Appairer par QR code"}
          </Button>
          <Button
            size="sm"
            outlined
            onClick={() => setConfirmRepair(true)}
            disabled={pairingBusy}
          >
            Réappairer par QR code
          </Button>
          {platform.configured && (
            <span className="text-xs text-muted-foreground">
              Des paramètres WhatsApp sont déjà configurés.
            </span>
          )}
        </div>

        <ConfirmDialog
          open={confirmRepair}
          title="Remplacer la liaison WhatsApp enregistrée ?"
          description="À utiliser si WhatsApp s'est déconnecté ou a retiré cet appareil associé. Désactivez d'abord WhatsApp et redémarrez la passerelle. L'ancienne session sera conservée dans une sauvegarde privée. Scannez le nouveau QR code depuis Appareils connectés sur votre téléphone, puis cliquez sur « Enregistrer et redémarrer » pour réactiver WhatsApp."
          confirmLabel="Sauvegarder et réappairer"
          cancelLabel="Annuler"
          destructive
          onCancel={() => setConfirmRepair(false)}
          onConfirm={() => void start(true)}
        />

        <div className="flex flex-col gap-3 lg:flex-row lg:items-end">
          <div className="grid gap-1.5">
            <span className="text-xs uppercase tracking-[0.12em] text-muted-foreground">
              Mode
            </span>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                outlined={mode !== "bot"}
                onClick={() => setMode("bot")}
                disabled={phase === "waiting" || phase === "applying"}
              >
                Bot
              </Button>
              <Button
                size="sm"
                outlined={mode !== "self-chat"}
                onClick={() => setMode("self-chat")}
                disabled={phase === "waiting" || phase === "applying"}
              >
                Discussion avec soi-même
              </Button>
            </div>
          </div>
          <div className="grid min-w-0 flex-1 gap-1.5">
            <Label htmlFor="whatsapp-allowed-users">Numéros WhatsApp autorisés</Label>
            <Input
              id="whatsapp-allowed-users"
              value={allowedUsers}
              onChange={(event) => setAllowedUsers(event.target.value)}
              disabled={phase === "waiting" || phase === "applying"}
              placeholder="15551234567,15557654321"
            />
          </div>
        </div>

        {error && (
          <div className="border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {error}
          </div>
        )}

        {setup && (
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_260px]">
            <div className="grid gap-3">
              <div className="flex flex-wrap items-center gap-2">
                {phase === "connected" || phase === "applying" ? (
                  <Badge tone="success">Connecté</Badge>
                ) : (
                  <Badge tone="warning">{setupStatusLabel}</Badge>
                )}
                <Badge tone={expiresIn === "expiré" ? "destructive" : "outline"}>
                  {expiresIn}
                </Badge>
              </div>

              <div className="text-sm text-muted-foreground">{setupHelp}</div>

              {phase === "waiting" && (
                <div className="text-xs text-muted-foreground">
                  Après l'enregistrement, les inconnus qui écrivent en privé reçoivent
                  un code d'appairage Mbiling, sauf si leur numéro est déjà autorisé.
                </div>
              )}

              {(phase === "connected" || phase === "applying") && (
                <div className="grid gap-3">
                  <div className="border border-border bg-background/45 p-3 text-sm">
                    <div className="font-medium">
                      {linkedAccountLabel
                        ? `Associé à ${linkedAccountLabel}`
                        : "Appareil WhatsApp associé"}
                    </div>
                    <div className="mt-1 text-muted-foreground">{linkedAccountDetail}</div>
                    <ol className="mt-3 list-decimal space-y-1 pl-5 text-muted-foreground">
                      <li>Enregistrez et redémarrez la passerelle.</li>
                      <li>{messageInstruction}</li>
                      <li>{pairingInstruction}</li>
                    </ol>
                    {linkedAccountChatUrl && (
                      <a
                        className="mt-3 inline-flex items-center gap-1 text-sm text-primary underline-offset-4 hover:underline"
                        href={linkedAccountChatUrl}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Ouvrir la discussion
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      onClick={() => void apply()}
                      disabled={phase === "applying"}
                      prefix={phase === "applying" ? <Spinner /> : <Save className="h-4 w-4" />}
                    >
                      {phase === "applying" ? "Enregistrement…" : "Enregistrer et redémarrer"}
                    </Button>
                    <Button size="sm" ghost onClick={() => void cancel()}>
                      Annuler
                    </Button>
                  </div>
                </div>
              )}
            </div>

            <div className="flex flex-col items-center justify-center gap-3">
              {qrDataUrl ? (
                <img
                  src={qrDataUrl}
                  alt="QR code de configuration WhatsApp"
                  className="h-60 w-60 bg-white p-2"
                />
              ) : phase === "connected" || phase === "applying" ? (
                <div className="flex h-60 w-60 flex-col items-center justify-center gap-2 border border-border bg-background/50 p-4 text-center">
                  <Badge tone="success">Associé</Badge>
                  <div className="text-sm text-muted-foreground">
                    {linkedAccountLabel || "Session WhatsApp existante trouvée"}
                  </div>
                </div>
              ) : (
                <div className="flex h-60 w-60 flex-col items-center justify-center gap-3 border border-border bg-background/50 p-4 text-center">
                  <Spinner className="text-2xl" />
                  <div className="text-xs text-muted-foreground">
                    En attente du QR code de WhatsApp…
                  </div>
                </div>
              )}
              {phase === "waiting" && (
                <span className="text-center text-xs text-muted-foreground">
                  Scannez depuis Appareils connectés dans WhatsApp, pas avec l'appareil photo.
                </span>
              )}
              <Button size="sm" ghost onClick={() => void cancel()}>
                Annuler
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function TelegramOnboardingPanel({
  onManualSetup,
  onChanged,
  onRestartNeeded,
  platform,
  setRestartNeeded,
  showToast,
}: {
  onManualSetup: () => void;
  onChanged: () => Promise<void>;
  onRestartNeeded: () => void;
  platform: MessagingPlatform;
  setRestartNeeded: (needed: boolean) => void;
  showToast: (message: string, type: "success" | "error") => void;
}) {
  const [setup, setSetup] = useState<TelegramOnboardingStartResponse | null>(
    null,
  );
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [phase, setPhase] = useState<
    "idle" | "starting" | "waiting" | "ready" | "applying"
  >("idle");
  const [botUsername, setBotUsername] = useState<string | null>(null);
  const [allowedIds, setAllowedIds] = useState<string[]>([]);
  const [detectedOwnerId, setDetectedOwnerId] = useState<string | null>(null);
  const [newAllowedId, setNewAllowedId] = useState("");
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!setup || phase !== "waiting") return;
    let cancelled = false;
    let timeout: ReturnType<typeof setTimeout> | null = null;

    const poll = async () => {
      try {
        const status = await api.getTelegramOnboardingStatus(setup.pairing_id);
        if (cancelled) return;
        if (status.status === "ready") {
          setPhase("ready");
          setBotUsername(status.bot_username ?? null);
          setError("");
          if (
            status.owner_user_id &&
            TELEGRAM_USER_ID_RE.test(status.owner_user_id)
          ) {
            setDetectedOwnerId(status.owner_user_id);
            setAllowedIds([status.owner_user_id]);
          }
          return;
        }
        setError("");
        timeout = setTimeout(poll, 2000);
      } catch (pollError) {
        if (cancelled) return;

        const expiresAt = Date.parse(setup.expires_at);
        const expired =
          Number.isFinite(expiresAt) && Date.now() >= expiresAt;
        if (isTerminalTelegramOnboardingError(pollError) || expired) {
          setSetup(null);
          setQrDataUrl("");
          setPhase("idle");
          setError("L'appairage Telegram a expiré. Relancez la création par QR code pour réessayer.");
          return;
        }

        setError(`Toujours en attente de Telegram. Nouvel essai après cette erreur : ${pollError}`);
        timeout = setTimeout(poll, 2000);
      }
    };

    timeout = setTimeout(poll, 1200);
    return () => {
      cancelled = true;
      if (timeout) clearTimeout(timeout);
    };
  }, [phase, setup]);

  useEffect(() => {
    if (!setup) return;
    const timer = setInterval(() => setTick((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, [setup]);

  const resetSetup = () => {
    setSetup(null);
    setQrDataUrl("");
    setPhase("idle");
    setBotUsername(null);
    setAllowedIds([]);
    setDetectedOwnerId(null);
    setNewAllowedId("");
    setError("");
  };

  const start = async () => {
    setPhase("starting");
    setError("");
    setBotUsername(null);
    setAllowedIds([]);
    setDetectedOwnerId(null);
    setNewAllowedId("");
    try {
      const res = await api.startTelegramOnboarding({ bot_name: "Mbiling" });
      const dataUrl = await QRCode.toDataURL(res.qr_payload, {
        errorCorrectionLevel: "M",
        margin: 1,
        width: 224,
      });
      setSetup(res);
      setQrDataUrl(dataUrl);
      setPhase("waiting");
    } catch (startError) {
      setPhase("idle");
      setError(String(startError));
    }
  };

  const cancel = async () => {
    if (setup) {
      try {
        await api.cancelTelegramOnboarding(setup.pairing_id);
      } catch {
        /* local cleanup still wins */
      }
    }
    resetSetup();
  };

  const addAllowedId = () => {
    const trimmed = newAllowedId.trim();
    if (!TELEGRAM_USER_ID_RE.test(trimmed)) {
      setError("Les identifiants Telegram autorisés doivent être numériques.");
      return;
    }
    setError("");
    setAllowedIds((ids) => (ids.includes(trimmed) ? ids : [...ids, trimmed]));
    setNewAllowedId("");
  };

  // restart_started only means the `mbiling gateway restart` child spawned —
  // not that the restart will succeed (e.g. systemd linger missing, service
  // manager failure). Poll the action status briefly and surface a non-zero
  // exit via the manual-restart banner. Note: in no-service installs the
  // child becomes the foreground gateway and never exits, so "still running
  // when the window closes" counts as success.
  const watchRestartOutcome = async () => {
    for (let i = 0; i < 20; i++) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      try {
        const st = await api.getActionStatus("gateway-restart", 5);
        if (st.running) continue;
        if (st.exit_code !== 0 && st.exit_code !== null) {
          onRestartNeeded();
          showToast(
            `Échec du redémarrage de la passerelle (code ${st.exit_code}). Redémarrez-la manuellement.`,
            "error",
          );
        }
        return;
      } catch {
        // transient fetch error; keep polling
      }
    }
  };

  const apply = async () => {
    if (!setup) return;
    if (allowedIds.length === 0) {
      setError("Ajoutez au moins un identifiant Telegram autorisé.");
      return;
    }
    setPhase("applying");
    setError("");
    try {
      const result = await api.applyTelegramOnboarding(setup.pairing_id, {
        allowed_user_ids: allowedIds,
      });
      resetSetup();
      if (result.restart_started) {
        showToast("Telegram enregistré ; redémarrage de la passerelle…", "success");
        setRestartNeeded(false);
        setTimeout(() => void onChanged(), 4000);
        void watchRestartOutcome();
      } else if (result.restart_started === undefined && result.needs_restart) {
        try {
          await api.restartGateway();
          showToast("Telegram enregistré ; redémarrage de la passerelle…", "success");
          setRestartNeeded(false);
          setTimeout(() => void onChanged(), 4000);
        } catch (restartError) {
          onRestartNeeded();
          showToast(`Telegram enregistré, mais le redémarrage de la passerelle a échoué : ${restartError}`, "error");
        }
      } else {
        onRestartNeeded();
        const detail = result.restart_error ? ` : ${result.restart_error}` : ".";
        showToast(`Telegram enregistré, mais le redémarrage de la passerelle a échoué${detail}`, "error");
      }
      await onChanged();
    } catch (applyError) {
      setPhase("ready");
      setError(String(applyError));
    }
  };

  const expiresIn = useMemo(
    () => (setup ? formatExpiry(setup.expires_at) : ""),
    // tick keeps the memo fresh without recalculating on every render branch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [setup, tick],
  );

  return (
    <div className="rounded-lg border border-border bg-background/35 p-4">
      <div className="grid gap-1">
        <span className="font-mondwest text-sm text-foreground">
          Choisissez comment connecter votre bot Telegram
        </span>
        <span className="text-xs text-muted-foreground">
          Les deux options connectent un bot que vous contrôlez et n'enregistrent ses
          identifiants que dans cette installation Mbiling.
        </span>
      </div>

      <div className="mt-4 grid gap-4 sm:grid-cols-2 sm:divide-x sm:divide-border">
        <div className="grid content-start gap-3 sm:pr-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium uppercase text-foreground">
              Configuration rapide
            </span>
            <Badge tone="success">recommandé</Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            Scannez un QR code et confirmez dans Telegram. Mbiling crée le bot et
            détecte automatiquement votre identifiant Telegram.
          </p>
          <Button
            size="sm"
            className="w-fit"
            onClick={() => void start()}
            disabled={phase !== "idle"}
            prefix={phase === "starting" ? <Spinner /> : <QrCode className="h-4 w-4" />}
          >
            {phase === "starting" ? "Démarrage…" : "Créer par QR code"}
          </Button>
        </div>

        <div className="grid content-start gap-3 border-t border-border pt-4 sm:border-t-0 sm:pl-4 sm:pt-0">
          <span className="text-xs font-medium uppercase text-foreground">
            Utiliser votre propre bot
          </span>
          <p className="text-xs text-muted-foreground">
            Créez un bot avec @BotFather, ou connectez celui que vous avez déjà, en
            saisissant son jeton et en choisissant qui peut l'utiliser.
          </p>
          <Button
            size="sm"
            outlined
            className="w-fit"
            onClick={onManualSetup}
            disabled={phase !== "idle"}
            prefix={<Bot className="h-4 w-4" />}
          >
            Configuration manuelle
          </Button>
        </div>
      </div>

      {platform.configured && (
        <div className="mt-4 border-t border-border pt-3 text-xs text-muted-foreground">
          Des identifiants Telegram sont déjà configurés. Une nouvelle configuration par
          QR code ou un nouveau jeton remplacera le bot actuel à l'enregistrement.
        </div>
      )}

      {phase !== "idle" && (
        <div className="mt-4 border-t border-border pt-4">
          <span className="text-xs text-muted-foreground">
            Terminez ou annulez la configuration par QR code en cours avant de changer de méthode.
          </span>
        </div>
      )}

      {error && (
        <div className="mt-3 border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </div>
      )}

      {setup && qrDataUrl && (
        <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_260px]">
          <div className="grid gap-3">
            {(phase === "ready" || phase === "applying") && (
              <div className="grid gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="success">Prêt</Badge>
                  {botUsername && (
                    <span className="font-courier text-sm text-muted-foreground">
                      @{botUsername}
                    </span>
                  )}
                </div>

                <div className="grid gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs uppercase tracking-[0.12em] text-muted-foreground">
                      Utilisateurs autorisés
                    </span>
                    {detectedOwnerId && allowedIds.includes(detectedOwnerId) && (
                      <Badge tone="success">propriétaire détecté</Badge>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {allowedIds.map((id) => (
                      <button
                        key={id}
                        type="button"
                        aria-label={`Retirer ${id}`}
                        title={`Retirer ${id}`}
                        className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-1 font-courier text-xs text-foreground hover:border-destructive/50"
                        onClick={() =>
                          setAllowedIds((ids) =>
                            ids.filter((existing) => existing !== id),
                          )
                        }
                      >
                        {id}
                        <X className="h-3 w-3" />
                      </button>
                    ))}
                    {allowedIds.length === 0 && (
                      <span className="text-sm text-muted-foreground">
                        Ajoutez au moins un identifiant Telegram.
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-col gap-2 sm:flex-row">
                  <Input
                    value={newAllowedId}
                    onChange={(event) => setNewAllowedId(event.target.value)}
                    placeholder="Identifiant Telegram"
                    className="font-courier"
                  />
                  <Button size="sm" outlined onClick={addAllowedId} prefix={<Check />}>
                    Ajouter
                  </Button>
                </div>

                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    onClick={() => void apply()}
                    disabled={phase === "applying"}
                    prefix={phase === "applying" ? <Spinner /> : <Save className="h-4 w-4" />}
                  >
                    {phase === "applying" ? "Enregistrement…" : "Enregistrer et redémarrer"}
                  </Button>
                  <Button size="sm" ghost onClick={() => void cancel()}>
                    Annuler
                  </Button>
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-col items-center justify-center gap-3">
            <img
              src={qrDataUrl}
              alt="QR code de configuration Telegram"
              className="h-56 w-56 bg-white p-2"
            />
            <div className="flex flex-wrap items-center justify-center gap-2 text-sm">
              <Badge tone={expiresIn === "expiré" ? "destructive" : "outline"}>
                {expiresIn}
              </Badge>
              {phase === "waiting" && <Badge tone="warning">en attente</Badge>}
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              <a
                href={setup.deep_link}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-border px-3 text-xs text-foreground hover:border-foreground/40"
              >
                <ExternalLink className="h-4 w-4" />
                Ouvrir Telegram
              </a>
              <Button size="sm" ghost onClick={() => void cancel()}>
                Annuler
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
