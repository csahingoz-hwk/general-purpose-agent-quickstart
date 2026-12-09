import assert from "node:assert/strict";
import { createHmac, generateKeyPairSync, sign } from "node:crypto";
import { test } from "node:test";
import { type ModelMessage, type ToolSet, tool } from "ai";
import { z } from "zod";
import {
  createDelegateTaskTool,
  executeApprovedTask,
  registerDelegatedTaskDispatcher,
} from "../../lib/ai/tools/delegate-task";
import { claimDueRoutinesInMemory } from "../../lib/cron/claim";
import { runTick } from "../../lib/cron/tick";
import { createInMemoryEventRoutineStore } from "../../lib/routines/event-routines";
import { createInMemoryExecutionJournalStore } from "../../lib/safety/approval-preferences";
import { readCheckpoint } from "../../lib/tasks/checkpoint";
import {
  cloudTaskName,
  createCloudTask,
  dispatchTaskRun,
  resolveDispatchMode,
} from "../../lib/tasks/dispatch";
import {
  decideTaskApproval,
  type ExecutorDeps,
  type RunModelStep,
  runTaskSlice,
  sliceDeadlineAt,
} from "../../lib/tasks/executor";
import {
  authorizeInternalCall,
  verifyGoogleIdToken,
} from "../../lib/tasks/internal-auth";
import {
  type BackgroundTaskRecord,
  createInMemoryTaskStore,
  type DurableTaskStore,
} from "../../lib/tasks/runner";
import { resolveTaskRuntime } from "../../lib/tasks/runtime";
import { buildTaskToolSet } from "../../lib/tasks/task-tools";
import { getCopy } from "../../lib/ui-copy";
import { processSignedWebhookEvent } from "../../lib/webhooks/event-triggers";

const OWNER = "11111111-1111-4111-8111-111111111111";
const FAR = () => Date.now() + 60 * 60 * 1000;

type Script = Array<
  | { text: string }
  | { calls: Array<{ id: string; name: string; input: unknown }> }
  | { throws: Error }
  | { waitForAbort: true }
>;

/** Fake model: plays a script, one entry per model step. */
function scriptedModel(script: Script) {
  const seen: ModelMessage[][] = [];
  let i = 0;
  const step: RunModelStep = async ({ messages, abortSignal }) => {
    seen.push(structuredClone(messages));
    const next = script[i++];
    if (!next) {
      throw new Error("script exhausted");
    }
    if ("throws" in next) {
      throw next.throws;
    }
    if ("waitForAbort" in next) {
      await new Promise((_, reject) => {
        abortSignal.addEventListener("abort", () => reject(abortSignal.reason));
      });
    }
    if ("calls" in next) {
      return {
        text: "",
        toolCallCount: next.calls.length,
        responseMessages: [
          {
            role: "assistant",
            content: next.calls.map((c) => ({
              type: "tool-call" as const,
              toolCallId: c.id,
              toolName: c.name,
              input: c.input,
            })),
          },
        ],
      };
    }
    const text = (next as { text: string }).text;
    return {
      text,
      toolCallCount: 0,
      responseMessages: [
        { role: "assistant", content: [{ type: "text", text }] },
      ],
    };
  };
  return { step, seen, calls: () => i };
}

function noteTools(counter: { n: number; notes: string[] }): ToolSet {
  return {
    saveNote: tool({
      description: "save a note",
      inputSchema: z.object({ text: z.string() }),
      execute: async ({ text }) => {
        await Promise.resolve();
        counter.n += 1;
        counter.notes.push(text);
        return { saved: true };
      },
    }),
    sendEmail: tool({
      description: "send an email",
      inputSchema: z.object({ to: z.string() }),
      needsApproval: true,
      execute: async () => {
        await Promise.resolve();
        counter.n += 1;
        return { sent: true };
      },
    }),
  };
}

function deps(
  store: DurableTaskStore,
  model: RunModelStep,
  extra: Partial<ExecutorDeps> = {}
): ExecutorDeps {
  return {
    store,
    journal: createInMemoryExecutionJournalStore(),
    buildTools: () => ({}),
    runModelStep: model,
    bootId: "boot-a",
    ...extra,
  };
}

async function newTask(
  store: DurableTaskStore,
  prompt = "Research something and report back.",
  extra: Partial<Parameters<DurableTaskStore["enqueueTask"]>[0]> = {}
): Promise<BackgroundTaskRecord> {
  return await store.enqueueTask({
    userId: OWNER,
    kind: "research",
    title: "Test task",
    prompt,
    riskLevel: "low",
    ...extra,
  });
}

test("lease: only one slice can hold a task; an expired lease can be taken over", async () => {
  const store = createInMemoryTaskStore();
  const task = await newTask(store);
  const now = new Date();
  const [a, b] = await Promise.all([
    store.acquireLease({ id: task.id, owner: "A", leaseMs: 60_000, now }),
    store.acquireLease({ id: task.id, owner: "B", leaseMs: 60_000, now }),
  ]);
  assert.equal([a, b].filter(Boolean).length, 1);
  assert.equal(a?.status, "running");
  assert.equal(a?.attempts, 1);

  // A second executor slice on the same task backs off.
  const model = scriptedModel([{ text: "should not run" }]);
  const blocked = await runTaskSlice(deps(store, model.step), {
    taskId: task.id,
    deadlineAt: FAR(),
  });
  assert.equal(blocked.outcome, "lease_held");
  assert.equal(model.calls(), 0);

  // Lease expired (crash / redeploy) -> runnable again, takeover works.
  const later = new Date(now.getTime() + 61_000);
  const runnable = await store.listRunnable({ now: later });
  assert.deepEqual(
    runnable.map((t) => t.id),
    [task.id]
  );
  const c = await store.acquireLease({
    id: task.id,
    owner: "C",
    leaseMs: 60_000,
    now: later,
  });
  assert.equal(c?.leaseOwner, "C");
  assert.equal(c?.attempts, 2);
  // The old holder can no longer write.
  assert.equal(
    await store.saveProgress({
      id: task.id,
      owner: "A",
      checkpoint: {},
      leaseMs: 1000,
    }),
    null
  );
});

test("executor: model step -> tool -> final answer; succeeded only with a real model reply", async () => {
  const store = createInMemoryTaskStore();
  const counter = { n: 0, notes: [] as string[] };
  const task = await newTask(store);
  const model = scriptedModel([
    { calls: [{ id: "c1", name: "saveNote", input: { text: "one" } }] },
    { text: "Done: saved one note." },
  ]);
  const finished: BackgroundTaskRecord[] = [];
  const result = await runTaskSlice(
    deps(store, model.step, {
      buildTools: () => noteTools(counter),
      onFinished: async (t) => {
        await Promise.resolve();
        finished.push(t);
      },
    }),
    { taskId: task.id, deadlineAt: FAR() }
  );
  assert.equal(result.outcome, "succeeded");
  assert.equal(result.modelCalls, 2);
  assert.equal(result.toolSteps, 1);
  assert.equal(counter.n, 1);
  assert.equal(result.task?.output, "Done: saved one note.");
  assert.equal(result.task?.leaseOwner, null);
  assert.equal(finished.length, 1);
  const cp = readCheckpoint(result.task?.checkpoint, task.prompt);
  assert.equal(cp.modelCalls, 2);
  assert.equal(cp.toolSteps, 1);
  // The model saw the tool result before answering.
  const lastSeen = model.seen.at(-1) ?? [];
  assert.equal(lastSeen.at(-1)?.role, "tool");
});

test("executor marks a Studio task complete only after the last check passed", async () => {
  for (const repair of [false, true]) {
    const store = createInMemoryTaskStore();
    const task = await newTask(store, "Build a standalone dashboard.");
    const input = {
      kind: "html",
      source: "<!doctype html><title>Test</title>",
    };
    const steps: Script = [
      { calls: [{ id: "first", name: "runStudioJob", input }] },
      ...(repair
        ? [{ calls: [{ id: "repair", name: "runStudioJob", input }] }]
        : []),
      { text: "The dashboard is ready." },
    ];
    const model = scriptedModel(steps);
    const checkResults = repair
      ? ["failed_checks", "verified"]
      : ["failed_checks"];
    const result = await runTaskSlice(
      deps(store, model.step, {
        buildTools: () => ({
          runStudioJob: tool({
            description: "Test Studio result handling",
            inputSchema: z.object({ kind: z.string(), source: z.string() }),
            execute: () => Promise.resolve({ status: checkResults.shift() }),
          }),
        }),
      }),
      { taskId: task.id, deadlineAt: FAR() }
    );
    assert.equal(result.outcome, repair ? "succeeded" : "failed");
    assert.equal(
      result.task?.error ?? null,
      repair ? null : getCopy("en").taskStudioUnverified
    );
  }
});

test("no fake success: an empty reply fails, runtimes that don't exist fail fast (EN/TR), delegateTask never returns succeeded", async () => {
  const store = createInMemoryTaskStore();
  const empty = await newTask(store);
  const r1 = await runTaskSlice(
    deps(store, scriptedModel([{ text: "   " }]).step),
    { taskId: empty.id, deadlineAt: FAR() }
  );
  assert.equal(r1.outcome, "failed");
  assert.equal(r1.task?.output, null);

  // A2.8: browser task -> fails quickly with the honest reason, no model call.
  const prompt = "Open my bank's site in a browser and download my statement";
  assert.equal(
    resolveTaskRuntime({ kind: "executor", prompt }),
    "cloud-browser"
  );
  const browser = await newTask(store, prompt, { runtime: "cloud-browser" });
  const m = scriptedModel([{ text: "nope" }]);
  const r2 = await runTaskSlice(deps(store, m.step), {
    taskId: browser.id,
    deadlineAt: FAR(),
  });
  assert.equal(r2.outcome, "failed");
  assert.equal(m.calls(), 0);
  assert.equal(r2.task?.error, getCopy("en").taskNeedsCloudBrowser);
  assert.match(r2.task?.error ?? "", /cloud browser, which isn't set up yet/);

  const macTask = await newTask(store, "Mac mini'de testleri çalıştır", {
    runtime: "mac",
  });
  const r3 = await runTaskSlice(deps(store, m.step), {
    taskId: macTask.id,
    deadlineAt: FAR(),
  });
  assert.equal(r3.outcome, "failed");
  assert.equal(r3.task?.error, getCopy("tr").taskNeedsMacBridge);

  // delegateTask: safe task is queued + dispatched; browser task fails fast.
  const dispatchedIds: string[] = [];
  registerDelegatedTaskDispatcher(async ({ task }) => {
    await Promise.resolve();
    dispatchedIds.push(task.id);
    return { task, mode: "inline" };
  });
  try {
    const delegate = createDelegateTaskTool({ userId: OWNER, store }) as any;
    const ok = await delegate.execute(
      {
        title: "ISA brief",
        prompt: "Research UK ISA allowance changes for 2027.",
      },
      { toolCallId: "d1", messages: [] }
    );
    assert.equal(ok.status, "queued");
    assert.deepEqual(dispatchedIds, [ok.task.id]);
    assert.equal(ok.message, getCopy("en").taskQueuedBackground);

    const tr = await delegate.execute(
      {
        title: "Banka",
        prompt: "Bankamın sitesi tarayıcıda açılsın ve ekstreyi indir",
      },
      { toolCallId: "d2", messages: [] }
    );
    assert.equal(tr.status, "failed");
    assert.equal(tr.message, getCopy("tr").taskNeedsCloudBrowser);
    assert.equal(dispatchedIds.length, 1);
  } finally {
    registerDelegatedTaskDispatcher(null);
  }

  // Across everything above: zero succeeded rows without model work.
  const all = await store.listTasks({ userId: OWNER, limit: 50 });
  for (const t of all) {
    if (t.status === "succeeded") {
      assert.ok(readCheckpoint(t.checkpoint, t.prompt).modelCalls > 0);
    }
    assert.doesNotMatch(
      `${t.output ?? ""}`,
      /Approved and completed|Plan recorded|Dry-run preview|Executed ".*" \(/
    );
  }
});

test("deadline: a slice near its deadline saves, releases and re-enqueues; the next slice continues without repeating", async () => {
  const store = createInMemoryTaskStore();
  const counter = { n: 0, notes: [] as string[] };
  const task = await newTask(store);
  let clock = 1_000_000;
  const continuations: string[] = [];
  const model = scriptedModel([
    {
      calls: [
        { id: "n1", name: "saveNote", input: { text: "a" } },
        { id: "n2", name: "saveNote", input: { text: "b" } },
      ],
    },
    { calls: [{ id: "n3", name: "saveNote", input: { text: "c" } }] },
    { text: "Three notes saved." },
  ]);
  const d = deps(store, model.step, {
    buildTools: () => ({
      saveNote: tool({
        inputSchema: z.object({ text: z.string() }),
        execute: async ({ text }) => {
          await Promise.resolve();
          counter.n += 1;
          counter.notes.push(text);
          clock += 50_000; // each tool takes 50 s
          return { ok: true };
        },
      }),
    }),
    now: () => clock,
    enqueueContinuation: async (id) => {
      await Promise.resolve();
      continuations.push(id);
    },
  });
  // Deadline leaves room for the model step and one tool, not two.
  const first = await runTaskSlice(d, {
    taskId: task.id,
    deadlineAt: clock + 80_000,
    stepReserveMs: 40_000,
  });
  assert.equal(first.outcome, "continued");
  assert.deepEqual(continuations, [task.id]);
  assert.equal(first.task?.status, "running");
  assert.equal(first.task?.leaseOwner, null);
  assert.equal(counter.n, 1);
  assert.ok(
    (await store.listRunnable({ now: new Date(clock) })).some(
      (t) => t.id === task.id
    )
  );

  const second = await runTaskSlice(d, {
    taskId: task.id,
    deadlineAt: clock + 10_000_000,
    stepReserveMs: 40_000,
  });
  assert.equal(second.outcome, "succeeded");
  assert.deepEqual(counter.notes, ["a", "b", "c"]);
  assert.equal(readCheckpoint(second.task?.checkpoint, "").slices, 2);
});

test("journal: a tool call that was in flight when the process died is not run again after resume", async () => {
  const store = createInMemoryTaskStore();
  const journal = createInMemoryExecutionJournalStore();
  const counter = { n: 0, notes: [] as string[] };
  const task = await newTask(store);

  // State left behind by a slice on boot A that died mid-tool: the model's
  // tool call is checkpointed, the journal says "in flight", no result saved,
  // and the lease ran out.
  const t0 = new Date(Date.now() - 10_000);
  await store.acquireLease({
    id: task.id,
    owner: "dead",
    leaseMs: 1000,
    now: t0,
  });
  const cp = readCheckpoint(null, task.prompt);
  cp.modelCalls = 1;
  cp.messages.push({
    role: "assistant",
    content: [
      {
        type: "tool-call",
        toolCallId: "x1",
        toolName: "saveNote",
        input: { text: "once" },
      },
    ],
  });
  await store.saveProgress({
    id: task.id,
    owner: "dead",
    checkpoint: cp,
    leaseMs: 1000,
    now: t0,
  });
  const begun = await journal.beginExecution({
    userId: OWNER,
    chatId: task.id,
    toolCallId: "x1",
    toolName: "saveNote",
    digest: "d",
    bootId: "boot-A",
  });
  assert.equal(begun.allowed, true);

  // Boot B resumes after the lease expired: the journal refuses the call.
  const d2 = deps(store, scriptedModel([{ text: "Recovered." }]).step, {
    journal,
    buildTools: () => noteTools(counter),
    bootId: "boot-B",
  });
  const r = await runTaskSlice(d2, {
    taskId: task.id,
    deadlineAt: FAR(),
  });
  assert.equal(r.outcome, "succeeded");
  assert.equal(counter.n, 0, "the interrupted side effect is never repeated");
  const steps = r.task?.steps.map((s) => s.message).join("\n") ?? "";
  assert.match(steps, /not run again so nothing repeats/);
  assert.equal(
    (await journal.getEntry({ chatId: task.id, toolCallId: "x1" }))?.status,
    "interrupted"
  );

  // And a completed call is never repeated either (resume after save loss).
  const t2 = await newTask(store);
  const model = scriptedModel([
    { calls: [{ id: "y1", name: "saveNote", input: { text: "x" } }] },
    { text: "done" },
  ]);
  const d3 = deps(store, model.step, {
    journal,
    buildTools: () => noteTools(counter),
  });
  await runTaskSlice(d3, { taskId: t2.id, deadlineAt: FAR() });
  assert.equal(counter.n, 1);
  const again = await journal.beginExecution({
    userId: OWNER,
    chatId: t2.id,
    toolCallId: "y1",
    toolName: "saveNote",
    digest: "d",
    bootId: "boot-a",
  });
  assert.equal(again.allowed, false);
});

test("approval: a send pauses at awaiting_approval; approve runs it once, deny records execution-denied", async () => {
  for (const decision of ["approved", "denied"] as const) {
    const store = createInMemoryTaskStore();
    const counter = { n: 0, notes: [] as string[] };
    const task = await newTask(store, "Draft the brief and email it to me");
    const model = scriptedModel([
      { calls: [{ id: "e1", name: "sendEmail", input: { to: "me" } }] },
      { text: decision === "approved" ? "Sent." : "Not sent." },
    ]);
    const d = deps(store, model.step, { buildTools: () => noteTools(counter) });
    const paused = await runTaskSlice(d, {
      taskId: task.id,
      deadlineAt: FAR(),
    });
    assert.equal(paused.outcome, "awaiting_approval");
    assert.equal(counter.n, 0);
    const cp = readCheckpoint(paused.task?.checkpoint, task.prompt);
    assert.equal(cp.awaitingApproval?.toolName, "sendEmail");

    const resumed = await decideTaskApproval({
      store,
      userId: OWNER,
      taskId: task.id,
      decision,
    });
    assert.equal(resumed?.status, "queued");
    const done = await runTaskSlice(d, { taskId: task.id, deadlineAt: FAR() });
    assert.equal(done.outcome, "succeeded");
    assert.equal(counter.n, decision === "approved" ? 1 : 0);
    const toolMsg = readCheckpoint(done.task?.checkpoint, "").messages.find(
      (m) => m.role === "tool"
    );
    const part = (toolMsg?.content as Array<{ output: { type: string } }>)[0];
    assert.equal(
      part.output.type,
      decision === "approved" ? "json" : "execution-denied"
    );
  }
});

test("approval before start: denying a paused delegated task cancels it; approving queues it", async () => {
  const store = createInMemoryTaskStore();
  registerDelegatedTaskDispatcher(async ({ task }) => ({ task, mode: "none" }));
  try {
    const delegate = createDelegateTaskTool({
      userId: OWNER,
      store,
      hasUntrustedContext: true,
    }) as any;
    const a = await delegate.execute(
      { title: "Summarise", prompt: "Summarise the fenced page." },
      { toolCallId: "p1", messages: [] }
    );
    const b = await delegate.execute(
      { title: "Summarise 2", prompt: "Summarise the other page." },
      { toolCallId: "p2", messages: [] }
    );
    assert.equal(a.status, "awaiting_approval");
    const denied = await executeApprovedTask({
      userId: OWNER,
      taskId: a.task.id,
      store,
      decision: "denied",
    });
    assert.equal(denied?.status, "cancelled");
    const approved = await executeApprovedTask({
      userId: OWNER,
      taskId: b.task.id,
      store,
    });
    assert.equal(approved?.status, "queued");
  } finally {
    registerDelegatedTaskDispatcher(null);
  }
});

test("cancel: cancelling during a model step stops the slice; no further model calls", async () => {
  const store = createInMemoryTaskStore();
  const task = await newTask(store);
  const model = scriptedModel([{ waitForAbort: true }, { text: "late" }]);
  const run = runTaskSlice(deps(store, model.step), {
    taskId: task.id,
    deadlineAt: FAR(),
    cancelPollMs: 20,
  });
  await new Promise((r) => setTimeout(r, 30));
  const cancelled = await store.cancelTask({ userId: OWNER, id: task.id });
  assert.equal(cancelled?.status, "cancelled");
  const started = Date.now();
  const result = await run;
  assert.ok(Date.now() - started < 15_000);
  assert.equal(result.outcome, "cancelled");
  assert.equal(model.calls(), 1);
  assert.equal(result.task?.status, "cancelled");
  // A later slice does nothing and reports the cancel (not "try later").
  const again = await runTaskSlice(deps(store, model.step), {
    taskId: task.id,
    deadlineAt: FAR(),
  });
  assert.equal(again.outcome, "cancelled");
  assert.equal(model.calls(), 1);
});

test("transient provider errors back off and retry from the checkpoint; hard errors fail honestly", async () => {
  const store = createInMemoryTaskStore();
  const task = await newTask(store);
  const rate = Object.assign(new Error("vertex_http_429 RESOURCE_EXHAUSTED"), {
    statusCode: 429,
  });
  let clock = 5_000_000;
  const delays: number[] = [];
  const model = scriptedModel([{ throws: rate }, { text: "ok now" }]);
  const d = deps(store, model.step, {
    now: () => clock,
    enqueueContinuation: async (_id, o) => {
      await Promise.resolve();
      delays.push(o.delaySeconds);
    },
  });
  const r1 = await runTaskSlice(d, {
    taskId: task.id,
    deadlineAt: clock + 1e7,
  });
  assert.equal(r1.outcome, "retry_later");
  assert.deepEqual(delays, [30]);
  assert.equal(r1.task?.leaseOwner, "backoff");
  assert.equal(
    (await store.listRunnable({ now: new Date(clock) })).length,
    0,
    "not runnable during back-off"
  );
  clock += 31_000;
  const r2 = await runTaskSlice(d, {
    taskId: task.id,
    deadlineAt: clock + 1e7,
  });
  assert.equal(r2.outcome, "succeeded");

  const hard = await newTask(store);
  const r3 = await runTaskSlice(
    deps(store, scriptedModel([{ throws: new Error("boom 400") }]).step),
    { taskId: hard.id, deadlineAt: FAR() }
  );
  assert.equal(r3.outcome, "failed");
  assert.equal(r3.task?.output, null);
});

test("claim + tick: due routines are claimed once per run; tick dispatches each runnable task once and never runs the model", async () => {
  const store = createInMemoryTaskStore();
  const routines = [
    {
      id: "22222222-2222-4222-8222-222222222222",
      userId: OWNER,
      cronExpression: "*/5 * * * *",
      timezone: "Europe/London",
      prompt: "Tell me the time in Istanbul and London.",
      enabled: true,
      nextRunAt: new Date("2026-12-01T09:00:00Z"),
      lastOutput: null,
      lastError: null,
    },
    {
      id: "33333333-3333-4333-8333-333333333333",
      userId: OWNER,
      cronExpression: "0 9 * * *",
      timezone: "UTC",
      prompt: "Paused routine",
      enabled: false,
      nextRunAt: new Date("2026-12-01T09:00:00Z"),
      lastOutput: null,
      lastError: null,
    },
  ];
  const now = new Date("2026-12-01T09:00:30Z");
  const dispatched: string[] = [];
  const tickDeps = {
    claimRoutines: (at: Date) =>
      claimDueRoutinesInMemory({ routines, store, now: at, maxBatch: 10 }),
    listTriggerOwners: async () => [],
    pollEvents: async () => ({ enqueuedTasks: [] }),
    sleepIdleSessions: async () => 0,
    listRunnable: (at: Date) => store.listRunnable({ now: at }),
    dispatch: async (t: BackgroundTaskRecord) => {
      await Promise.resolve();
      dispatched.push(`${t.id}:${t.attempts}`);
      return { mode: "cloud-tasks" as const, status: "created" as const };
    },
    now: () => now,
  };
  const s1 = await runTick(tickDeps);
  const s2 = await runTick(tickDeps);
  assert.equal(s1.claimedRoutines, 1);
  assert.equal(s2.claimedRoutines, 0, "same run is not claimed twice");
  const tasks = await store.listTasks({ userId: OWNER });
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0]?.status, "queued");
  assert.equal(tasks[0]?.origin, "routine");
  // Both ticks ask for the same (task, attempt) -> the Cloud Tasks name is
  // identical, so the queue collapses them into one run.
  assert.equal(new Set(dispatched).size, 1);
  assert.ok(routines[0].nextRunAt.getTime() > now.getTime());

  // A slice holding the lease makes the task invisible to the tick.
  await store.acquireLease({
    id: tasks[0].id,
    owner: "S",
    leaseMs: 60_000,
    now,
  });
  const s3 = await runTick(tickDeps);
  assert.equal(s3.dispatched, 0);
});

test("dispatch: Cloud Tasks name is deterministic per (task, attempt); 409 means already queued; no Cloud Tasks -> inline/none", async () => {
  const queue = "projects/p/locations/europe-west1/queues/tasks";
  const env = {
    CLOUD_TASKS_QUEUE: queue,
    TASKS_RUN_URL: "https://svc.example.run.app/api/tasks/run",
    INTERNAL_OIDC_INVOKER_EMAIL: "tasks-invoker@p.iam.gserviceaccount.com",
  };
  assert.equal(resolveDispatchMode(env), "cloud-tasks");
  assert.equal(resolveDispatchMode({}), "inline");
  assert.equal(resolveDispatchMode({ TASK_DISPATCH_MODE: "none" }), "none");
  const req = { taskId: "aaaaaaaa-0000-4000-8000-000000000000", attempt: 2 };
  assert.equal(
    cloudTaskName(queue, req),
    `${queue}/tasks/t-aaaaaaaa-0000-4000-8000-000000000000-a2-d`
  );
  assert.notEqual(
    cloudTaskName(queue, { ...req, nonce: "tick-1" }),
    cloudTaskName(queue, { ...req, nonce: "tick-2" })
  );
  const bodies: any[] = [];
  let status = 200;
  const fetcher = (async (_url: string, init: RequestInit) => {
    await Promise.resolve();
    bodies.push(JSON.parse(String(init.body)));
    return new Response("{}", { status });
  }) as typeof fetch;
  const created = await createCloudTask(req, {
    env,
    fetcher,
    getAccessToken: async () => "token",
  });
  assert.equal(created, "created");
  const t = bodies[0].task;
  assert.equal(
    t.httpRequest.oidcToken.serviceAccountEmail,
    env.INTERNAL_OIDC_INVOKER_EMAIL
  );
  assert.equal(t.httpRequest.oidcToken.audience, "https://svc.example.run.app");
  assert.deepEqual(
    JSON.parse(Buffer.from(t.httpRequest.body, "base64").toString()),
    { taskId: req.taskId }
  );
  status = 409;
  assert.equal(
    await createCloudTask(req, {
      env,
      fetcher,
      getAccessToken: async () => "t",
    }),
    "already_queued"
  );
  let inlineRan = "";
  const inline = await dispatchTaskRun(req, {
    env: {},
    runInline: (id) => {
      inlineRan = id;
    },
  });
  assert.equal(inline.mode, "inline");
  assert.equal(inlineRan, req.taskId);
  const none = await dispatchTaskRun(req, { env: {} });
  assert.equal(none.mode, "none");
});

test("slice deadline is derived from the host timeout (Cloud Run 3600 s, Cloud Tasks 1800 s, Vercel 300 s) minus a margin", () => {
  const t0 = 0;
  assert.equal(sliceDeadlineAt({ startedAt: t0, env: {} }), 3_510_000);
  assert.equal(
    sliceDeadlineAt({ startedAt: t0, env: {}, viaCloudTasks: true }),
    1_710_000
  );
  assert.equal(
    sliceDeadlineAt({ startedAt: t0, env: { VERCEL: "1" } }),
    285_000
  );
  assert.equal(
    sliceDeadlineAt({
      startedAt: t0,
      env: { TASK_HOST_TIMEOUT_SECONDS: "900" },
    }),
    855_000
  );
});

function signJwt(
  privateKey: Parameters<typeof sign>[2],
  kid: string,
  claims: Record<string, unknown>
) {
  const h = Buffer.from(
    JSON.stringify({ alg: "RS256", kid, typ: "JWT" })
  ).toString("base64url");
  const p = Buffer.from(JSON.stringify(claims)).toString("base64url");
  const s = sign("RSA-SHA256", Buffer.from(`${h}.${p}`), privateKey).toString(
    "base64url"
  );
  return `${h}.${p}.${s}`;
}

test("internal auth: CRON_SECRET or a Google OIDC token for the right audience and invoker; everything else is refused", async () => {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  const jwk = {
    ...publicKey.export({ format: "jwk" }),
    kid: "k1",
    alg: "RS256",
  };
  const now = 1_800_000_000;
  const env = {
    CRON_SECRET: "cron-secret-with-enough-length-123",
    INTERNAL_OIDC_AUDIENCES: "https://svc.example.run.app",
    INTERNAL_OIDC_INVOKER_EMAIL: "scheduler@p.iam.gserviceaccount.com",
  };
  const good = {
    iss: "https://accounts.google.com",
    aud: "https://svc.example.run.app",
    email: env.INTERNAL_OIDC_INVOKER_EMAIL,
    email_verified: true,
    iat: now - 10,
    exp: now + 3000,
  };
  const req = (token: string) =>
    new Request("https://svc.example.run.app/api/cron/tick", {
      headers: { authorization: `Bearer ${token}` },
    });
  const opts = { env, jwks: [jwk as any], nowSeconds: now };

  assert.deepEqual(await authorizeInternalCall(req(env.CRON_SECRET), opts), {
    ok: true,
    via: "cron_secret",
  });
  assert.deepEqual(
    await authorizeInternalCall(req(signJwt(privateKey, "k1", good)), opts),
    { ok: true, via: "google_oidc" }
  );
  for (const [label, claims, reason] of [
    ["audience", { ...good, aud: "https://evil.example" }, "bad_audience"],
    ["expired", { ...good, exp: now - 600 }, "expired"],
    ["invoker", { ...good, email: "someone@else.com" }, "bad_invoker"],
    ["issuer", { ...good, iss: "https://evil.example" }, "bad_issuer"],
  ] as const) {
    const r = await authorizeInternalCall(
      req(signJwt(privateKey, "k1", claims)),
      opts
    );
    assert.deepEqual(r, { ok: false, reason }, label);
  }
  // Signed by another key.
  const other = generateKeyPairSync("rsa", { modulusLength: 2048 });
  assert.equal(
    (
      await verifyGoogleIdToken(signJwt(other.privateKey, "k1", good), {
        audiences: [good.aud],
        invokerEmail: good.email,
        jwks: [jwk as any],
        nowSeconds: now,
      })
    ).ok,
    false
  );
  assert.equal(
    (await authorizeInternalCall(new Request("https://x/"), opts)).ok,
    false
  );
  assert.equal((await authorizeInternalCall(req("wrong"), opts)).ok, false);
});

test("webhook: owner's RoutineTrigger rows decide; a replayed event id fires once; a bad signature is refused with no writes", async () => {
  const secret = "webhook-secret-with-enough-length";
  const eventStore = createInMemoryEventRoutineStore();
  await eventStore.createTrigger({
    userId: OWNER,
    source: "test",
    eventFilter: "*",
    title: "Test hook",
    promptTemplate: "Summarise this event.",
  });
  const store = createInMemoryTaskStore();
  const body = JSON.stringify({ hello: "world" });
  const sig = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
  const call = (signatureHeader: string, id: string | null, source = "test") =>
    processSignedWebhookEvent({
      source,
      eventType: "ping",
      rawBody: body,
      signatureHeader,
      secret,
      ownerUserId: OWNER,
      rules: [],
      taskStore: store,
      externalEventId: id,
      claimEventOnce: (o) => eventStore.claimEventOnce(o),
    });
  const rules = await eventStore.listTriggers(OWNER);
  const callWithRules = (
    signatureHeader: string,
    id: string | null,
    source = "test"
  ) =>
    processSignedWebhookEvent({
      source,
      eventType: "ping",
      rawBody: body,
      signatureHeader,
      secret,
      ownerUserId: OWNER,
      rules,
      taskStore: store,
      externalEventId: id,
      claimEventOnce: (o) => eventStore.claimEventOnce(o),
    });

  // No catch-all: without a matching row nothing is enqueued.
  assert.equal((await call(sig, "evt-0")).status, "ignored_no_matching_rule");
  const first = await callWithRules(sig, "evt-1");
  assert.equal(first.status, "enqueued");
  const replay = await callWithRules(sig, "evt-1");
  assert.equal(replay.status, "duplicate_event");
  // Same body without an id -> body digest dedupes too.
  assert.equal((await callWithRules(sig, null)).status, "enqueued");
  assert.equal((await callWithRules(sig, null)).status, "duplicate_event");
  const bad = await callWithRules(`sha256=${"0".repeat(64)}`, "evt-2");
  assert.equal(bad.status, "unauthorized");
  const tasks = await store.listTasks({ userId: OWNER });
  assert.equal(tasks.length, 2);
  assert.ok(
    tasks.every((t) => t.origin === "webhook" && t.status === "queued")
  );
  assert.equal(
    (await callWithRules(sig, "evt-3", "other")).status,
    "ignored_no_matching_rule"
  );
});

test("child tasks: a parent starts three sub-tasks, waits for them, and its final answer is built from all three", async () => {
  const store = createInMemoryTaskStore();
  const parent = await newTask(
    store,
    "Compare three UK broadband providers; research each separately."
  );
  const parentScript = scriptedModel([
    {
      calls: ["BT", "Sky", "Virgin Media"].map((p, i) => ({
        id: `s${i}`,
        name: "delegateSubtask",
        input: {
          title: p,
          prompt: `Research ${p} broadband`,
          kind: "research",
        },
      })),
    },
    { text: "Comparison: BT result; Sky result; Virgin Media result." },
  ]);
  const step: RunModelStep = async (args) => {
    await Promise.resolve();
    if (args.task.parentTaskId) {
      return {
        text: `${args.task.title} result`,
        toolCallCount: 0,
        responseMessages: [
          {
            role: "assistant",
            content: [{ type: "text", text: `${args.task.title} result` }],
          },
        ],
      };
    }
    return await parentScript.step(args);
  };
  let clock = 10_000_000;
  const d = deps(store, step, {
    now: () => clock,
    buildTools: (task) =>
      buildTaskToolSet({
        task,
        locale: "en",
        approvalMode: "draft_without_asking",
        rules: [],
        createSubtask: async ({ parent: p, title, prompt, kind }) =>
          await store.enqueueTask({
            userId: p.userId,
            kind,
            title,
            prompt,
            parentTaskId: p.id,
          }),
      }),
  });

  const first = await runTaskSlice(d, {
    taskId: parent.id,
    deadlineAt: clock + 1e8,
  });
  assert.equal(first.outcome, "retry_later");
  assert.match(
    first.task?.steps.at(-1)?.message ?? "",
    /Waiting for 3 sub-tasks/
  );
  const children = await store.listChildren({
    userId: OWNER,
    parentTaskId: parent.id,
  });
  assert.equal(children.length, 3);
  assert.ok(children.every((c) => c.parentTaskId === parent.id));

  // Children cannot delegate further.
  const childTools = buildTaskToolSet({
    task: children[0],
    locale: "en",
    approvalMode: "draft_without_asking",
    rules: [],
    createSubtask: () => Promise.reject(new Error("no")),
  });
  assert.equal("delegateSubtask" in childTools, false);
  assert.equal("delegateTask" in childTools, false);

  for (const c of children) {
    const r = await runTaskSlice(d, { taskId: c.id, deadlineAt: clock + 1e8 });
    assert.equal(r.outcome, "succeeded");
  }
  clock += 31_000;
  const done = await runTaskSlice(d, {
    taskId: parent.id,
    deadlineAt: clock + 1e8,
  });
  assert.equal(done.outcome, "succeeded");
  const seen = JSON.stringify(parentScript.seen.at(-1));
  for (const name of ["BT result", "Sky result", "Virgin Media result"]) {
    assert.ok(seen.includes(name), `parent saw ${name}`);
  }
});
