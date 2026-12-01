import {
  ArrowDownToLine,
  ArrowUpFromLine,
  BellRing,
  BookOpenText,
  Bug,
  ChartPie,
  LayoutDashboard,
  LogOut,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  ReceiptText,
  Scale,
  Settings2,
  ShieldAlert,
  Trash2,
  Users,
  Wallet,
  WalletCards,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router";
import { toastFailure } from "@/lib/error-messages";

import { DataBridge } from "@/components/data-bridge";
import { Logo } from "@/components/Logo";
import { PageLoading } from "@/components/page-loading";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useAuth } from "@/hooks/use-auth";
import { useBootstrapFirstAdmin } from "@/hooks/use-bootstrap-admin";
import { useFirstAdminLoaded, useMembersLoaded } from "@/hooks/use-members";
import { usePermissions } from "@/hooks/use-permissions";
import { useActiveTransactions } from "@/hooks/use-transactions";
import { useSettings } from "@/hooks/use-settings";
import { fmtGHS } from "@/lib/currency";
import { ROLE_LABELS } from "@/lib/roles";
import { cn } from "@/lib/utils";

interface NavItem {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  module?:
    | "members"
    | "dues"
    | "submissions"
    | "treasury"
    | "budget"
    | "receipts"
    | "reports"
    | "recycle-bin"
    | "audit-log"
    | "dues-settings"
    | "settings";
  /** Shown to every signed-in user, whatever their role. */
  forEveryone?: boolean;
  end?: boolean;
}

const NAV_GROUPS: { title: string; items: NavItem[] }[] = [
  {
    title: "General",
    items: [
      { to: "/dashboard", label: "Overview", icon: LayoutDashboard, end: true },
      // Personal, not administrative — every role configures their own.
      {
        to: "/dashboard/notifications",
        label: "Notifications",
        icon: BellRing,
        forEveryone: true,
      },
    ],
  },
  {
    title: "Ministry",
    items: [
      {
        to: "/dashboard/members",
        label: "Members",
        icon: Users,
        module: "members",
      },
      {
        to: "/dashboard/dues",
        label: "Monthly Dues",
        icon: WalletCards,
        module: "dues",
      },
      {
        to: "/dashboard/submissions",
        label: "Submissions",
        icon: Scale,
        module: "submissions",
      },
    ],
  },
  {
    title: "Treasury",
    items: [
      {
        to: "/dashboard/income",
        label: "Income",
        icon: ArrowDownToLine,
        module: "treasury",
      },
      {
        to: "/dashboard/expenses",
        label: "Expenses",
        icon: ArrowUpFromLine,
        module: "treasury",
      },
      {
        to: "/dashboard/ledger",
        label: "Ledger",
        icon: BookOpenText,
        module: "treasury",
      },
      {
        to: "/dashboard/budget",
        label: "Budget",
        icon: Wallet,
        module: "budget",
      },
    ],
  },
  {
    title: "Finance",
    items: [
      {
        to: "/dashboard/receipts",
        label: "Receipts",
        icon: ReceiptText,
        module: "receipts",
      },
      {
        to: "/dashboard/reports",
        label: "Reports",
        icon: ChartPie,
        module: "reports",
      },
      {
        to: "/dashboard/recycle-bin",
        label: "Recycle Bin",
        icon: Trash2,
        module: "recycle-bin",
      },
      {
        to: "/dashboard/audit-log",
        label: "Audit Log",
        icon: ShieldAlert,
        module: "audit-log",
      },
      {
        to: "/dashboard/error-log",
        label: "Error Log",
        icon: Bug,
        module: "audit-log",
      },
    ],
  },
  {
    title: "System",
    items: [
      {
        to: "/dashboard/dues-settings",
        label: "Dues Settings",
        icon: WalletCards,
        module: "dues-settings",
      },
      {
        to: "/dashboard/settings",
        label: "Admin & Settings",
        icon: Settings2,
        module: "settings",
      },
    ],
  },
];

const SIDEBAR_COLLAPSE_KEY = "steward:sidebar-collapsed";

const TITLES: Record<string, string> = {
  "/dashboard": "Overview",
  "/dashboard/members": "Members",
  "/dashboard/dues": "Monthly Dues",
  "/dashboard/submissions": "Class Submissions",
  "/dashboard/income": "Income Ledger",
  "/dashboard/expenses": "Expenses Ledger",
  "/dashboard/ledger": "Ledger",
  "/dashboard/budget": "Budget",
  "/dashboard/receipts": "Receipts",
  "/dashboard/reports": "Reports & Analytics",
  "/dashboard/recycle-bin": "Recycle Bin",
  "/dashboard/audit-log": "Audit Log",
  "/dashboard/error-log": "Error Log",
  "/dashboard/notifications": "Notifications",
  "/dashboard/dues-settings": "Dues Settings",
  "/dashboard/settings": "Admin & Settings",
};

function NavItems({
  perms,
  onNavigate,
  collapsed = false,
}: {
  perms: ReturnType<typeof usePermissions>;
  onNavigate?: () => void;
  /** Icon rail mode on desktop — labels collapse into tooltips. */
  collapsed?: boolean;
}) {
  return (
    <>
      {NAV_GROUPS.map((group, index) => {
        const items = group.items.filter(
          (item) =>
            item.forEveryone || !item.module || perms.canView(item.module),
        );
        if (items.length === 0) return null;
        return (
          <div key={group.title} className="mb-5 last:mb-0">
            {collapsed ? (
              index > 0 && (
                <div className="mx-auto mb-2 h-px w-6 bg-border/70" />
              )
            ) : (
              <p className="eyebrow px-2.5 pb-2 opacity-80">{group.title}</p>
            )}
            <div className="space-y-0.5">
              {items.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  onClick={onNavigate}
                  title={collapsed ? item.label : undefined}
                  aria-label={collapsed ? item.label : undefined}
                  className={({ isActive }) =>
                    cn(
                      "group/nav relative flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm transition-all duration-200",
                      collapsed && "justify-center px-0 py-2.5",
                      isActive
                        ? "bg-accent/90 font-medium text-accent-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.45),0_1px_2px_rgba(24,33,27,0.05)]"
                        : "text-muted-foreground hover:bg-secondary/55 hover:text-foreground",
                    )
                  }
                >
                  {({ isActive }) => (
                    <>
                      <span
                        aria-hidden
                        className={cn(
                          "absolute top-1/2 -left-px h-4 w-[2px] -translate-y-1/2 rounded-full bg-brass transition-all duration-200",
                          isActive
                            ? "opacity-100"
                            : "opacity-0 group-hover/nav:opacity-40",
                        )}
                      />
                      <item.icon
                        className={cn(
                          "size-4 shrink-0 transition-colors",
                          isActive
                            ? "text-primary"
                            : "text-muted-foreground/80",
                        )}
                        strokeWidth={1.75}
                      />
                      {!collapsed && (
                        <span className="truncate">{item.label}</span>
                      )}
                    </>
                  )}
                </NavLink>
              ))}
            </div>
          </div>
        );
      })}
    </>
  );
}

/**
 * The four destinations that earn a slot in the phone bottom bar, in priority
 * order — whatever a role cannot open is dropped, and the first four that
 * survive are shown. Everything else lives behind "More", which opens the
 * same grouped drawer the sidebar uses.
 */
const MOBILE_TABS: NavItem[] = [
  { to: "/dashboard", label: "Overview", icon: LayoutDashboard, end: true },
  { to: "/dashboard/dues", label: "Dues", icon: WalletCards, module: "dues" },
  {
    to: "/dashboard/ledger",
    label: "Ledger",
    icon: BookOpenText,
    module: "treasury",
  },
  { to: "/dashboard/members", label: "Members", icon: Users, module: "members" },
  {
    to: "/dashboard/submissions",
    label: "Submit",
    icon: Scale,
    module: "submissions",
  },
  {
    to: "/dashboard/notifications",
    label: "Alerts",
    icon: BellRing,
    forEveryone: true,
  },
];

function visibleMobileTabs(
  perms: ReturnType<typeof usePermissions>,
): NavItem[] {
  return MOBILE_TABS.filter(
    (item) => item.forEveryone || !item.module || perms.canView(item.module),
  ).slice(0, 4);
}

/**
 * Bottom navigation for phones and small tablets. The desktop sidebar is
 * hidden below `lg`, so this is the app's full-time navigation there — the
 * thumb reaches it without a trip to the top of the screen.
 */
function BottomNav({
  perms,
  onMore,
  drawerOpen,
}: {
  perms: ReturnType<typeof usePermissions>;
  onMore: () => void;
  drawerOpen: boolean;
}) {
  const location = useLocation();
  const tabs = visibleMobileTabs(perms);
  const moreActive =
    drawerOpen ||
    !tabs.some((tab) =>
      tab.end
        ? location.pathname === tab.to
        : location.pathname.startsWith(tab.to),
    );

  const itemClass = (isActive: boolean) =>
    cn(
      "relative flex flex-1 flex-col items-center justify-center gap-1 px-1 pt-2.5 pb-2 text-[10px] leading-none font-medium transition-colors",
      isActive
        ? "text-primary"
        : "text-muted-foreground active:text-foreground",
    );

  return (
    <nav
      aria-label="Primary"
      className="glass-header fixed inset-x-0 bottom-0 z-30 border-t border-b-0 pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
      <div className="flex items-stretch">
        {tabs.map((tab) => (
          <NavLink
            key={tab.to}
            to={tab.to}
            end={tab.end}
            className={({ isActive }) => itemClass(isActive)}
          >
            {({ isActive }) => (
              <>
                <span
                  aria-hidden
                  className={cn(
                    "absolute inset-x-3 top-0 h-[2px] rounded-full bg-brass transition-opacity",
                    isActive ? "opacity-100" : "opacity-0",
                  )}
                />
                <tab.icon
                  className="size-[18px] shrink-0"
                  strokeWidth={isActive ? 2 : 1.75}
                />
                <span className="max-w-full truncate">{tab.label}</span>
              </>
            )}
          </NavLink>
        ))}
        <button
          type="button"
          onClick={onMore}
          aria-label="More navigation"
          aria-expanded={drawerOpen}
          className={itemClass(moreActive)}
        >
          <span
            aria-hidden
            className={cn(
              "absolute inset-x-3 top-0 h-[2px] rounded-full bg-brass transition-opacity",
              moreActive ? "opacity-100" : "opacity-0",
            )}
          />
          <MoreHorizontal className="size-[18px] shrink-0" strokeWidth={1.75} />
          <span className="max-w-full truncate">More</span>
        </button>
      </div>
    </nav>
  );
}

function BrandLockup({ compact = false }: { compact?: boolean }) {
  return (
    <div className="flex items-center gap-3">
      <div
        className={cn(
          "relative flex shrink-0 items-center justify-center rounded-xl border border-brass/30 bg-card/60 shadow-[inset_0_1px_0_rgba(255,255,255,0.5)]",
          compact ? "size-9" : "size-10",
        )}
      >
        <Logo width={compact ? 22 : 26} height={compact ? 22 : 26} />
      </div>
      <div className="min-w-0">
        <p className="font-display text-[15px] leading-none font-semibold tracking-[0.14em]">
          STEWARD
        </p>
        <p className="mt-1 font-mono text-[9px] tracking-[0.2em] text-brass">
          GYM · FINANCE
        </p>
      </div>
    </div>
  );
}

/**
 * Shown to a signed-in account that is not yet linked to a member record.
 *
 * Deliberately spare: the account is known, so this is not a sign-in screen —
 * it is a welcome that holds the door until an Administrator links the account.
 * No account details, navigation or actions, so the same screen fits every
 * device size.
 */
function NoAccessScreen() {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-background px-6 py-16 text-foreground">
      <div className="w-full max-w-lg text-center">
        <h1 className="font-display text-4xl leading-none font-semibold tracking-tight text-balance sm:text-5xl">
          No Access
        </h1>

        <div aria-hidden className="mx-auto mt-8 h-px w-12 bg-brass/60" />

        <blockquote className="mt-8">
          <p className="font-display text-lg leading-8 text-balance italic sm:text-xl sm:leading-9">
            “For we are labourers together with God.”
          </p>
          <cite className="mt-3 block font-mono text-[10px] tracking-[0.22em] text-brass uppercase not-italic sm:text-xs">
            1 Corinthians 3:9 (KJV)
          </cite>
        </blockquote>

        <div className="mt-12 sm:mt-14">
          <p className="font-display text-xl font-semibold tracking-tight sm:text-2xl">
            You are welcome here.
          </p>
          <p className="mx-auto mt-3 max-w-md text-sm leading-7 text-muted-foreground sm:text-base">
            We look forward to having you serve and grow with us. Your access
            will be available once you are linked to the ministry.
          </p>
        </div>
      </div>
    </div>
  );
}

function OnlineIndicator() {
  const [online, setOnline] = useState(() =>
    typeof navigator === "undefined" ? true : navigator.onLine,
  );

  useEffect(() => {
    const goOnline = () => setOnline(true);
    const goOffline = () => setOnline(false);
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    return () => {
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
    };
  }, []);

  return (
    <div className="hidden items-center gap-2 rounded-full border border-border/70 bg-card/60 px-3 py-1.5 backdrop-blur-sm md:flex">
      <span className="relative flex size-1.5">
        <span
          className={cn(
            "absolute inline-flex size-full rounded-full opacity-60",
            online ? "animate-ping bg-income" : "bg-warning",
          )}
        />
        <span
          className={cn(
            "relative inline-flex size-1.5 rounded-full",
            online ? "bg-income" : "bg-warning",
          )}
        />
      </span>
      <span className="font-mono text-[9px] tracking-[0.14em] text-muted-foreground uppercase">
        {online ? "synced" : "offline"}
      </span>
    </div>
  );
}

function Avatar({ name, size = "md" }: { name: string; size?: "sm" | "md" }) {
  return (
    <div
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full border border-brass/40 bg-[linear-gradient(145deg,var(--accent),var(--secondary))] font-display font-semibold text-primary shadow-[inset_0_1px_0_rgba(255,255,255,0.5)]",
        size === "md" ? "size-8 text-xs" : "size-7 text-[11px]",
      )}
    >
      {name.charAt(0).toUpperCase()}
    </div>
  );
}

export default function AppShell() {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const active = useActiveTransactions();
  const settings = useSettings();
  const perms = usePermissions();
  const membersLoaded = useMembersLoaded();
  const firstAdminLoaded = useFirstAdminLoaded();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(SIDEBAR_COLLAPSE_KEY) === "1";
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_COLLAPSE_KEY, collapsed ? "1" : "0");
    } catch {
      /* storage unavailable — the rail just won't be remembered */
    }
  }, [collapsed]);

  useBootstrapFirstAdmin();

  const title = TITLES[location.pathname] ?? "Overview";

  const balance = useMemo(
    () =>
      active.reduce(
        (sum, t) => sum + (t.type === "income" ? t.amount : -t.amount),
        0,
      ),
    [active],
  );

  const handleSignOut = async () => {
    try {
      await signOut();
      navigate("/");
    } catch (error) {
      toastFailure(error, "Signing out");
    }
  };

  const name = user?.name ?? user?.email ?? "Finance staff";

  // An unlinked account sees only the welcome. DataBridge stays mounted: it
  // holds the members/first-admin subscriptions that resolve the role, so once
  // an Administrator links the account the shell appears without a reload.
  if (membersLoaded && firstAdminLoaded && user !== undefined && perms.role === "none") {
    return (
      <>
        <DataBridge />
        <NoAccessScreen />
      </>
    );
  }

  const navPanel = (
    <NavItems perms={perms} onNavigate={() => setMobileOpen(false)} />
  );

  return (
    <>
      <DataBridge />
      <div className="flex min-h-screen bg-background">
        {/* Sticky and full-height: the page scrolls under it and the menu
            keeps its own scroll, so it never moves with the content. */}
        <aside
          className={cn(
            "glass-sidebar sticky top-0 hidden h-dvh shrink-0 self-start flex-col overflow-hidden pt-[env(safe-area-inset-top)] transition-[width] duration-300 lg:flex",
            collapsed ? "w-[4.75rem]" : "w-[16.5rem]",
          )}
        >
          {collapsed ? (
            <div className="flex h-[4.5rem] flex-col items-center justify-center gap-1">
              <Logo width={22} height={22} />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-7 text-muted-foreground hover:text-foreground"
                onClick={() => setCollapsed(false)}
                aria-label="Expand sidebar"
                title="Expand sidebar"
              >
                <PanelLeftOpen className="size-4" />
              </Button>
            </div>
          ) : (
            <div className="flex h-[4.5rem] items-center justify-between gap-2 pr-3 pl-5">
              <BrandLockup />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-8 shrink-0 text-muted-foreground hover:text-foreground"
                onClick={() => setCollapsed(true)}
                aria-label="Collapse sidebar"
                title="Collapse sidebar"
              >
                <PanelLeftClose className="size-4" />
              </Button>
            </div>
          )}
          <div className={cn("rule-brass", collapsed ? "mx-3" : "mx-5")} />
          <nav
            className={cn(
              "flex-1 overflow-y-auto overscroll-contain py-5",
              collapsed ? "px-2" : "px-3",
            )}
          >
            <NavItems perms={perms} collapsed={collapsed} />
          </nav>

          {collapsed ? (
            <div className="flex flex-col items-center gap-2 pb-4">
              <Avatar name={name} />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-7 text-muted-foreground hover:text-destructive"
                onClick={handleSignOut}
                aria-label="Sign out"
                title="Sign out"
              >
                <LogOut className="size-3.5" />
              </Button>
            </div>
          ) : (
            <div className="mx-3 mb-3 rounded-xl border border-border/70 bg-card/50 p-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.4)]">
              <div className="flex items-center gap-2.5">
                <Avatar name={name} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-medium">{name}</p>
                  <p className="truncate font-mono text-[9px] tracking-wide text-muted-foreground uppercase">
                    {ROLE_LABELS[perms.role]}
                    {perms.classScope ? ` · ${perms.classScope}` : ""}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-7 shrink-0 text-muted-foreground hover:text-destructive"
                  onClick={handleSignOut}
                  aria-label="Sign out"
                  title="Sign out"
                >
                  <LogOut className="size-3.5" />
                </Button>
              </div>
            </div>
          )}
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="glass-header sticky top-0 z-20 flex min-h-[4.5rem] items-center gap-3 px-4 pt-[env(safe-area-inset-top)] sm:px-6">
            <div className="min-w-0 flex-1">
              <p className="eyebrow truncate">{settings.ministryName}</p>
              <p className="font-display mt-1 truncate text-lg leading-none font-semibold tracking-tight sm:text-xl">
                {title}
              </p>
            </div>

            <OnlineIndicator />

            {/* Balance chip is secondary info on a phone — the Overview page
                leads with it. Hidden below sm so the title keeps its room. */}
            {perms.role !== "none" && perms.role !== "ordinary" && (
              <div
                className="hidden items-center gap-2 rounded-full border border-brass/30 bg-card/70 py-1.5 pr-3 pl-2.5 backdrop-blur-sm sm:flex"
                title="Current balance"
              >
                <Wallet className="size-3.5 text-brass" strokeWidth={1.75} />
                <span
                  className={cn(
                    "font-mono text-xs font-medium tabular-nums",
                    balance < 0 ? "text-expense" : "text-foreground",
                  )}
                >
                  {fmtGHS(balance)}
                </span>
              </div>
            )}

            <ThemeToggle className="rounded-full" />

            <Button
              type="button"
              variant="outline"
              size="icon"
              className="size-9 rounded-full lg:hidden"
              onClick={handleSignOut}
              aria-label="Sign out"
            >
              <LogOut className="size-4" />
            </Button>
          </header>

          {/* "More" drawer — the grouped menu the phone bottom bar cannot fit. */}
          <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
            <SheetContent
              side="left"
              className="glass-sidebar w-72 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
            >
              <SheetHeader className="border-b">
                <SheetTitle className="text-left">
                  <BrandLockup compact />
                </SheetTitle>
              </SheetHeader>
              <nav className="flex flex-1 flex-col overflow-y-auto px-3 py-5">
                {navPanel}
              </nav>
            </SheetContent>
          </Sheet>

          <main className="min-w-0 flex-1">
            {/* The bottom bar is fixed, so the page reserves its height (plus
                the home-indicator inset) instead of hiding its last card. */}
            <div className="mx-auto w-full max-w-6xl px-4 py-7 pb-[calc(5.25rem_+_env(safe-area-inset-bottom))] sm:px-6 lg:py-9 lg:pb-9">
              {/* The role is derived from the member directory *for this
                  account*, so the body waits for the user document too —
                  otherwise a linked staffer would flash the welcome while it
                  loads. Unlinked accounts never reach here (see above). */}
              {!membersLoaded || !firstAdminLoaded || user === undefined ? (
                <PageLoading />
              ) : (
                <div key={location.pathname} className="animate-rise">
                  <Outlet />
                </div>
              )}
            </div>
          </main>
        </div>
      </div>

      <BottomNav
        perms={perms}
        drawerOpen={mobileOpen}
        onMore={() => setMobileOpen(true)}
      />
    </>
  );
}
