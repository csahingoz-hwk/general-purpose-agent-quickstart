"use client";

import { SubpageHeader } from "@/components/chat/subpage-header";
import { VaultPanel } from "@/components/setup/vault-panel";
import { useUiLocale } from "@/hooks/use-ui-locale";

export default function VaultPage() {
  const { copy } = useUiLocale();
  return (
    <main className="h-dvh w-full overflow-x-hidden overflow-y-auto bg-background">
      <div className="mx-auto w-full min-w-0 max-w-2xl space-y-6 px-4 pb-[max(2.5rem,env(safe-area-inset-bottom))] md:px-6 md:pb-10">
        <SubpageHeader />
        <div>
          <h1 className="font-semibold text-2xl tracking-tight">
            {copy.vaultTitle}
          </h1>
          <p className="mt-1 text-muted-foreground text-sm">
            {copy.vaultSubtitle}
          </p>
        </div>
        <VaultPanel />
      </div>
    </main>
  );
}
