import type { StorageCategoryResponse, StorageItemResponse, StorageOrganizationResponse } from "@inklayer/api";
import { Badge } from "@inklayer/ui/components/badge";
import { Button } from "@inklayer/ui/components/button";
import { Checkbox } from "@inklayer/ui/components/checkbox";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@inklayer/ui/components/field";
import { Input } from "@inklayer/ui/components/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@inklayer/ui/components/table";
import { cn } from "@inklayer/ui/lib/utils";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { type FormEvent, useEffect, useMemo, useState } from "react";
import { DeleteImpactDialog } from "@/components/DeleteImpactDialog";
import { ErrorText, Loading, SectionTitle } from "@/components/Layout";
import { api } from "@/lib/api";
import { dateTime, formatBytes } from "@/lib/format";
import { useAction } from "@/lib/query";
import { Link } from "@/lib/router";
import { GB, itemLink, type StorageOverview, type StorageScope, storageApi, storageQueries } from "@/lib/storage";

/**
 * The Storage page: how much is stored against its cap, what takes the space, and deleting it, always after a preview of
 * what will be lost. Instance administrators see the whole server and set caps; an organisation's admins see their own.
 */
export function StorageSection({ scope }: { scope: StorageScope }) {
  const overview = useQuery(storageQueries.overview(scope));
  const [category, setCategory] = useState("videos");

  if (overview.error) return <ErrorText error={overview.error} />;
  if (!overview.data) return <Loading />;
  const data = overview.data;
  const current = data.categories.find((c) => c.id === category) ?? data.categories[0];

  return (
    <section>
      <SectionTitle>Storage</SectionTitle>
      <p className="mb-4 max-w-2xl text-sm text-muted-foreground">
        {scope.orgId
          ? "What this organisation's comments, docs and boards take up. Past its cap, new screenshots, recordings and pictures are refused until space is freed; comments and docs keep working."
          : `Everything this server stores: files in ${data.backend === "s3" ? "its S3 bucket" : "its media folder on disk"} and docs and history in its database. Past a cap, new screenshots, recordings and pictures are refused; comments and docs keep working.`}
      </p>

      <UsageCard data={data} orgScope={!!scope.orgId} />
      {!scope.orgId && data.limits && <LimitsForm limits={data.limits} />}

      {scope.orgId && data.products.length > 0 && (
        <>
          <SectionTitle>By product</SectionTitle>
          <ul className="max-w-xl divide-y rounded-xl border text-sm">
            {data.products.map((p) => (
              <li key={p.id} className="flex justify-between px-4 py-2">
                <span>{p.name}</span>
                <span className="tabular-nums text-muted-foreground">{formatBytes(p.bytes)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {!scope.orgId && data.organizations.length > 0 && (
        <OrganizationsTable orgs={data.organizations} warnPercent={data.usage.warnPercent} />
      )}

      <SectionTitle>What takes up space</SectionTitle>
      <div className="mb-4 flex flex-wrap gap-2">
        {data.categories.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => setCategory(c.id)}
            className={cn(
              "rounded-lg border px-3 py-2 text-left text-sm transition-colors hover:bg-muted",
              c.id === current?.id && "border-primary bg-muted",
            )}
          >
            <span className="block font-medium">{c.label}</span>
            <span className="block text-xs text-muted-foreground tabular-nums">
              {formatBytes(c.bytes)} · {c.count}
            </span>
          </button>
        ))}
      </div>
      {current && <CategoryItems key={current.id} scope={scope} category={current} />}
    </section>
  );
}

function Meter({ percent, warnPercent }: { percent: number; warnPercent: number }) {
  return (
    <div className="h-2.5 w-full overflow-hidden rounded-full bg-muted">
      <div
        className={cn(
          "h-full rounded-full transition-all",
          percent >= 100 ? "bg-destructive" : percent >= warnPercent ? "bg-amber-500" : "bg-primary",
        )}
        style={{ width: `${Math.min(100, percent)}%` }}
      />
    </div>
  );
}

function UsageCard({ data, orgScope }: { data: StorageOverview; orgScope: boolean }) {
  const { usage } = data;
  return (
    <div className="max-w-2xl rounded-xl border p-4">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-lg font-semibold tabular-nums">
          {formatBytes(usage.usedBytes)}
          <span className="text-sm font-normal text-muted-foreground">
            {usage.limitBytes != null ? ` of ${formatBytes(usage.limitBytes)} used` : " used, no cap"}
          </span>
        </p>
        {usage.limitBytes != null && (
          <Badge
            variant={
              usage.percent >= 100 ? "destructive" : usage.percent >= usage.warnPercent ? "outline" : "secondary"
            }
          >
            {usage.percent >= 100 ? "Full: uploads refused" : `${usage.percent}%`}
          </Badge>
        )}
      </div>
      {usage.limitBytes != null && <Meter percent={usage.percent} warnPercent={usage.warnPercent} />}
      <p className="mt-3 text-sm text-muted-foreground">
        Files {formatBytes(data.fileBytes)} · Database {formatBytes(data.databaseBytes)}
        {data.databaseFileBytes != null &&
          ` (the database file is ${formatBytes(data.databaseFileBytes)} on disk; space freed in it is reused)`}
      </p>
      {orgScope && <p className="mt-1 text-xs text-muted-foreground">The cap is set by your server's administrator.</p>}
    </div>
  );
}

const toGb = (bytes: number | null | undefined) => (bytes == null ? "" : String(Math.round((bytes / GB) * 100) / 100));
const fromGb = (text: string) => (text.trim() === "" ? null : Math.round(Number(text) * GB));
const validGb = (text: string) => text.trim() === "" || (Number.isFinite(Number(text)) && Number(text) > 0);

function LimitsForm({ limits }: { limits: NonNullable<StorageOverview["limits"]> }) {
  const [total, setTotal] = useState(toGb(limits.totalBytes));
  const [perOrg, setPerOrg] = useState(toGb(limits.defaultOrgBytes));
  const [warn, setWarn] = useState(String(limits.warnPercent));
  const { run, error, pending } = useAction();
  const valid = validGb(total) && validGb(perOrg) && Number(warn) >= 1 && Number(warn) <= 100;

  const save = (e: FormEvent) => {
    e.preventDefault();
    void run(() =>
      api.put("/api/admin/storage/limits", {
        body: { totalBytes: fromGb(total), defaultOrgBytes: fromGb(perOrg), warnPercent: Number(warn) },
      }),
    );
  };

  return (
    <>
      <SectionTitle>Caps</SectionTitle>
      <form className="max-w-2xl" onSubmit={save}>
        <FieldGroup className="gap-4 sm:grid sm:grid-cols-3">
          <Field>
            <FieldLabel htmlFor="cap-total">Whole server (GB)</FieldLabel>
            <Input
              id="cap-total"
              inputMode="decimal"
              value={total}
              onChange={(e) => setTotal(e.target.value)}
              placeholder="No cap"
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="cap-org">Each organisation (GB)</FieldLabel>
            <Input
              id="cap-org"
              inputMode="decimal"
              value={perOrg}
              onChange={(e) => setPerOrg(e.target.value)}
              placeholder="No cap"
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="cap-warn">Warn admins at (%)</FieldLabel>
            <Input id="cap-warn" inputMode="numeric" value={warn} onChange={(e) => setWarn(e.target.value)} />
          </Field>
        </FieldGroup>
        <FieldDescription className="mt-2">
          Leave a cap empty for none. An organisation can have its own cap below instead of the default.
          {!limits.fromAdmin && " These come from the server's configuration until you save."}
        </FieldDescription>
        <div className="mt-3 flex items-center gap-3">
          <Button type="submit" disabled={!valid || pending}>
            Save caps
          </Button>
          {!valid && (
            <span className="text-sm text-destructive">Caps are positive numbers; the warning is 1–100%.</span>
          )}
        </div>
        <div className="mt-2">
          <ErrorText error={error} />
        </div>
      </form>
    </>
  );
}

function OrganizationsTable({ orgs, warnPercent }: { orgs: StorageOrganizationResponse[]; warnPercent: number }) {
  return (
    <>
      <SectionTitle>Organisations</SectionTitle>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Organisation</TableHead>
            <TableHead className="text-right">Files</TableHead>
            <TableHead className="text-right">Database</TableHead>
            <TableHead>Cap</TableHead>
            <TableHead className="w-40">Used</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {orgs.map((o) => (
            <TableRow key={o.id}>
              <TableCell>
                <Link to={`/orgs/${o.id}`} className="hover:underline">
                  {o.name}
                </Link>
              </TableCell>
              <TableCell className="text-right tabular-nums">{formatBytes(o.fileBytes)}</TableCell>
              <TableCell className="text-right tabular-nums">{formatBytes(o.databaseBytes)}</TableCell>
              <TableCell>
                <OrgCap org={o} />
              </TableCell>
              <TableCell>
                {o.limitBytes != null ? (
                  <div className="flex items-center gap-2">
                    <Meter percent={o.percent} warnPercent={warnPercent} />
                    <span className="w-10 text-right text-xs tabular-nums">{o.percent}%</span>
                  </div>
                ) : (
                  <span className="text-xs text-muted-foreground">No cap</span>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </>
  );
}

function OrgCap({ org }: { org: StorageOrganizationResponse }) {
  const [value, setValue] = useState(toGb(org.ownLimitBytes));
  const { run, pending, error } = useAction();
  const changed = value !== toGb(org.ownLimitBytes);
  const save = (e: FormEvent) => {
    e.preventDefault();
    void run(() =>
      api.put("/api/admin/storage/orgs/{orgId}/limit", {
        params: { path: { orgId: org.id } },
        body: { limitBytes: fromGb(value) },
      }),
    );
  };
  return (
    <form className="flex items-center gap-2" onSubmit={save}>
      <Input
        aria-label={`Cap for ${org.name} in GB`}
        className="h-8 w-24"
        inputMode="decimal"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder={org.limitBytes != null ? `${toGb(org.limitBytes)} (default)` : "Default"}
      />
      <span className="text-xs text-muted-foreground">GB</span>
      {changed && (
        <Button type="submit" size="sm" variant="outline" disabled={pending || !validGb(value)}>
          Save
        </Button>
      )}
      {error && <span className="text-xs text-destructive">{error.message}</span>}
    </form>
  );
}

function CategoryItems({ scope, category }: { scope: StorageScope; category: StorageCategoryResponse }) {
  const items = useInfiniteQuery({
    queryKey: ["storage", scope.orgId ?? "instance", "items", category.id],
    queryFn: ({ pageParam }) => storageApi.items(scope, category.id, pageParam),
    initialPageParam: 0,
    getNextPageParam: (last) => last.nextOffset ?? undefined,
    enabled: category.deletable,
  });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [freed, setFreed] = useState<number | null>(null);
  const all = useMemo(() => items.data?.pages.flatMap((p) => p.items) ?? [], [items.data]);

  // What's gone from the list (deleted elsewhere, or just now) can't stay chosen.
  useEffect(() => {
    setSelected((s) => {
      const ids = new Set(all.map((i) => i.id));
      const kept = [...s].filter((id) => ids.has(id));
      return kept.length === s.size ? s : new Set(kept);
    });
  }, [all]);

  if (!category.deletable) return <p className="max-w-2xl text-sm text-muted-foreground">{category.description}</p>;

  const chosen = all.filter((i) => selected.has(i.id));
  const chosenBytes = chosen.reduce((sum, i) => sum + i.size, 0);
  const allChosen = all.length > 0 && chosen.length === all.length;
  const toggle = (id: string, on: boolean) =>
    setSelected((s) => {
      const next = new Set(s);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-muted-foreground">{category.description} Largest first.</p>
        <Button variant="destructive" size="sm" disabled={chosen.length === 0} onClick={() => setConfirming(true)}>
          <Trash2 data-icon="inline-start" />
          {chosen.length === 0 ? "Delete selected" : `Delete ${chosen.length} (${formatBytes(chosenBytes)})…`}
        </Button>
      </div>
      {freed != null && (
        <p role="status" className="mb-3 text-sm text-emerald-700 dark:text-emerald-400">
          Deleted. {formatBytes(freed)} freed.
        </p>
      )}
      <ErrorText error={items.error} />
      {items.isPending ? (
        <Loading />
      ) : all.length === 0 ? (
        <p className="rounded-xl border p-6 text-center text-sm text-muted-foreground">Nothing here.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-8">
                <Checkbox
                  aria-label="Choose everything listed"
                  checked={allChosen}
                  indeterminate={chosen.length > 0 && !allChosen}
                  onCheckedChange={(on) => setSelected(on === true ? new Set(all.map((i) => i.id)) : new Set())}
                />
              </TableHead>
              <TableHead>What</TableHead>
              {!scope.orgId && <TableHead>Organisation</TableHead>}
              <TableHead>By</TableHead>
              <TableHead>
                {category.id === "trash" ? "Deleted" : category.id === "history" ? "Since" : "Added"}
              </TableHead>
              <TableHead className="text-right">Size</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {all.map((item) => (
              <ItemRow
                key={item.id}
                item={item}
                showOrg={!scope.orgId}
                chosen={selected.has(item.id)}
                onToggle={(on) => toggle(item.id, on)}
              />
            ))}
          </TableBody>
        </Table>
      )}
      {items.hasNextPage && (
        <Button
          variant="outline"
          size="sm"
          className="mt-3"
          disabled={items.isFetchingNextPage}
          onClick={() => void items.fetchNextPage()}
        >
          Show more
        </Button>
      )}
      <DeleteImpactDialog
        scope={scope}
        itemIds={chosen.map((i) => i.id)}
        open={confirming}
        onOpenChange={setConfirming}
        onDeleted={(bytes) => {
          setFreed(bytes);
          setSelected(new Set());
        }}
      />
    </div>
  );
}

function ItemRow({
  item,
  showOrg,
  chosen,
  onToggle,
}: {
  item: StorageItemResponse;
  showOrg: boolean;
  chosen: boolean;
  onToggle: (on: boolean) => void;
}) {
  const link = itemLink(item);
  return (
    <TableRow data-state={chosen ? "selected" : undefined}>
      <TableCell>
        <Checkbox
          aria-label={`Choose ${item.title}`}
          checked={chosen}
          onCheckedChange={(on) => onToggle(on === true)}
        />
      </TableCell>
      <TableCell className="max-w-md">
        {link ? (
          <Link to={link} className="block truncate hover:underline">
            {item.title}
          </Link>
        ) : (
          <span className="block truncate">{item.title}</span>
        )}
        {item.detail && <span className="block truncate text-xs text-muted-foreground">{item.detail}</span>}
      </TableCell>
      {showOrg && <TableCell className="text-sm">{item.organizationName ?? "—"}</TableCell>}
      <TableCell className="text-sm">{item.by ?? "—"}</TableCell>
      <TableCell className="text-sm whitespace-nowrap">{dateTime(item.at)}</TableCell>
      <TableCell className="text-right tabular-nums">{formatBytes(item.size)}</TableCell>
    </TableRow>
  );
}
