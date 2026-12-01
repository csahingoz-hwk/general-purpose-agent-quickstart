"use client";

import { ApprovalsInbox } from "@/components/approvals/approvals-inbox";
import { SubpageHeader } from "@/components/chat/subpage-header";

/** Same inbox as on the Tasks page, on its own address (nav badge target). */
export default function ApprovalsPage() {
  return (
    <main className="h-dvh w-full overflow-x-hidden overflow-y-auto bg-background">
      <div className="mx-auto w-full min-w-0 max-w-2xl space-y-6 px-4 pb-[max(2.5rem,env(safe-area-inset-bottom))] md:px-6 md:pb-10">
        <SubpageHeader />
        <ApprovalsInbox defaultShowHistory />
      </div>
    </main>
  );
}
