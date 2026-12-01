import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import { Check, Inbox, RotateCw, ShieldCheck, Trash2, Users, X } from "lucide-react";
import { Button } from "@nous-research/ui/ui/components/button";
import { Spinner } from "@nous-research/ui/ui/components/spinner";
import { H2 } from "@nous-research/ui/ui/components/typography/h2";
import { api } from "@/lib/api";
import type { PairingResponse, PairingUser } from "@/lib/api";
import { DeleteConfirmDialog } from "@/components/DeleteConfirmDialog";
import { useToast } from "@nous-research/ui/hooks/use-toast";
import { useConfirmDelete } from "@nous-research/ui/hooks/use-confirm-delete";
import { Toast } from "@nous-research/ui/ui/components/toast";
import { usePageHeader } from "@/contexts/usePageHeader";
import { errorMessage } from "@/lib/api-error";

function getUserKey(user: PairingUser): string {
  return `${user.platform}:${user.user_id}`;
}

function splitUserKey(key: string): { platform: string; user_id: string } {
  const idx = key.indexOf(":");
  if (idx === -1) return { platform: "", user_id: key };
  return { platform: key.slice(0, idx), user_id: key.slice(idx + 1) };
}

function getUserLabel(user: PairingUser): string {
  return user.user_name || user.user_id;
}

export default function PairingPage() {
  const [pending, setPending] = useState<PairingUser[]>([]);
  const [approved, setApproved] = useState<PairingUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [approving, setApproving] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);
  const { toast, showToast } = useToast();
  const { setEnd } = usePageHeader();

  const loadPairing = useCallback(() => {
    api
      .getPairing()
      .then((res: PairingResponse) => {
        setPending(res.pending);
        setApproved(res.approved);
      })
      .catch(() =>
        showToast(
          "Impossible de charger les demandes d'appairage. Actualisez la page pour réessayer.",
          "error",
        ),
      )
      .finally(() => setLoading(false));
  }, [showToast]);

  useEffect(() => {
    loadPairing();
  }, [loadPairing]);

  const handleApprove = async (user: PairingUser) => {
    if (!user.request_id) {
      showToast("Demande d'appairage introuvable. Actualisez la liste.", "error");
      return;
    }
    const key = getUserKey(user);
    setApproving(key);
    try {
      await api.approvePairing(user.platform, user.request_id);
      showToast(`Accès approuvé : « ${getUserLabel(user)} »`, "success");
      loadPairing();
    } catch (e) {
      showToast(`Impossible d'approuver la demande d'appairage : ${errorMessage(e)}`, "error");
    } finally {
      setApproving(null);
    }
  };

  const handleClearPending = async () => {
    if (!window.confirm("Effacer toutes les demandes d'appairage en attente ?")) return;
    setClearing(true);
    try {
      const res = await api.clearPendingPairing();
      showToast(`${res.cleared} demande(s) en attente effacée(s)`, "success");
      loadPairing();
    } catch (e) {
      showToast(`Impossible d'effacer les demandes en attente : ${errorMessage(e)}`, "error");
    } finally {
      setClearing(false);
    }
  };

  const userRevoke = useConfirmDelete({
    onDelete: useCallback(
      async (key: string) => {
        const { platform, user_id } = splitUserKey(key);
        const user = approved.find((u) => getUserKey(u) === key);
        try {
          await api.revokePairing(platform, user_id);
          showToast(
            `Accès retiré : « ${user ? getUserLabel(user) : user_id} »`,
            "success",
          );
          loadPairing();
        } catch (e) {
          showToast(`Impossible de retirer l'accès : ${errorMessage(e)}`, "error");
          throw e;
        }
      },
      [approved, loadPairing, showToast],
    ),
  });

  // Put "Clear pending" button in page header
  useLayoutEffect(() => {
    setEnd(
      <Button
        size="sm"
        onClick={handleClearPending}
        disabled={clearing}
        prefix={clearing ? <Spinner /> : <Trash2 className="h-4 w-4" />}
      >
        Effacer les demandes en attente
      </Button>,
    );
    return () => {
      setEnd(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setEnd, clearing]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24">
        <Spinner className="text-2xl text-primary" />
      </div>
    );
  }

  const pendingRevokeUser = userRevoke.pendingId
    ? approved.find((u) => getUserKey(u) === userRevoke.pendingId)
    : null;

  return (
    <div className="flex flex-col gap-6">
      <Toast toast={toast} />

      <DeleteConfirmDialog
        open={userRevoke.isOpen}
        onCancel={userRevoke.cancel}
        onConfirm={userRevoke.confirm}
        title="Retirer l'accès"
        description={
          pendingRevokeUser
            ? `« ${getUserLabel(pendingRevokeUser)} » ne pourra plus parler à votre agent. Cette action est définitive.`
            : "Cet utilisateur ne pourra plus parler à votre agent. Cette action est définitive."
        }
        confirmLabel="Retirer l'accès"
        cancelLabel="Annuler"
        loading={userRevoke.isDeleting}
      />

      <p className="text-sm text-muted-foreground">
        Quand une personne non autorisée écrit à votre agent depuis une messagerie, elle
        reçoit un code d'appairage et sa demande apparaît ici. Approuvez-la pour lui donner
        accès.
      </p>

      {/* Pending requests */}
      <section className="flex flex-col gap-3">
        <H2
          variant="sm"
          className="flex items-center gap-2 text-muted-foreground"
        >
          <Users className="h-4 w-4" />
          Demandes en attente ({pending.length})
        </H2>

        {pending.length === 0 ? (
          <div className="mb-card flex flex-col items-center gap-3 px-4 py-10 text-center">
            <Inbox className="h-6 w-6 text-muted-foreground" />
            <p className="max-w-md text-sm text-muted-foreground">
              Aucune demande en attente. Les nouvelles demandes d'appairage s'affichent ici
              dès qu'une personne inconnue écrit à votre agent.
            </p>
            <Button
              size="sm"
              ghost
              onClick={loadPairing}
              prefix={<RotateCw className="h-4 w-4" />}
            >
              Actualiser
            </Button>
          </div>
        ) : (
          <ul className="mb-card divide-y divide-border">
            {pending.map((user) => {
              const key = getUserKey(user);
              return (
                <li key={key} className="flex items-center gap-4 px-4 py-3">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <span className="mb-chip h-6 text-xs">{user.platform}</span>
                      <span className="font-medium text-sm truncate">
                        {getUserLabel(user)}
                      </span>
                    </div>
                    <div className="flex items-center gap-4 text-xs text-muted-foreground">
                      <span className="truncate font-mono">{user.user_id}</span>
                      {typeof user.age_minutes === "number" && (
                        <span>il y a {user.age_minutes} min</span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <Button
                      size="sm"
                      onClick={() => handleApprove(user)}
                      disabled={approving === key || !user.request_id}
                      prefix={
                        approving === key ? (
                          <Spinner />
                        ) : (
                          <Check className="h-4 w-4" />
                        )
                      }
                    >
                      Approuver
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Approved users */}
      <section className="flex flex-col gap-3">
        <H2
          variant="sm"
          className="flex items-center gap-2 text-muted-foreground"
        >
          <ShieldCheck className="h-4 w-4" />
          Accès approuvés ({approved.length})
        </H2>

        {approved.length === 0 ? (
          <div className="mb-card flex flex-col items-center gap-3 px-4 py-10 text-center">
            <ShieldCheck className="h-6 w-6 text-muted-foreground" />
            <p className="max-w-md text-sm text-muted-foreground">
              Aucun accès approuvé pour l'instant. Approuvez une demande en attente pour
              autoriser une personne à parler à votre agent.
            </p>
          </div>
        ) : (
          <ul className="mb-card divide-y divide-border">
            {approved.map((user) => {
              const key = getUserKey(user);
              return (
                <li key={key} className="flex items-center gap-4 px-4 py-3">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <span className="mb-chip h-6 text-xs">{user.platform}</span>
                      <span className="font-medium font-mono text-sm truncate">
                        {user.user_id}
                      </span>
                    </div>
                    {user.user_name && (
                      <div className="text-xs text-muted-foreground truncate">
                        {user.user_name}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <Button
                      ghost
                      size="icon"
                      title="Retirer l'accès"
                      aria-label={`Retirer l'accès de ${getUserLabel(user)}`}
                      className="text-destructive"
                      onClick={() => userRevoke.requestDelete(key)}
                    >
                      <X />
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
