import { Button } from "@inklayer/ui/components/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@inklayer/ui/components/empty";
import { useQuery } from "@tanstack/react-query";
import { Bot, ChevronRight } from "lucide-react";
import { useLayoutEffect } from "react";
import { useMe } from "@/App";
import { Page, PageTitle } from "@/components/Layout";
import { type CardItem, LinkCards } from "@/components/LinkCards";
import { MyTasks } from "@/kanban/MyTasks";
import { queries } from "@/lib/queries";
import { Link } from "@/lib/router";

/** Sections that used to sit on Home and now live in Settings; older links (the extension, the server) use these anchors. */
const MOVED_TO_SETTINGS = ["connected-apps", "tracker-accounts"];

/** Home: your organisations and your tasks. Connecting apps and accounts is under Settings. */
export function HomePage() {
  const { me } = useMe();
  useForwardMovedSections();
  const items: CardItem[] = me.organizations.map((o) => ({
    key: o.id,
    to: `/orgs/${o.id}`,
    title: o.name,
    badge: o.role,
  }));
  return (
    <Page>
      <PageTitle>Organisations</PageTitle>
      {items.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyTitle>You're not a member of any organisation yet</EmptyTitle>
            <EmptyDescription>
              {me.isSystemAdmin ? (
                <>
                  Create one on the <Link to="/admin/organisations">Admin</Link> page.
                </>
              ) : (
                "Ask an administrator to invite you."
              )}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <LinkCards items={items} />
      )}
      {me.features.kanban && <MyTasks orgs={me.organizations} />}
      {me.features.mcp && <ConnectAssistantPrompt />}
    </Page>
  );
}

/** A one-line nudge to connect Claude or an editor, until the person has connected one. */
function ConnectAssistantPrompt() {
  const apps = useQuery(queries.connectedApps());
  if (!apps.data || apps.data.length > 0) return null;
  return (
    <div className="mt-10 flex flex-wrap items-center gap-3 rounded-2xl border px-4 py-3 text-sm">
      <Bot className="size-5 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1">
        <span className="font-medium">Use Inklayer from Claude or your editor.</span>{" "}
        <span className="text-muted-foreground">Read and reply to comments and edit docs from your AI assistant.</span>
      </span>
      <Button variant="outline" size="sm" nativeButton={false} render={<Link to="/settings/connected-apps" />}>
        Set it up
        <ChevronRight data-icon="inline-end" />
      </Button>
    </div>
  );
}

/** Sends /#connected-apps and /#tracker-accounts on to their Settings pages, keeping the query (a connect error). */
function useForwardMovedSections() {
  useLayoutEffect(() => {
    const id = location.hash.slice(1);
    if (!MOVED_TO_SETTINGS.includes(id)) return;
    history.replaceState(history.state, "", `/settings/${id}${location.search}`);
    window.dispatchEvent(new Event("inklayer:navigate"));
  }, []);
}
