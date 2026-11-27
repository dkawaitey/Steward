import { Lock } from "lucide-react";
import { Link } from "react-router";

import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";

/**
 * Shown when someone opens a page their role does not include.
 *
 * The page's data is only subscribed for roles that may read it, so rendering
 * the normal body would leave a permanent loading state. This explains the
 * limit instead and offers a way back.
 */
export function NoAccess({ page }: { page: string }) {
  return (
    <div className="flex min-h-[60vh] items-center justify-center">
      <Empty className="max-w-md">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Lock className="size-5" />
          </EmptyMedia>
          <EmptyTitle className="font-mono text-sm uppercase tracking-wide">
            No access
          </EmptyTitle>
          <EmptyDescription>
            {page} is limited to Administrators and Auditors. If you believe
            you should have access, ask an Administrator to review your role
            and link your account.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button asChild variant="outline" size="sm">
            <Link to="/dashboard">Back to overview</Link>
          </Button>
        </EmptyContent>
      </Empty>
    </div>
  );
}
