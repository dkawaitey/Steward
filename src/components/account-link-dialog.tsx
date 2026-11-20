import { Link2, Loader2, Search, Unlink } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { useQuery } from "convex/react";

import { api } from "@/convex/_generated/api";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { useMembers } from "@/hooks/use-members";
import { usePermissions } from "@/hooks/use-permissions";
import { linkAccount, unlinkAccount, type Member } from "@/lib/db";

export interface AuthAccount {
  id: string;
  email: string | null;
  name: string | null;
}

interface AccountLinkDialogProps {
  member: Member;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Administrator-controlled linking: choose an existing login account and
 * attach it to a member record. The account's email becomes that member's
 * authenticated identity — no account is created, and nothing is inferred
 * automatically. Unlinking removes the identity without touching the member.
 */
export function AccountLinkDialog({
  member,
  open,
  onOpenChange,
}: AccountLinkDialogProps) {
  const accounts = useQuery(api.users.listUsers);
  const members = useMembers();
  const perms = usePermissions();
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);

  const linkedEmail = member.accountLinkedEmail?.trim().toLowerCase() ?? null;
  const actor = {
    name: perms.identityName,
    email: perms.identityEmail,
    memberId: perms.linkedMember?.id ?? null,
  };

  const available = useMemo(() => {
    if (!accounts) return null;
    const q = query.trim().toLowerCase();
    return accounts
      .filter((a) => !!a.email?.trim())
      .filter((a) => {
        const email = a.email!.trim().toLowerCase();
        if (linkedEmail && email === linkedEmail) return false;
        const taken = members.some((m) => {
          const linked = m.accountLinkedEmail;
          return (
            m.id !== member.id &&
            typeof linked === "string" &&
            linked.trim().toLowerCase() === email
          );
        });
        if (taken) return false;
        if (q) {
          const haystack = `${a.email} ${a.name ?? ""}`.toLowerCase();
          if (!haystack.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => (a.email ?? "").localeCompare(b.email ?? ""));
  }, [accounts, members, member.id, linkedEmail, query]);

  const handleLink = async (account: AuthAccount) => {
    if (!account.email || busy) return;
    setBusy(true);
    try {
      await linkAccount(member.id, account.email, account.name, actor);
      toast.success("Account linked", {
        description: `${account.email} is now the login identity for ${member.name}.`,
      });
      onOpenChange(false);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Could not link account",
      );
    } finally {
      setBusy(false);
    }
  };

  const handleUnlink = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await unlinkAccount(member.id, actor);
      toast.success("Account unlinked", {
        description: `${member.name} no longer has a linked login identity.`,
      });
      onOpenChange(false);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Could not unlink account",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 font-mono">
            <Link2 className="size-4 text-primary" />
            Link account — {member.name}
          </DialogTitle>
          <DialogDescription>
            Pick the login account that belongs to this member. The email
            becomes their authenticated identity; their ministry position and
            class define what they can access.
          </DialogDescription>
        </DialogHeader>

        {member.accountLinkedEmail && (
          <div className="rounded-md border border-income/30 bg-income/5 p-3">
            <p className="text-[10px] font-medium uppercase tracking-[0.16em] text-muted-foreground">
              Currently linked
            </p>
            <div className="mt-1.5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate font-mono text-sm text-income">
                  {member.accountLinkedEmail}
                </p>
                {member.accountLinkedName && (
                  <p className="truncate text-xs text-muted-foreground">
                    {member.accountLinkedName}
                  </p>
                )}
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="shrink-0 font-mono text-xs"
                onClick={handleUnlink}
                disabled={busy}
              >
                {busy ? (
                  <Loader2 className="mr-1 size-3 animate-spin" />
                ) : (
                  <Unlink className="mr-1 size-3" />
                )}
                Unlink
              </Button>
            </div>
          </div>
        )}

        <div className="flex flex-col gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              placeholder="Search accounts…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="pl-9 font-mono text-sm"
            />
          </div>

          {available === null ? (
            <div className="flex items-center gap-2 rounded-md border bg-muted/40 px-3 py-3 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              Loading login accounts…
            </div>
          ) : available.length === 0 ? (
            <Empty className="py-8">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <span className="font-mono text-lg text-muted-foreground">
                    ∅
                  </span>
                </EmptyMedia>
                <EmptyTitle className="font-mono text-xs uppercase tracking-wide">
                  No unlinked accounts
                </EmptyTitle>
                <EmptyDescription>
                  Every account with an email is already linked to a member, or
                  none have logged in yet.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <div className="flex max-h-64 flex-col gap-1 overflow-y-auto">
              {available.map((account) => (
                <button
                  key={account.id}
                  type="button"
                  onClick={() => handleLink(account)}
                  disabled={busy}
                  className="flex items-center justify-between gap-3 rounded-md border px-3 py-2 text-left transition-colors hover:border-primary/40 hover:bg-primary/5 disabled:opacity-60"
                >
                  <div className="min-w-0">
                    <p className="truncate font-mono text-xs">{account.email}</p>
                    {account.name && (
                      <p className="truncate text-xs text-muted-foreground">
                        {account.name}
                      </p>
                    )}
                  </div>
                  <Link2 className="size-4 shrink-0 text-primary" />
                </button>
              ))}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
