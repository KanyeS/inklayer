import type { StoragePreviewResponse } from "@inklayer/api";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@inklayer/ui/components/alert-dialog";
import { Button } from "@inklayer/ui/components/button";
import { Checkbox } from "@inklayer/ui/components/checkbox";
import { Spinner } from "@inklayer/ui/components/spinner";
import { TriangleAlert } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { ErrorText } from "@/components/Layout";
import { ApiError } from "@/lib/api";
import { formatBytes } from "@/lib/format";
import { refreshAll } from "@/lib/query";
import { type StorageScope, storageApi } from "@/lib/storage";

const SHOWN = 10;

/**
 * The warning before anything is deleted to free space: asks the server what the selection would delete and what people
 * would notice, lists it, and deletes only once the admin ticks that they understand. The server refuses the delete if
 * anything about the selection changed since this preview, and the dialog then shows the new preview.
 */
export function DeleteImpactDialog({
  scope,
  itemIds,
  open,
  onOpenChange,
  onDeleted,
}: {
  scope: StorageScope;
  itemIds: string[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDeleted: (freed: number) => void;
}) {
  const [preview, setPreview] = useState<StoragePreviewResponse | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [understood, setUnderstood] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Keyed by value, not identity, so a parent re-rendering with an equal selection doesn't ask again.
  const orgId = scope.orgId;
  const selection = itemIds.join("\n");
  const load = useCallback(async () => {
    setPreview(null);
    setError(null);
    setUnderstood(false);
    try {
      setPreview(await storageApi.preview({ orgId }, selection.split("\n")));
    } catch (e) {
      setError(e as Error);
    }
  }, [orgId, selection]);

  useEffect(() => {
    if (!open) return;
    setNotice(null);
    setShowAll(false);
    void load();
  }, [open, load]);

  const remove = async () => {
    if (!preview) return;
    setDeleting(true);
    setError(null);
    try {
      const done = await storageApi.delete(scope, itemIds, preview.confirmToken);
      onDeleted(done.bytesFreed);
      onOpenChange(false);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        setNotice(`${e.message} Here's what would be deleted now.`);
        await load();
      } else setError(e as Error);
    } finally {
      setDeleting(false);
      void refreshAll();
    }
  };

  const items = preview?.items ?? [];
  const shown = showAll ? items : items.slice(0, SHOWN);
  const extra = items.length - itemIds.length;

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="sm:max-w-xl">
        <AlertDialogHeader>
          <AlertDialogTitle>
            {preview ? `Permanently delete ${formatBytes(preview.bytesFreed)}?` : "Checking what would be deleted…"}
          </AlertDialogTitle>
          <AlertDialogDescription>
            Read what will be lost before you go on. Nothing has been deleted yet.
          </AlertDialogDescription>
        </AlertDialogHeader>

        {notice && (
          <p className="rounded-md bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-300">{notice}</p>
        )}
        <ErrorText error={error} />
        {!preview && !error && (
          <div className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
            <Spinner /> Working out what goes with it…
          </div>
        )}

        {preview && (
          <div className="flex max-h-[55vh] flex-col gap-4 overflow-y-auto text-sm">
            <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3">
              <p className="mb-2 flex items-center gap-2 font-medium text-destructive">
                <TriangleAlert className="size-4" /> What people will notice
              </p>
              <ul className="list-disc space-y-1 pl-5">
                {preview.consequences.map((c) => (
                  <li key={c} className={c === "This can't be undone." ? "font-medium" : undefined}>
                    {c}
                  </li>
                ))}
              </ul>
            </div>

            <div>
              <p className="mb-1 font-medium">
                {items.length === 1 ? "1 item" : `${items.length} items`}
                {extra > 0 && (
                  <span className="font-normal text-muted-foreground">
                    {" "}
                    (including {extra === 1 ? "1 that goes" : `${extra} that go`} with what you chose)
                  </span>
                )}
              </p>
              <ul className="divide-y rounded-md border">
                {shown.map((item) => (
                  <li key={item.id} className="flex items-baseline justify-between gap-3 px-3 py-1.5">
                    <span className="min-w-0">
                      <span className="block truncate">{item.title}</span>
                      {item.detail && (
                        <span className="block truncate text-xs text-muted-foreground">{item.detail}</span>
                      )}
                    </span>
                    <span className="shrink-0 tabular-nums text-muted-foreground">{formatBytes(item.size)}</span>
                  </li>
                ))}
              </ul>
              {items.length > SHOWN && (
                <Button variant="link" size="sm" className="px-0" onClick={() => setShowAll(!showAll)}>
                  {showAll ? "Show fewer" : `Show all ${items.length}`}
                </Button>
              )}
            </div>

            <label htmlFor="storage-understood" className="flex cursor-pointer items-start gap-2">
              <Checkbox
                id="storage-understood"
                className="mt-0.5"
                checked={understood}
                onCheckedChange={(checked) => setUnderstood(checked === true)}
              />
              <span>I understand these will be deleted for good and can't be brought back.</span>
            </label>
          </div>
        )}

        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <Button variant="destructive" disabled={!preview || !understood || deleting} onClick={() => void remove()}>
            {deleting && <Spinner data-icon="inline-start" />}
            {preview ? `Delete ${formatBytes(preview.bytesFreed)}` : "Delete"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
