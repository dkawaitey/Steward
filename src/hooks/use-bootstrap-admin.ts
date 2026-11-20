import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useMutation } from "convex/react";

import { api } from "@/convex/_generated/api";
import { useAuth } from "@/hooks/use-auth";
import {
  getFirstAdminLocal,
  saveFirstAdminLocal,
  setFirstAdminCache,
  type FirstAdminRecord,
} from "@/lib/db";

/**
 * First-run bootstrap: the very first account that logs in becomes the
 * initial Administrator — no member record required.
 *
 * The claim lives in Convex so "first account" is global across devices, and
 * the result is cached locally so permissions resolve offline. No member
 * record is created here: the Administrator builds the Member Directory and
 * links accounts to members explicitly. Guarded by a module-level promise so
 * React StrictMode's double-mount can't claim twice; guests and anonymous
 * accounts never claim.
 */
let claimPromise: Promise<FirstAdminRecord> | null = null;

export function useBootstrapFirstAdmin(): void {
  const { user, isLoading } = useAuth();
  const claimFirstAdmin = useMutation(api.users.claimFirstAdmin);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (isLoading || done) return;

    const email = (user?.email ?? "").trim().toLowerCase();
    if (!email || !user) {
      setDone(true); // guests and anonymous accounts never claim
      return;
    }
    const u = user;

    void (async () => {
      // Already resolved on this device? (covers offline reloads)
      const local = await getFirstAdminLocal();
      if (local) {
        setFirstAdminCache(local);
        setDone(true);
        return;
      }

      if (!claimPromise) {
        claimPromise = claimFirstAdmin({
          name: u.name?.trim() || undefined,
        })
          .then((row) => {
            const record: FirstAdminRecord = {
              email: row.email.toLowerCase(),
              name: row.name ?? null,
              claimedAt: row.claimedAt,
            };
            return saveFirstAdminLocal(record).then(() => record);
          })
          .catch((error) => {
            claimPromise = null; // allow a retry on the next mount
            throw error;
          });
      }

      try {
        const record = await claimPromise;
        setFirstAdminCache(record);
        if (record.email === email) {
          toast.success("Welcome, administrator", {
            description:
              "You are the first account — the full system is unlocked for you.",
          });
        }
      } catch (error) {
        console.error("[steward] could not claim first-account status:", error);
        toast.error("Could not confirm administrator access", {
          description:
            error instanceof Error ? error.message : "Unknown error",
        });
      } finally {
        setDone(true);
      }
    })();
  }, [isLoading, user, done, claimFirstAdmin]);
}
