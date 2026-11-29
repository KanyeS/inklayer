import { Button } from "@inklayer/ui/components/button";
import { useQuery } from "@tanstack/react-query";
import { HardDrive, X } from "lucide-react";
import { useState } from "react";
import { formatBytes } from "@/lib/format";
import { Link } from "@/lib/router";
import { storageQueries } from "@/lib/storage";

const DISMISSED = "inklayer.storageWarningsDismissed";

/**
 * A banner for administrators whose storage is nearly or fully used, linking to the Storage page where they can free
 * space. Dismissing hides it until the numbers change (a new percentage shows it again).
 */
export function StorageWarnings({ enabled }: { enabled: boolean }) {
  const warnings = useQuery({ ...storageQueries.warnings(), enabled });
  const [dismissed, setDismissed] = useState(() => sessionStorage.getItem(DISMISSED) ?? "");
  const list = warnings.data ?? [];
  const key = list.map((w) => `${w.organizationId ?? "server"}:${w.percent}`).join(",");
  if (list.length === 0 || key === dismissed) return null;

  const dismiss = () => {
    sessionStorage.setItem(DISMISSED, key);
    setDismissed(key);
  };

  return (
    <div role="status" className="border-b border-amber-500/40 bg-amber-500/10 text-sm">
      <div className="mx-auto flex max-w-6xl items-start gap-3 px-5 py-2">
        <HardDrive className="mt-0.5 size-4 shrink-0 text-amber-600" />
        <ul className="flex-1 space-y-0.5">
          {list.map((w) => {
            const full = w.percent >= 100;
            const what = w.organizationId ? w.organizationName : "This server";
            const to = w.organizationId ? `/orgs/${w.organizationId}?tab=storage` : "/admin/storage";
            return (
              <li key={w.organizationId ?? "server"}>
                <span className="font-medium">{what}</span>{" "}
                {full
                  ? `is out of storage (${formatBytes(w.usedBytes)} of ${formatBytes(w.limitBytes)}): new screenshots, recordings and pictures are refused.`
                  : `has used ${w.percent}% of its storage (${formatBytes(w.usedBytes)} of ${formatBytes(w.limitBytes)}).`}{" "}
                <Link to={to} className="font-medium underline underline-offset-2">
                  Free up space
                </Link>
              </li>
            );
          })}
        </ul>
        <Button variant="ghost" size="icon-sm" aria-label="Hide storage warning" onClick={dismiss}>
          <X />
        </Button>
      </div>
    </div>
  );
}
