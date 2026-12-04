import { Badge } from "@inklayer/ui/components/badge";
import { Button } from "@inklayer/ui/components/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@inklayer/ui/components/empty";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@inklayer/ui/components/field";
import { Input } from "@inklayer/ui/components/input";
import { Textarea } from "@inklayer/ui/components/textarea";
import { useQuery } from "@tanstack/react-query";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { type FormEvent, useState } from "react";
import { ConfirmButton } from "@/components/ConfirmButton";
import { ErrorText, Loading } from "@/components/Layout";
import { api } from "@/lib/api";
import { queries } from "@/lib/queries";
import { useAction } from "@/lib/query";

type Feature = NonNullable<Awaited<ReturnType<NonNullable<ReturnType<typeof queries.features>["queryFn"]>>>>[number];

/** One per line, blank lines dropped. */
const lines = (text: string) =>
  text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

/**
 * A product's features: named parts of it (Checkout in Shop), each with the page addresses that belong to it. New
 * comments on those pages go in the feature by themselves. Managers add, change and delete them; everyone in the
 * product sees them.
 */
export function FeaturesSection({ projectId, canManage }: { projectId: string; canManage: boolean }) {
  const features = useQuery(queries.features(projectId));
  const [editing, setEditing] = useState<Feature | "new" | null>(null);
  const { run, error } = useAction();

  if (features.error) return <ErrorText error={features.error} />;
  if (!features.data) return <Loading />;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-2xl text-muted-foreground">
          Parts of the product, like Checkout or Search. A comment on a page whose address matches a feature's pattern
          goes in that feature, and docs in this product can belong to one.
        </p>
        {canManage && editing === null && (
          <Button onClick={() => setEditing("new")}>
            <Plus data-icon="inline-start" />
            Add feature
          </Button>
        )}
      </div>
      {editing !== null && (
        <FeatureForm
          projectId={projectId}
          feature={editing === "new" ? null : editing}
          onDone={() => setEditing(null)}
        />
      )}
      <ErrorText error={error} />
      {features.data.length === 0 && editing === null ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyTitle>No features yet</EmptyTitle>
            <EmptyDescription>
              {canManage
                ? "Add one to group this product's comments and docs by the part of it they're about."
                : "A Manager of this product can add them."}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <ul className="divide-y rounded-2xl border">
          {features.data.map((f) => (
            <li key={f.id} className="flex flex-wrap items-start gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 font-medium">
                  {f.name}
                  {f.isRestricted && <Badge variant="outline">Restricted</Badge>}
                </div>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {f.urlPatterns.length === 0 ? (
                    <span className="text-xs text-muted-foreground">No page addresses: picked by hand.</span>
                  ) : (
                    f.urlPatterns.map((p) => (
                      <code key={p} className="rounded bg-muted px-1.5 py-0.5 text-xs">
                        {p}
                      </code>
                    ))
                  )}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-3 text-sm text-muted-foreground">
                <span>
                  {f.openComments ?? 0} open comment{f.openComments === 1 ? "" : "s"} · {f.docs ?? 0} doc
                  {f.docs === 1 ? "" : "s"}
                </span>
                {canManage && (
                  <>
                    <Button variant="ghost" size="icon" title="Edit" aria-label="Edit" onClick={() => setEditing(f)}>
                      <Pencil />
                    </Button>
                    <ConfirmButton
                      title={`Delete ${f.name}?`}
                      description="Its comments and docs stay in the product, with no feature."
                      confirmLabel="Delete feature"
                      onConfirm={() =>
                        void run(() =>
                          api.delete("/api/features/{featureId}", { params: { path: { featureId: f.id } } }),
                        )
                      }
                    >
                      <Trash2 data-icon="inline-start" />
                      Delete
                    </ConfirmButton>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Adding a feature, or changing one. */
function FeatureForm({
  projectId,
  feature,
  onDone,
}: {
  projectId: string;
  feature: Feature | null;
  onDone: () => void;
}) {
  const [name, setName] = useState(feature?.name ?? "");
  const [patterns, setPatterns] = useState(feature?.urlPatterns.join("\n") ?? "");
  const [paths, setPaths] = useState(feature?.repoPaths.join("\n") ?? "");
  const { run, error } = useAction();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const body = { name: name.trim(), urlPatterns: lines(patterns), repoPaths: lines(paths) };
    const done = await run(() =>
      feature
        ? api.patch("/api/features/{featureId}", { params: { path: { featureId: feature.id } }, body })
        : api.post("/api/projects/{projectId}/features", { params: { path: { projectId } }, body }),
    );
    if (done.ok) onDone();
  };

  return (
    <form className="rounded-2xl border p-4" onSubmit={submit}>
      <FieldGroup className="gap-5">
        <Field>
          <FieldLabel htmlFor="feature-name">Name</FieldLabel>
          <Input
            id="feature-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            maxLength={100}
            placeholder="Checkout"
            autoFocus
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="feature-patterns">Page addresses</FieldLabel>
          <Textarea
            id="feature-patterns"
            value={patterns}
            onChange={(e) => setPatterns(e.target.value)}
            rows={3}
            placeholder={"shop.example.com/checkout*\n*.example.com/pay/*"}
            className="font-mono text-sm"
          />
          <FieldDescription>
            One per line. <code>*</code> stands for anything, so end with <code>*</code> for the pages under an address.
            Leave out <code>https://</code> to match any scheme. The most specific match wins.
          </FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="feature-paths">Repository paths (optional)</FieldLabel>
          <Textarea
            id="feature-paths"
            value={paths}
            onChange={(e) => setPaths(e.target.value)}
            rows={2}
            placeholder="src/checkout/**"
            className="font-mono text-sm"
          />
        </Field>
        <div className="flex items-center gap-2">
          <Button type="submit">{feature ? "Save" : "Add feature"}</Button>
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        </div>
        <ErrorText error={error} />
      </FieldGroup>
    </form>
  );
}
