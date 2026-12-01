"use client";

import { MonitorSmartphoneIcon } from "lucide-react";
import Link from "next/link";
import { copyText } from "@/lib/ai/model-picker";
import { fillCopy, getCopy, type UiLocale } from "@/lib/ui-copy";

/**
 * Phase 3 (A3.3): shown next to the assistant's honest "no" when the owner
 * asks to use a model that can't run right now (Claude / GPT before the Mac
 * mini link). Links to the Setup row that fixes it.
 */
export function ModelConnectCard({
  modelName,
  reason,
  connectHref,
  locale = "en",
}: {
  modelName: string;
  reason: string;
  connectHref: string;
  locale?: UiLocale;
}) {
  const copy = getCopy(locale);
  const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
  const body =
    copyText(copy, `modelConnectCardBody_${reason}`) ||
    copy.modelConnectCardBody_needs_mac;
  return (
    <div
      className="flex w-full max-w-md flex-col gap-3 rounded-2xl border border-[color:var(--hairline)] bg-card p-4 text-sm"
      data-reason={reason}
      data-testid="model-connect-card"
    >
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-muted">
          <MonitorSmartphoneIcon aria-hidden="true" className="size-4" />
        </span>
        <div className="min-w-0">
          <p className="font-medium text-foreground">
            {fillCopy(copy.modelConnectCardTitle, { model: modelName })}
          </p>
          <p className="mt-1 text-muted-foreground text-[13px] leading-snug">
            {fillCopy(body, { model: modelName })}
          </p>
        </div>
      </div>
      <Link
        className="inline-flex min-h-11 w-fit items-center rounded-full bg-primary px-4 font-medium text-primary-foreground text-xs hover:bg-primary/90"
        data-testid="model-connect-card-link"
        href={`${basePath}${connectHref}`}
      >
        {copy.modelConnectCardAction}
      </Link>
    </div>
  );
}
