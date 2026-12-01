"use client";

import {
  BellOffIcon,
  CheckCircle2Icon,
  ClockIcon,
  KeyRoundIcon,
  LayersIcon,
  MailIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  RefreshCwIcon,
  Trash2Icon,
  XCircleIcon,
} from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { ModelPicker } from "@/components/chat/model-picker";
import { SubpageHeader } from "@/components/chat/subpage-header";
import { toast } from "@/components/chat/toast";
import { useUiLocale } from "@/hooks/use-ui-locale";
import { AUTO_MODEL_ID, type Effort, isEffort } from "@/lib/ai/catalog";
import { fillCopy, type UiCopy } from "@/lib/ui-copy";
import { cn, fetcher } from "@/lib/utils";

type ScheduleRow = {
  id: string;
  cronExpression: string;
  timezone: string;
  prompt: string;
  enabled: boolean;
  nextRunAt: string;
  lastRunAt: string | null;
  lastError: string | null;
  lastOutput: string | null;
  createdAt: string;
  modelId?: string | null;
  effort?: string | null;
};

type PresetItem = {
  id: string;
  label: string;
  description: string;
  cronExpression: string;
  timezone: string;
  prompt: string;
};

type SchedulesResponse = {
  schedules: ScheduleRow[];
  presets?: PresetItem[];
  routinesEnabled?: boolean;
};

type TaskItem = {
  id: string;
  kind: string;
  title: string;
  prompt: string;
  status: string;
  riskLevel: string;
  steps: Array<{ step: number; message: string; timestamp: string }>;
  output: string | null;
  error: string | null;
  createdAt: string;
};

type TasksResponse = {
  status: "ready" | "setup_required";
  tasks: TaskItem[];
};

type VaultItem = {
  id: string;
  name: string;
  provider: string;
  keyHint: string;
  updatedAt: string;
};

type VaultResponse = {
  status: "ready" | "key_missing" | "not_configured" | "setup_required";
  secrets: VaultItem[];
};

type EventTriggerCatalogItem = {
  source: string;
  label: { en: string; tr: string };
  status: "active" | "webhook_ready" | "extensible";
  supportedEvents: string[];
};

type EventTriggerItem = {
  id: string;
  source: string;
  eventFilter: string;
  title: string;
  promptTemplate: string;
  enabled: boolean;
  createdAt: string;
};

type EventTriggersResponse = {
  catalog: EventTriggerCatalogItem[];
  triggers: EventTriggerItem[];
};

const SCHEDULE_OPTIONS = [
  { labelKey: "routines_schedule_weekdays0800", cron: "0 8 * * 1-5" },
  { labelKey: "routines_schedule_weekdays0730", cron: "30 7 * * 1-5" },
  { labelKey: "routines_schedule_daily0900", cron: "0 9 * * *" },
  { labelKey: "routines_schedule_fridays1700", cron: "0 17 * * 5" },
  { labelKey: "routines_schedule_monthStart0830", cron: "30 8 1-5 * *" },
  { labelKey: "routines_schedule_custom", cron: "custom" },
] as const satisfies readonly { labelKey: keyof UiCopy; cron: string }[];

function describeCron(copy: UiCopy, cron: string): string {
  const match = SCHEDULE_OPTIONS.find((opt) => opt.cron === cron);
  return match ? copy[match.labelKey] : cron;
}

const EVENT_STATUS_KEYS = {
  active: "routines_eventStatus_active",
  webhook_ready: "routines_eventStatus_webhook_ready",
  extensible: "routines_eventStatus_extensible",
} as const satisfies Record<EventTriggerCatalogItem["status"], keyof UiCopy>;

function taskStatusLabel(copy: UiCopy, status: string): string {
  switch (status) {
    case "queued":
      return copy.tasksStatusQueued;
    case "running":
      return copy.tasksStatusRunning;
    case "awaiting_approval":
      return copy.tasksStatusAwaiting;
    case "succeeded":
      return copy.tasksStatusSucceeded;
    case "failed":
      return copy.tasksStatusFailed;
    case "cancelled":
      return copy.tasksStatusCancelled;
    default:
      return status.replace(/_/g, " ");
  }
}

export default function RoutinesPage() {
  return (
    <Suspense fallback={<div className="h-dvh w-full bg-background" />}>
      <RoutinesPageContent />
    </Suspense>
  );
}

function RoutinesPageContent() {
  const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
  const searchParams = useSearchParams();
  const { mutate: globalMutate } = useSWRConfig();
  const [tab, setTab] = useState<"routines" | "tasks" | "vault">("routines");

  useEffect(() => {
    const requested = searchParams.get("tab");
    if (
      requested === "vault" ||
      requested === "tasks" ||
      requested === "routines"
    ) {
      setTab(requested);
    }
  }, [searchParams]);

  const [scheduleChoice, setScheduleChoice] = useState<string>("0 8 * * 1-5");
  const [cronExpression, setCronExpression] = useState("0 8 * * 1-5");
  const [timezone, setTimezone] = useState("Europe/London");
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const { locale, copy } = useUiLocale();

  const [eventSource, setEventSource] = useState("gmail");
  const [eventFilter, setEventFilter] = useState("*");
  const [eventTitle, setEventTitle] = useState("");
  const [eventPrompt, setEventPrompt] = useState("");
  const [eventBusy, setEventBusy] = useState(false);

  useEffect(() => {
    try {
      const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (detected) {
        setTimezone(detected);
      }
    } catch {
      /* keep default */
    }
  }, []);

  const { data: schedulesData, mutate: mutateSchedules } =
    useSWR<SchedulesResponse>(`${basePath}/api/schedules`, fetcher);

  const { data: tasksData, mutate: mutateTasks } = useSWR<TasksResponse>(
    `${basePath}/api/tasks`,
    fetcher
  );

  const { data: vaultData, mutate: mutateVault } = useSWR<VaultResponse>(
    `${basePath}/api/vault`,
    fetcher
  );
  const { data: triggersData, mutate: mutateTriggers } =
    useSWR<EventTriggersResponse>(`${basePath}/api/routines/triggers`, fetcher);
  const { data: connectorsData, mutate: mutateConnectors } = useSWR<{
    gmailReady?: boolean;
    githubReady?: boolean;
    googleSignInReady?: boolean;
  }>(`${basePath}/api/connectors`, fetcher, {
    revalidateOnFocus: false,
  });
  const { data: setupStatus } = useSWR<{
    googleConnected?: boolean;
    githubConnected?: boolean;
    googleSignInReady?: boolean;
  }>(`${basePath}/api/setup-status`, fetcher, {
    revalidateOnFocus: false,
  });
  const connectorsLoading = !connectorsData && !setupStatus;
  const googleConnected =
    connectorsData?.gmailReady !== undefined
      ? Boolean(connectorsData.gmailReady)
      : Boolean(setupStatus?.googleConnected);
  const githubConnected =
    connectorsData?.githubReady !== undefined
      ? Boolean(connectorsData.githubReady)
      : Boolean(setupStatus?.githubConnected);
  const googleSignInReady =
    connectorsData?.googleSignInReady ?? setupStatus?.googleSignInReady ?? true;

  async function handleCreateRoutine(event: React.FormEvent) {
    event.preventDefault();
    if (!prompt.trim()) {
      return;
    }
    setBusy(true);
    try {
      const response = await fetch(`${basePath}/api/schedules`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          cronExpression: cronExpression.trim(),
          timezone: timezone.trim(),
          prompt: prompt.trim(),
        }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error ?? copy.routines_createFailed);
      }
      setPrompt("");
      await mutateSchedules();
      toast({ type: "success", description: copy.routines_saved });
    } catch (err) {
      toast({
        type: "error",
        description:
          err instanceof Error ? err.message : copy.routines_createFailed,
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleRoutine(id: string, enabled: boolean) {
    const response = await fetch(`${basePath}/api/schedules/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled }),
    });
    if (response.ok) {
      await mutateSchedules();
    } else {
      toast({ type: "error", description: copy.routines_updateFailed });
    }
  }

  async function handleRoutineModel(
    id: string,
    modelId: string,
    effort: Effort | null
  ) {
    const response = await fetch(`${basePath}/api/schedules/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ modelId, effort }),
    });
    if (response.ok) {
      await mutateSchedules();
    } else {
      toast({ type: "error", description: copy.modelSaveFailed });
    }
  }

  async function handleRunNow(id: string) {
    const response = await fetch(`${basePath}/api/schedules/${id}`, {
      method: "POST",
    });
    if (response.ok) {
      await Promise.all([mutateSchedules(), mutateTasks()]);
      setTab("tasks");
      toast({
        type: "success",
        description: copy.routines_testRunQueued,
      });
    } else {
      const body = await response.json().catch(() => ({}));
      toast({
        type: "error",
        description: body.error ?? copy.routines_testRunFailed,
      });
    }
  }

  async function handleDeleteRoutine(id: string) {
    const response = await fetch(`${basePath}/api/schedules/${id}`, {
      method: "DELETE",
    });
    if (response.ok) {
      await mutateSchedules();
    }
  }

  async function handleCreateEventTrigger(event: React.FormEvent) {
    event.preventDefault();
    if (!eventPrompt.trim()) {
      return;
    }
    setEventBusy(true);
    try {
      const response = await fetch(`${basePath}/api/routines/triggers`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          source: eventSource,
          eventFilter: eventFilter.trim() || "*",
          title:
            eventTitle.trim() ||
            fillCopy(copy.routines_eventDefaultTitle, {
              source: eventSource,
              prompt: eventPrompt.trim().slice(0, 60),
            }),
          promptTemplate: eventPrompt.trim(),
        }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error ?? copy.routines_eventSaveFailed);
      }
      setEventTitle("");
      setEventPrompt("");
      await mutateTriggers();
      toast({ type: "success", description: copy.saveEventTrigger });
    } catch (err) {
      toast({
        type: "error",
        description:
          err instanceof Error ? err.message : copy.routines_eventSaveFailed,
      });
    } finally {
      setEventBusy(false);
    }
  }

  async function handlePollEventTriggersNow() {
    setEventBusy(true);
    try {
      const res = await fetch(`${basePath}/api/routines/triggers`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "poll_now" }),
      });
      if (res.ok) {
        const data = (await res.json()) as { enqueuedCount?: number };
        await mutateTasks();
        toast({
          type: "success",
          description: fillCopy(copy.routines_eventPollResult, {
            count: data.enqueuedCount ?? 0,
          }),
        });
      }
    } finally {
      setEventBusy(false);
    }
  }

  async function handleToggleEventTrigger(id: string, enabled: boolean) {
    const res = await fetch(`${basePath}/api/routines/triggers`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, enabled }),
    });
    if (res.ok) {
      await mutateTriggers();
    }
  }

  async function handleDeleteEventTrigger(id: string) {
    const res = await fetch(
      `${basePath}/api/routines/triggers?id=${encodeURIComponent(id)}`,
      { method: "DELETE" }
    );
    if (res.ok) {
      await mutateTriggers();
    }
  }

  async function handleCancelTask(id: string) {
    const response = await fetch(`${basePath}/api/tasks`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, action: "cancel" }),
    });
    if (response.ok) {
      await mutateTasks();
    }
  }

  async function handleApproveTask(id: string) {
    const response = await fetch(`${basePath}/api/tasks`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, action: "approve" }),
    });
    if (response.ok) {
      await mutateTasks();
      toast({
        type: "success",
        description: copy.routines_taskApproved,
      });
    }
  }

  return (
    <main className="h-dvh w-full overflow-x-hidden overflow-y-auto bg-background">
      <div className="mx-auto w-full min-w-0 max-w-2xl space-y-6 px-4 pb-[max(2.5rem,env(safe-area-inset-bottom))] md:px-6 md:pb-10">
        <SubpageHeader
          badge={
            <span className="rounded-full border border-[color:var(--hairline)] bg-card px-3 py-1 text-muted-foreground text-xs">
              {vaultData?.status === "ready"
                ? copy.routines_badgeVaultActive
                : copy.routines_badgePreview}
            </span>
          }
        />

        <div>
          <h1 className="font-semibold text-2xl tracking-tight">
            {copy.routines_title}
          </h1>
          <p className="mt-1 text-muted-foreground text-sm">
            {copy.routines_subtitle}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            className={cn(
              "inline-flex min-h-11 items-center gap-2 rounded-full border px-4 font-medium text-sm transition-colors",
              tab === "routines"
                ? "border-transparent bg-primary text-primary-foreground"
                : "border-[color:var(--hairline)] bg-card text-foreground hover:bg-muted"
            )}
            onClick={() => setTab("routines")}
            type="button"
          >
            <ClockIcon className="size-4" />
            {fillCopy(copy.routines_tabRoutines, {
              count: schedulesData?.schedules.length ?? 0,
            })}
          </button>
          <button
            className={cn(
              "inline-flex min-h-11 items-center gap-2 rounded-full border px-4 font-medium text-sm transition-colors",
              tab === "tasks"
                ? "border-transparent bg-primary text-primary-foreground"
                : "border-[color:var(--hairline)] bg-card text-foreground hover:bg-muted"
            )}
            onClick={() => setTab("tasks")}
            type="button"
          >
            <LayersIcon className="size-4" />
            {fillCopy(copy.routines_tabTasks, {
              count: tasksData?.tasks.length ?? 0,
            })}
          </button>
          <button
            className={cn(
              "inline-flex min-h-11 items-center gap-2 rounded-full border px-4 font-medium text-sm transition-colors",
              tab === "vault"
                ? "border-transparent bg-primary text-primary-foreground"
                : "border-[color:var(--hairline)] bg-card text-foreground hover:bg-muted"
            )}
            onClick={() => setTab("vault")}
            type="button"
          >
            <KeyRoundIcon className="size-4" />
            {fillCopy(copy.routines_tabConnections, {
              count: vaultData?.secrets.length ?? 0,
            })}
          </button>
        </div>

        {tab === "routines" && (
          <div className="space-y-4">
            {schedulesData?.presets && schedulesData.presets.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {schedulesData.presets.map((preset) => (
                  <button
                    className="min-h-10 rounded-full border border-[color:var(--hairline)] bg-card px-3.5 text-foreground text-xs hover:bg-muted"
                    key={preset.id}
                    onClick={() => {
                      const known = SCHEDULE_OPTIONS.find(
                        (opt) => opt.cron === preset.cronExpression
                      );
                      setScheduleChoice(
                        known ? preset.cronExpression : "custom"
                      );
                      setCronExpression(preset.cronExpression);
                      setTimezone(preset.timezone);
                      setPrompt(preset.prompt);
                    }}
                    title={preset.description}
                    type="button"
                  >
                    + {preset.label}
                  </button>
                ))}
              </div>
            )}

            <form
              className="space-y-4 rounded-2xl border border-[color:var(--hairline)] bg-card p-4"
              onSubmit={handleCreateRoutine}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-semibold text-[15px]">
                  {copy.routines_newHeading}
                </h2>
                <span
                  className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 font-medium text-[11px] text-emerald-700 dark:text-emerald-300"
                  data-testid="quiet-checkin-badge"
                >
                  <BellOffIcon className="size-3" />
                  {copy.quietCheckInBadge}
                </span>
              </div>

              <label className="block space-y-1.5 text-sm">
                <span className="text-muted-foreground text-xs">
                  {fillCopy(copy.routines_whenLabel, { timezone })}
                </span>
                <select
                  className="min-h-11 w-full rounded-xl border border-[color:var(--hairline)] bg-background px-3 text-[16px] text-foreground"
                  onChange={(e) => {
                    const val = e.target.value;
                    setScheduleChoice(val);
                    if (val !== "custom") {
                      setCronExpression(val);
                    }
                  }}
                  value={scheduleChoice}
                >
                  {SCHEDULE_OPTIONS.map((opt) => (
                    <option key={opt.labelKey} value={opt.cron}>
                      {copy[opt.labelKey]}
                    </option>
                  ))}
                </select>
              </label>

              {scheduleChoice === "custom" && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block space-y-1.5 text-sm">
                    <span className="text-muted-foreground text-xs">
                      {copy.routines_customCronLabel}
                    </span>
                    <input
                      className="min-h-11 w-full rounded-xl border border-[color:var(--hairline)] bg-background px-3 font-mono text-[16px] text-foreground"
                      onChange={(e) => setCronExpression(e.target.value)}
                      placeholder="0 8 * * 1-5"
                      required
                      value={cronExpression}
                    />
                  </label>
                  <label className="block space-y-1.5 text-sm">
                    <span className="text-muted-foreground text-xs">
                      {copy.routines_timezoneLabel}
                    </span>
                    <input
                      className="min-h-11 w-full rounded-xl border border-[color:var(--hairline)] bg-background px-3 text-[16px] text-foreground"
                      onChange={(e) => setTimezone(e.target.value)}
                      placeholder="Europe/London"
                      required
                      value={timezone}
                    />
                  </label>
                </div>
              )}

              <label className="block space-y-1.5 text-sm">
                <span className="text-muted-foreground text-xs">
                  {copy.routines_instructionsLabel}
                </span>
                <textarea
                  className="min-h-24 w-full rounded-xl border border-[color:var(--hairline)] bg-background p-3 text-[16px] text-foreground"
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder={copy.routines_instructionsPlaceholder}
                  required
                  value={prompt}
                />
              </label>

              <div className="flex justify-end">
                <button
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-primary px-5 font-medium text-primary-foreground text-sm disabled:opacity-50"
                  disabled={busy}
                  type="submit"
                >
                  <PlusIcon className="size-4" />
                  {copy.routines_saveButton}
                </button>
              </div>
            </form>

            {(schedulesData?.schedules ?? []).length === 0 ? (
              <p className="rounded-2xl border border-[color:var(--hairline)] bg-card p-6 text-center text-muted-foreground text-sm">
                {copy.routines_empty}
              </p>
            ) : (
              <div className="divide-y divide-[color:var(--hairline)] rounded-2xl border border-[color:var(--hairline)] bg-card">
                {schedulesData?.schedules.map((job) => (
                  <article className="space-y-3 p-4" key={job.id}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-foreground text-sm">
                          {describeCron(copy, job.cronExpression)}
                        </span>
                        <span className="text-muted-foreground text-xs">
                          {job.timezone}
                        </span>
                        <span
                          className={cn(
                            "rounded-full px-2.5 py-0.5 font-medium text-xs",
                            job.enabled
                              ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                              : "bg-muted text-muted-foreground"
                          )}
                        >
                          {job.enabled
                            ? copy.routines_statusActive
                            : copy.routines_statusPaused}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-[color:var(--hairline)] px-3.5 text-xs hover:bg-muted"
                          onClick={() => handleRunNow(job.id)}
                          type="button"
                        >
                          <PlayIcon className="size-3.5" />
                          {copy.routines_testRun}
                        </button>
                        <button
                          aria-label={
                            job.enabled
                              ? copy.routines_pauseAria
                              : copy.routines_resumeAria
                          }
                          className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-[color:var(--hairline)] px-3.5 text-xs hover:bg-muted"
                          onClick={() =>
                            handleToggleRoutine(job.id, !job.enabled)
                          }
                          type="button"
                        >
                          <PauseIcon className="size-3.5" />
                          {job.enabled
                            ? copy.routines_pause
                            : copy.routines_resume}
                        </button>
                        <button
                          aria-label={copy.routines_deleteAria}
                          className="inline-flex size-11 items-center justify-center rounded-full text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                          onClick={() => handleDeleteRoutine(job.id)}
                          type="button"
                        >
                          <Trash2Icon className="size-4" />
                        </button>
                      </div>
                    </div>
                    <p className="whitespace-pre-wrap text-[15px]">
                      {job.prompt}
                    </p>
                    <div
                      className="flex flex-wrap items-center gap-1"
                      data-testid={`routine-model-${job.id}`}
                    >
                      <span className="text-muted-foreground text-xs">
                        {copy.routineModelLabel}
                      </span>
                      <ModelPicker
                        onChange={(modelId, effort) =>
                          handleRoutineModel(job.id, modelId, effort)
                        }
                        selectedEffort={
                          isEffort(job.effort) ? job.effort : null
                        }
                        selectedModelId={job.modelId ?? AUTO_MODEL_ID}
                        surface="task"
                      />
                    </div>
                    {job.lastOutput && (
                      <p className="whitespace-pre-wrap rounded-xl bg-muted/50 p-3 text-[13px] text-foreground">
                        {job.lastOutput}
                      </p>
                    )}
                    <p className="text-muted-foreground text-xs tabular-nums">
                      {fillCopy(copy.routines_nextWindow, {
                        next: new Date(job.nextRunAt).toLocaleString(locale),
                        last: job.lastRunAt
                          ? new Date(job.lastRunAt).toLocaleString(locale)
                          : copy.routines_lastRunNever,
                      })}
                    </p>
                  </article>
                ))}
              </div>
            )}

            <section
              className="space-y-3 pt-2"
              data-testid="event-triggered-routines-section"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-semibold text-lg tracking-tight">
                    {copy.eventTriggersHeading}
                  </h2>
                  <p className="text-muted-foreground text-xs">
                    {copy.eventTriggersDescription}
                  </p>
                </div>
                <button
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-[color:var(--hairline)] bg-card px-3.5 font-medium text-foreground text-xs hover:bg-muted disabled:opacity-50"
                  data-testid="poll-event-triggers-button"
                  disabled={eventBusy}
                  onClick={handlePollEventTriggersNow}
                  type="button"
                >
                  <RefreshCwIcon className="size-3.5" />
                  {copy.checkNowButton}
                </button>
              </div>

              <form
                className="space-y-3.5 rounded-2xl border border-[color:var(--hairline)] bg-card p-4"
                onSubmit={handleCreateEventTrigger}
              >
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block space-y-1.5 text-sm">
                    <span className="text-muted-foreground text-xs">
                      {copy.routines_eventSourceLabel}
                    </span>
                    <select
                      className="min-h-11 w-full rounded-xl border border-[color:var(--hairline)] bg-background px-3 text-[15px] text-foreground"
                      data-testid="event-trigger-source-select"
                      onChange={(e) => setEventSource(e.target.value)}
                      value={eventSource}
                    >
                      {(
                        triggersData?.catalog ?? [
                          {
                            source: "gmail",
                            label: {
                              en: copy.eventSourceGmail,
                              tr: copy.eventSourceGmail,
                            },
                            status: "active" as const,
                            supportedEvents: ["email.received"],
                          },
                          {
                            source: "github",
                            label: {
                              en: copy.eventSourceGithub,
                              tr: copy.eventSourceGithub,
                            },
                            status: "webhook_ready" as const,
                            supportedEvents: ["pull_request.opened"],
                          },
                          {
                            source: "slack",
                            label: {
                              en: copy.eventSourceSlack,
                              tr: copy.eventSourceSlack,
                            },
                            status: "extensible" as const,
                            supportedEvents: ["app_mention"],
                          },
                        ]
                      ).map((item) => (
                        <option key={item.source} value={item.source}>
                          {`${item.label[locale]} (${copy[EVENT_STATUS_KEYS[item.status]] ?? item.status})`}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block space-y-1.5 text-sm">
                    <span className="text-muted-foreground text-xs">
                      {copy.eventFilterLabel}
                    </span>
                    <input
                      className="min-h-11 w-full rounded-xl border border-[color:var(--hairline)] bg-background px-3 font-mono text-[15px] text-foreground"
                      data-testid="event-trigger-filter-input"
                      onChange={(e) => setEventFilter(e.target.value)}
                      placeholder={copy.routines_eventFilterPlaceholder}
                      value={eventFilter}
                    />
                  </label>
                </div>

                <label className="block space-y-1.5 text-sm">
                  <span className="text-muted-foreground text-xs">
                    {copy.routines_eventTitleLabel}
                  </span>
                  <input
                    className="min-h-11 w-full rounded-xl border border-[color:var(--hairline)] bg-background px-3 text-[15px] text-foreground"
                    onChange={(e) => setEventTitle(e.target.value)}
                    placeholder={copy.routines_eventTitlePlaceholder}
                    value={eventTitle}
                  />
                </label>

                <label className="block space-y-1.5 text-sm">
                  <span className="text-muted-foreground text-xs">
                    {copy.routines_eventInstructionsLabel}
                  </span>
                  <textarea
                    className="min-h-20 w-full rounded-xl border border-[color:var(--hairline)] bg-background p-3 text-[15px] text-foreground"
                    data-testid="event-trigger-prompt-input"
                    onChange={(e) => setEventPrompt(e.target.value)}
                    placeholder={copy.routines_eventInstructionsPlaceholder}
                    required
                    value={eventPrompt}
                  />
                </label>

                <div className="flex justify-end">
                  <button
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-primary px-5 font-medium text-primary-foreground text-sm disabled:opacity-50"
                    data-testid="save-event-trigger-button"
                    disabled={eventBusy}
                    type="submit"
                  >
                    <MailIcon className="size-4" />
                    {copy.saveEventTrigger}
                  </button>
                </div>
              </form>

              {(triggersData?.triggers ?? []).length > 0 && (
                <div className="divide-y divide-[color:var(--hairline)] rounded-2xl border border-[color:var(--hairline)] bg-card">
                  {triggersData?.triggers.map((trig) => (
                    <article className="space-y-2 p-4" key={trig.id}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-full bg-primary/10 px-2.5 py-0.5 font-medium text-primary text-xs uppercase">
                            {trig.source}
                          </span>
                          <span className="font-medium text-foreground text-sm">
                            {trig.title}
                          </span>
                          <span className="font-mono text-muted-foreground text-xs">
                            {fillCopy(copy.routines_eventFilterPrefix, {
                              filter: trig.eventFilter,
                            })}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            className="inline-flex min-h-9 items-center rounded-full border border-[color:var(--hairline)] px-3 text-xs hover:bg-muted"
                            onClick={() =>
                              handleToggleEventTrigger(trig.id, !trig.enabled)
                            }
                            type="button"
                          >
                            {trig.enabled
                              ? copy.routines_pause
                              : copy.routines_resume}
                          </button>
                          <button
                            aria-label={copy.routines_eventDeleteAria}
                            className="inline-flex size-9 items-center justify-center rounded-full text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                            onClick={() => handleDeleteEventTrigger(trig.id)}
                            type="button"
                          >
                            <Trash2Icon className="size-4" />
                          </button>
                        </div>
                      </div>
                      <p className="whitespace-pre-wrap text-muted-foreground text-xs">
                        {trig.promptTemplate}
                      </p>
                    </article>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}

        {tab === "tasks" && (
          <div className="space-y-3">
            {tasksData?.status === "setup_required" && (
              <div className="rounded-2xl border border-[color:var(--hairline)] bg-card p-4 text-sm">
                <p className="font-medium text-foreground">
                  {copy.routines_tasksSetupTitle}
                </p>
                <p className="mt-1 text-muted-foreground text-xs">
                  {copy.routines_tasksSetupBody}
                </p>
              </div>
            )}

            {(tasksData?.tasks ?? []).length === 0 ? (
              <p className="rounded-2xl border border-[color:var(--hairline)] bg-card p-6 text-center text-muted-foreground text-sm">
                {copy.routines_tasksEmpty}
              </p>
            ) : (
              <div className="divide-y divide-[color:var(--hairline)] rounded-2xl border border-[color:var(--hairline)] bg-card">
                {tasksData?.tasks.map((task) => (
                  <article className="space-y-2.5 p-4" key={task.id}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-semibold text-[15px]">
                          {task.title}
                        </h3>
                        <span className="rounded-full bg-muted px-2.5 py-0.5 font-medium text-xs">
                          {taskStatusLabel(copy, task.status)}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        {task.status === "awaiting_approval" && (
                          <button
                            className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-foreground px-3.5 font-medium text-background text-xs"
                            onClick={() => handleApproveTask(task.id)}
                            type="button"
                          >
                            <PlayIcon className="size-3.5" />
                            {copy.routines_taskApprove}
                          </button>
                        )}
                        {(task.status === "queued" ||
                          task.status === "running" ||
                          task.status === "awaiting_approval") && (
                          <button
                            className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-[color:var(--hairline)] px-3.5 text-xs hover:bg-muted"
                            onClick={() => handleCancelTask(task.id)}
                            type="button"
                          >
                            <XCircleIcon className="size-3.5" />
                            {copy.routines_taskCancel}
                          </button>
                        )}
                      </div>
                    </div>
                    {task.output && (
                      <p className="rounded-xl bg-muted/50 p-3 text-[13px] text-muted-foreground">
                        {task.output}
                      </p>
                    )}
                    {task.steps.length > 0 && (
                      <ul className="space-y-1 text-muted-foreground text-xs">
                        {task.steps.map((step) => (
                          <li key={`${task.id}-${step.step}`}>
                            {step.step}. {step.message}
                          </li>
                        ))}
                      </ul>
                    )}
                  </article>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === "vault" && (
          <div className="space-y-4">
            <div className="rounded-2xl border border-[color:var(--hairline)] bg-card p-4 text-sm">
              <p className="font-medium text-foreground">
                {copy.routines_vaultIncludedTitle}
              </p>
              <p className="mt-1 text-muted-foreground text-xs">
                {copy.routines_vaultIncludedBody}
              </p>
            </div>

            <div className="divide-y divide-[color:var(--hairline)] rounded-2xl border border-[color:var(--hairline)] bg-card text-sm">
              <div className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="font-semibold text-[15px] text-foreground">
                    {copy.routines_googleTitle}
                  </p>
                  <p className="text-muted-foreground text-xs">
                    {copy.routines_googleBody}
                  </p>
                </div>
                {connectorsLoading ? (
                  <span className="rounded-full bg-muted px-3 py-1 text-muted-foreground text-xs">
                    {copy.routines_checking}
                  </span>
                ) : googleConnected ? (
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-1 font-medium text-emerald-700 text-xs dark:text-emerald-300">
                      <CheckCircle2Icon className="size-3.5" />
                      {copy.routines_connected}
                    </span>
                    <button
                      className="min-h-11 rounded-full border border-[color:var(--hairline)] px-3.5 text-muted-foreground text-xs hover:bg-muted hover:text-foreground"
                      onClick={async () => {
                        await fetch(
                          `${basePath}/api/connectors?provider=google`,
                          { method: "DELETE" }
                        );
                        await Promise.all([
                          mutateVault(),
                          mutateConnectors(),
                          globalMutate(`${basePath}/api/setup-status`),
                        ]);
                      }}
                      type="button"
                    >
                      {copy.routines_disconnect}
                    </button>
                  </div>
                ) : googleSignInReady ? (
                  <a
                    className="inline-flex min-h-11 shrink-0 items-center rounded-full bg-primary px-4 font-medium text-primary-foreground text-xs transition-colors hover:bg-primary/90"
                    href={`${basePath}/connect/google/start?returnTo=${encodeURIComponent("/routines?tab=vault")}`}
                    rel="noopener noreferrer"
                    target="_blank"
                  >
                    {copy.routines_connectGoogle}
                  </a>
                ) : (
                  <button
                    className="inline-flex min-h-11 shrink-0 items-center rounded-full bg-primary px-4 font-medium text-primary-foreground text-xs opacity-50"
                    disabled
                    type="button"
                  >
                    {copy.routines_connectGoogle}
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="font-semibold text-[15px] text-foreground">
                    {copy.routines_githubTitle}{" "}
                    <span className="font-normal text-muted-foreground text-xs">
                      {copy.routines_optional}
                    </span>
                  </p>
                  <p className="text-muted-foreground text-xs">
                    {copy.routines_githubBody}
                  </p>
                </div>
                {githubConnected ? (
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-1 font-medium text-emerald-700 text-xs dark:text-emerald-300">
                      <CheckCircle2Icon className="size-3.5" />
                      {copy.routines_connected}
                    </span>
                    <button
                      className="min-h-11 rounded-full border border-[color:var(--hairline)] px-3.5 text-muted-foreground text-xs hover:bg-muted hover:text-foreground"
                      onClick={async () => {
                        await fetch(
                          `${basePath}/api/connectors?provider=github`,
                          { method: "DELETE" }
                        );
                        await Promise.all([
                          mutateVault(),
                          mutateConnectors(),
                          globalMutate(`${basePath}/api/setup-status`),
                        ]);
                      }}
                      type="button"
                    >
                      {copy.routines_disconnect}
                    </button>
                  </div>
                ) : (
                  <Link
                    className="inline-flex min-h-11 shrink-0 items-center rounded-full border border-[color:var(--hairline)] bg-background px-4 font-medium text-foreground text-xs transition-colors hover:bg-muted"
                    href="/setup"
                  >
                    {copy.routines_setupChecklist}
                  </Link>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
