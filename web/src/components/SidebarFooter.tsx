import type { StatusResponse } from "@/lib/api";
import { cn } from "@/lib/utils";

/** Bottom line of the sidebar: product link, and the version when the server knows it
 *  (a build without version metadata reports "unknown", which says nothing to a user). */
export function SidebarFooter({ status }: SidebarFooterProps) {
  const version = status?.version && status.version !== "unknown" ? `v${status.version}` : null;

  return (
    <div
      className={cn(
        "flex shrink-0 items-center justify-between gap-2",
        "px-4 py-2.5",
        "border-t border-border text-xs text-muted-foreground",
      )}
    >
      <a
        href="https://mbiling.com"
        target="_blank"
        rel="noopener noreferrer"
        className="rounded-sm transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        mbiling.com
      </a>
      {version && <span className="font-mono-ui tabular-nums">{version}</span>}
    </div>
  );
}

interface SidebarFooterProps {
  status: StatusResponse | null;
}
