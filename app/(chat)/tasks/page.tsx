"use client";

import { useState } from "react";
import useSWR from "swr";
import { ApprovalsInbox } from "@/components/approvals/approvals-inbox";
import { SubpageHeader } from "@/components/chat/subpage-header";
import { toast } from "@/components/chat/toast";
import { useUiLocale } from "@/hooks/use-ui-locale";
import { AUTO_MODEL_ID, getCatalogEntry } from "@/lib/ai/catalog";
import { copyText } from "@/lib/ai/model-picker";
import type { UiCopy } from "@/lib/ui-copy";
import { cn, fetcher } from "@/lib/utils";

type TaskStep = { step: number; message: string; timestamp: string };
type TaskRow = {
  id: string;
  kind: string;
  title: string;
  status: string;
  steps: TaskStep[];
  output: string | null;
  downloads?: { filename: string; href: string }[];
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
  parentTaskId: string | null;
  awaitingApproval: { toolName: string; inputPreview: string } | null;
  modelId?: string | null;
  effort?: string | null;
};
type TasksResponse = { status: string; tasks: TaskRow[] };

const RUNNING = new Set(["queued", "running"]);
const WAITING = new Set(["awaiting_approval"]);

function statusLabel(copy: UiCopy, status: string): string {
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
    default:
      return copy.tasksStatusCancelled;
  }
}

function TaskDownloads({
  files,
  label,
}: {
  files: NonNullable<TaskRow["downloads"]>;
  label: string;
}) {
  return (
    <ul className="mt-3 flex flex-wrap gap-2">
      {files.map((file) => (
        <li className="min-w-0" key={file.href}>
          <a
            aria-label={`${label} ${file.filename}`}
            className="flex min-h-11 items-center wrap-anywhere rounded-lg border border-[color:var(--hairline)] px-3 text-sm hover:bg-muted"
            download={file.filename}
            href={`${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}${file.href}`}
          >
            {file.filename}
          </a>
        </li>
      ))}
    </ul>
  );
}

function TaskCard({
  task,
  childTasks,
  copy,
  onAction,
  busy,
}: {
  task: TaskRow;
  childTasks: TaskRow[];
  copy: UiCopy;
  onAction: (id: string, action: "cancel" | "approve" | "deny") => void;
  busy: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { locale } = useUiLocale();
  const active = RUNNING.has(task.status) || WAITING.has(task.status);
  return (
    <li className="rounded-xl border border-[color:var(--hairline)] bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <button
          aria-expanded={open}
          className="min-w-0 text-left"
          onClick={() => setOpen((v) => !v)}
          type="button"
        >
          <p className="wrap-anywhere font-medium text-[15px]">{task.title}</p>
          <p className="mt-0.5 text-muted-foreground text-xs">
            {statusLabel(copy, task.status)} ·{" "}
            {new Date(task.createdAt).toLocaleString()}
          </p>
          <p
            className="mt-0.5 text-muted-foreground text-xs"
            data-testid={`task-model-${task.id}`}
          >
            {getCatalogEntry(task.modelId ?? AUTO_MODEL_ID)?.label[locale] ??
              task.modelId}
            {task.effort ? ` · ${copyText(copy, `effort_${task.effort}`)}` : ""}
          </p>
        </button>
        <span
          className={cn(
            "shrink-0 rounded-full border px-2 py-0.5 text-xs",
            task.status === "failed" && "border-red-500/40 text-red-600",
            task.status === "succeeded" &&
              "border-emerald-500/40 text-emerald-600",
            WAITING.has(task.status) && "border-amber-500/40 text-amber-600"
          )}
        >
          {statusLabel(copy, task.status)}
        </span>
      </div>

      {task.awaitingApproval ? (
        <pre className="mt-3 max-h-40 overflow-auto whitespace-pre-wrap rounded-lg bg-muted p-2 text-xs">
          {task.awaitingApproval.toolName}: {task.awaitingApproval.inputPreview}
        </pre>
      ) : null}
      {task.output ? (
        <p className="mt-3 line-clamp-6 whitespace-pre-wrap text-sm">
          {task.output}
        </p>
      ) : null}
      {task.downloads?.length ? (
        <TaskDownloads files={task.downloads} label={copy.cloudDownload} />
      ) : null}
      {task.error ? (
        <p className="mt-3 text-red-600 text-sm">{task.error}</p>
      ) : null}

      {open ? (
        <div className="mt-3 space-y-1">
          <p className="font-medium text-muted-foreground text-xs">
            {copy.tasksSteps}
          </p>
          <ol className="space-y-0.5 text-muted-foreground text-xs">
            {task.steps.map((s) => (
              <li key={`${s.step}-${s.timestamp}`}>
                {new Date(s.timestamp).toLocaleTimeString()} — {s.message}
              </li>
            ))}
          </ol>
          {childTasks.length > 0 ? (
            <>
              <p className="pt-2 font-medium text-muted-foreground text-xs">
                {copy.tasksSubtasks}
              </p>
              <ul className="space-y-0.5 text-xs">
                {childTasks.map((c) => (
                  <li key={c.id}>
                    {c.title} — {statusLabel(copy, c.status)}
                    {c.downloads?.length ? (
                      <TaskDownloads
                        files={c.downloads}
                        label={copy.cloudDownload}
                      />
                    ) : null}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </div>
      ) : null}

      {active ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {WAITING.has(task.status) ? (
            <>
              <button
                className="min-h-11 rounded-lg bg-foreground px-4 text-background text-sm disabled:opacity-50"
                disabled={busy}
                onClick={() => onAction(task.id, "approve")}
                type="button"
              >
                {copy.tasksApprove}
              </button>
              <button
                className="min-h-11 rounded-lg border border-[color:var(--hairline)] px-4 text-sm disabled:opacity-50"
                disabled={busy}
                onClick={() => onAction(task.id, "deny")}
                type="button"
              >
                {copy.tasksDeny}
              </button>
            </>
          ) : null}
          <button
            className="min-h-11 rounded-lg border border-[color:var(--hairline)] px-4 text-sm disabled:opacity-50"
            disabled={busy}
            onClick={() => onAction(task.id, "cancel")}
            type="button"
          >
            {copy.tasksCancel}
          </button>
        </div>
      ) : null}
    </li>
  );
}

function Section({
  title,
  tasks,
  all,
  copy,
  onAction,
  busyId,
}: {
  title: string;
  tasks: TaskRow[];
  all: TaskRow[];
  copy: UiCopy;
  onAction: (id: string, action: "cancel" | "approve" | "deny") => void;
  busyId: string | null;
}) {
  return (
    <section className="space-y-2">
      <h2 className="font-semibold text-sm">
        {title} <span className="text-muted-foreground">({tasks.length})</span>
      </h2>
      {tasks.length === 0 ? (
        <p className="text-muted-foreground text-sm">{copy.tasksEmpty}</p>
      ) : (
        <ul className="space-y-2">
          {tasks.map((t) => (
            <TaskCard
              busy={busyId === t.id}
              childTasks={all.filter((c) => c.parentTaskId === t.id)}
              copy={copy}
              key={t.id}
              onAction={onAction}
              task={t}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

export default function TasksPage() {
  const { copy } = useUiLocale();
  const [busyId, setBusyId] = useState<string | null>(null);
  const { data, error, mutate } = useSWR<TasksResponse>("/api/tasks", fetcher, {
    refreshInterval: 5000,
  });
  const all = data?.tasks ?? [];
  const topLevel = all.filter(
    (t) => !t.parentTaskId || !all.some((p) => p.id === t.parentTaskId)
  );

  const onAction = async (
    id: string,
    action: "cancel" | "approve" | "deny"
  ) => {
    setBusyId(id);
    try {
      const res = await fetch(`/api/tasks/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      if (!res.ok) {
        throw new Error(String(res.status));
      }
      await mutate();
    } catch {
      toast({ type: "error", description: copy.tasksLoadFailed });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <main className="h-dvh w-full overflow-x-hidden overflow-y-auto bg-background">
      <div className="mx-auto w-full min-w-0 max-w-2xl space-y-6 px-4 pb-[max(2.5rem,env(safe-area-inset-bottom))] md:px-6 md:pb-10">
        <SubpageHeader />
        <h1 className="font-semibold text-2xl tracking-tight">
          {copy.tasksPageTitle}
        </h1>
        {error ? (
          <p className="text-red-600 text-sm">{copy.tasksLoadFailed}</p>
        ) : null}
        {/* Phase 4: one inbox for every pending approval (all surfaces). */}
        <ApprovalsInbox />
        <Section
          all={all}
          busyId={busyId}
          copy={copy}
          onAction={onAction}
          tasks={topLevel.filter((t) => RUNNING.has(t.status))}
          title={copy.tasksRunning}
        />
        <Section
          all={all}
          busyId={busyId}
          copy={copy}
          onAction={onAction}
          tasks={topLevel.filter((t) => WAITING.has(t.status))}
          title={copy.tasksWaitingOnYou}
        />
        <Section
          all={all}
          busyId={busyId}
          copy={copy}
          onAction={onAction}
          tasks={topLevel.filter(
            (t) => !RUNNING.has(t.status) && !WAITING.has(t.status)
          )}
          title={copy.tasksDone}
        />
      </div>
    </main>
  );
}
