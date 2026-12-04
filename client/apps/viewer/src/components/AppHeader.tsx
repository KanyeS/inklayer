import { Avatar, AvatarFallback, AvatarImage } from "@inklayer/ui/components/avatar";
import { Button } from "@inklayer/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@inklayer/ui/components/dropdown-menu";
import { cn } from "@inklayer/ui/lib/utils";
import {
  BookText,
  Building2,
  Check,
  ChevronsUpDown,
  Globe,
  House,
  LayoutGrid,
  LogOut,
  type LucideIcon,
  MessageSquare,
  Settings,
  Shield,
} from "lucide-react";
import { useMe } from "@/App";
import { NotificationBell } from "@/components/NotificationBell";
import { api } from "@/lib/api";
import { setLastOrg, setOrgScope, useCurrentOrg } from "@/lib/orgs";
import { Link, navigate, usePath } from "@/lib/router";

/**
 * The bar across the top: the organisation you're in (switch it, or manage its products, members and settings, from
 * its menu), then Home, its Docs, and the Comments and Sites lists (which show that organisation unless others are
 * picked), then notifications and an account menu with Settings, Admin and Sign out.
 */
export function AppHeader({ wide }: { wide?: boolean }) {
  const { me } = useMe();
  const path = usePath();
  const org = useCurrentOrg(path);
  const docsOn = me.features.docs;

  const section =
    path === "/"
      ? "home"
      : path.startsWith("/pages") || path.startsWith("/comments")
        ? "comments"
        : path.startsWith("/hosted-sites")
          ? "sites"
          : /^\/orgs\/[^/]+\/(docs|graph)/.test(path)
            ? "docs"
            : path.startsWith("/orgs/") || path.startsWith("/projects/")
              ? "products"
              : null;

  return (
    <header className="sticky top-0 z-10 border-b bg-background/80 backdrop-blur">
      <div className={cn("mx-auto flex h-14 items-center gap-2 px-5", !wide && "max-w-6xl")}>
        <Link to="/" className="mr-1 font-heading text-lg font-bold tracking-tight">
          Inklayer
        </Link>
        {org && <OrgSwitcher current={org} section={section} />}
        <span className="mx-1 h-5 w-px bg-border" aria-hidden />
        <nav className="flex items-center gap-0.5">
          <NavLink to="/" icon={House} active={section === "home"}>
            Home
          </NavLink>
          {org && docsOn && (
            <NavLink to={`/orgs/${org.id}/docs`} icon={BookText} active={section === "docs"}>
              Docs
            </NavLink>
          )}
          <NavLink to="/comments" icon={MessageSquare} active={section === "comments"}>
            Comments
          </NavLink>
          {me.features.sites && (
            <NavLink to="/hosted-sites" icon={Globe} active={section === "sites"}>
              Sites
            </NavLink>
          )}
        </nav>
        <div className="ml-auto flex items-center gap-1">
          <NotificationBell />
          <AccountMenu />
        </div>
      </div>
    </header>
  );
}

type Org = ReturnType<typeof useMe>["me"]["organizations"][number];

function NavLink({
  to,
  icon: Icon,
  active,
  children,
}: {
  to: string;
  icon: LucideIcon;
  active: boolean;
  children: string;
}) {
  return (
    <Button
      variant="ghost"
      size="sm"
      nativeButton={false}
      className={cn(active ? "bg-muted text-foreground" : "text-muted-foreground")}
      aria-current={active ? "page" : undefined}
      title={children}
      render={<Link to={to} />}
    >
      <Icon data-icon="inline-start" />
      <span className="hidden sm:inline">{children}</span>
    </Button>
  );
}

/**
 * Shows the organisation you're in; pick another to go to the same place there, or open this one's page (products,
 * members, teams, settings). Highlighted while you're on that page.
 */
function OrgSwitcher({ current, section }: { current: Org; section: string | null }) {
  const { me } = useMe();
  /** Docs and products go to the same place in the other organisation; elsewhere, the page stays and follows it. */
  const go = (orgId: string) => {
    setLastOrg(orgId);
    if (section === "docs") navigate(`/orgs/${orgId}/docs`);
    else if (section === "products") navigate(`/orgs/${orgId}`);
    else if (section === "comments" || section === "sites") setOrgScope({ kind: "current" });
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            className={cn("max-w-56 font-medium", section === "products" && "bg-muted")}
            title="Switch or manage organisation"
          />
        }
      >
        <Building2 data-icon="inline-start" />
        <span className="truncate">{current.name}</span>
        <ChevronsUpDown className="text-muted-foreground" data-icon="inline-end" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-64">
        <DropdownMenuItem className="items-start gap-2.5 py-2" onClick={() => navigate(`/orgs/${current.id}`)}>
          <Settings className="mt-0.5 text-muted-foreground" />
          <span className="flex min-w-0 flex-col">
            <span className="font-medium">Manage {current.name}</span>
            <span className="text-xs text-muted-foreground">Products, members, teams and settings</span>
          </span>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Switch organisation</DropdownMenuLabel>
        {me.organizations.map((o) => (
          <DropdownMenuItem key={o.id} onClick={() => go(o.id)}>
            <span className="min-w-0 flex-1 truncate">{o.name}</span>
            <span className="text-xs text-muted-foreground">{o.role}</span>
            <Check className={cn(o.id !== current.id && "invisible")} />
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => navigate("/")}>
          <LayoutGrid />
          All organisations
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Your face; opens Settings, Admin (for instance administrators) and Sign out. */
function AccountMenu() {
  const { me } = useMe();
  const signOut = async () => {
    await api.post("/auth/logout");
    window.location.href = "/";
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            className="rounded-full"
            title={`${me.fullName} · ${me.email}`}
            aria-label="Account"
          />
        }
      >
        <Avatar size="sm">
          {me.avatarUrl && <AvatarImage src={me.avatarUrl} alt="" referrerPolicy="no-referrer" />}
          <AvatarFallback>{initials(me.displayName)}</AvatarFallback>
        </Avatar>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="min-w-56">
        <div className="px-2.5 py-1.5">
          <div className="truncate text-sm font-medium">{me.fullName}</div>
          <div className="truncate text-xs text-muted-foreground">{me.email}</div>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => navigate("/settings")}>
          <Settings />
          Settings
        </DropdownMenuItem>
        {me.isSystemAdmin && (
          <DropdownMenuItem onClick={() => navigate("/admin")}>
            <Shield />
            Admin
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => void signOut()}>
          <LogOut />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function initials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join("") || "?"
  );
}
