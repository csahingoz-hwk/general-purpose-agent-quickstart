"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { connectGithubAccount } from "@/app/(auth)/actions";
import { SubpageHeader } from "@/components/chat/subpage-header";
import { toast } from "@/components/chat/toast";
import {
  SetupHubSections,
  type SetupUsageResponse,
} from "@/components/setup/setup-hub";
import { useUiLocale } from "@/hooks/use-ui-locale";
import type { SetupHubSection } from "@/lib/setup-hub";

type SetupStatusResponse = {
  sections: SetupHubSection[];
  googleConnected: boolean;
  githubConnected: boolean;
};

type UsageResponse = SetupUsageResponse;

async function jsonFetcher<T>(url: string): Promise<T> {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) {
    throw new Error("setup_status_failed");
  }
  return response.json() as Promise<T>;
}

export default function SetupPage() {
  return (
    <Suspense fallback={<div className="h-dvh w-full bg-background" />}>
      <SetupPageContent />
    </Suspense>
  );
}

function SetupPageContent() {
  const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
  const searchParams = useSearchParams();
  const { mutate: globalMutate } = useSWRConfig();
  const { locale, copy } = useUiLocale();
  const [busy, setBusy] = useState(false);

  const connectedParam = searchParams.get("connected");
  const { data, error, isLoading, mutate } = useSWR<SetupStatusResponse>(
    `${basePath}/api/setup-status${connectedParam ? "?refresh=1" : ""}`,
    jsonFetcher<SetupStatusResponse>,
    {
      revalidateOnFocus: true,
      revalidateOnReconnect: true,
      revalidateOnMount: true,
      dedupingInterval: 2000,
    }
  );
  const { data: usage } = useSWR<UsageResponse>(
    `${basePath}/api/usage`,
    jsonFetcher<UsageResponse>,
    { revalidateOnFocus: false }
  );

  useEffect(() => {
    if (connectedParam === "google") {
      toast({ type: "success", description: copy.toastGoogleConnected });
    } else if (connectedParam === "github") {
      toast({ type: "success", description: copy.toastGithubConnected });
    }
  }, [connectedParam, copy.toastGoogleConnected, copy.toastGithubConnected]);

  // Jump to the row named in the URL hash once the rows exist.
  useEffect(() => {
    if (!data || typeof window === "undefined" || !window.location.hash) {
      return;
    }
    const target = document.getElementById(window.location.hash.slice(1));
    target?.scrollIntoView({ block: "center" });
  }, [data]);

  async function handleDisconnect(target: "google" | "github") {
    setBusy(true);
    try {
      const res = await fetch(`${basePath}/api/connectors?provider=${target}`, {
        method: "DELETE",
      });
      if (res.ok) {
        await Promise.all([
          mutate(),
          globalMutate(`${basePath}/api/connectors`),
        ]);
        toast({
          type: "success",
          description:
            target === "google"
              ? copy.toastGoogleDisconnected
              : copy.toastGithubDisconnected,
        });
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="h-dvh w-full overflow-y-auto overflow-x-hidden bg-background">
      <div className="mx-auto w-full min-w-0 max-w-2xl space-y-6 px-4 pb-[max(2.5rem,env(safe-area-inset-bottom))] md:px-6 md:pb-10">
        <SubpageHeader />

        <div>
          <h1 className="font-semibold text-2xl tracking-tight">
            {copy.setupHubHeading}
          </h1>
          <p className="mt-1 text-muted-foreground text-sm">
            {copy.setupHubSubtitle}
          </p>
        </div>

        {error && !data ? (
          <div
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[color:var(--hairline)] bg-card p-4 text-sm"
            data-testid="setup-checklist-error"
          >
            <p className="text-muted-foreground">{copy.setupLoadError}</p>
            <button
              className="inline-flex min-h-10 items-center rounded-full border border-[color:var(--hairline)] bg-background px-4 font-medium text-foreground text-xs hover:bg-muted"
              onClick={() => mutate()}
              type="button"
            >
              {copy.setupRetry}
            </button>
          </div>
        ) : null}

        {isLoading && !data ? (
          <div
            className="h-64 animate-pulse rounded-2xl border border-[color:var(--hairline)] bg-card"
            data-testid="setup-checklist-skeleton"
          />
        ) : null}

        <SetupHubSections
          busy={busy}
          copy={copy}
          githubAction={connectGithubAccount}
          locale={locale}
          onDisconnect={handleDisconnect}
          sections={data?.sections ?? []}
          usage={usage}
        />
      </div>
    </main>
  );
}
