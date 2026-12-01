/**
 * Phase 2 local acceptance: the REAL durable executor (lib/tasks/executor.ts)
 * with REAL Vertex Gemini 4 Hydrogen / Neon (never Gemini 3.8 Flash) and the
 * REAL task tool set (lib/tasks/task-tools.ts: shared chat registry + owner
 * policies), from this machine through the dev OIDC → WIF path.
 *
 * Only the database is stubbed: the in-memory task store and execution
 * journal implement the same interfaces as the Postgres ones. No Cloud Run,
 * no Cloud Tasks, no deploy.
 *
 *   pnpm exec tsx scripts/acceptance/phase2-local.ts [--only=a,b,c,d,e,f]
 *
 * a) A2.1-style routine prompt, EN: "Tell me the time in Istanbul and London."
 *    → succeeded, tool step recorded, usage rows keyed by the task id.
 * b) Same in Turkish (D15) → Turkish answer.
 * c) A2.4-style: "save three memory notes", with the slice deadline forced
 *    so the run hands over mid-task; resumed slices finish; exactly three
 *    notes exist; the journal shows no repeated tool call.
 * d) A2.8: "open my bank's site in a browser…" fails fast, no model call.
 * e) A2.9-style cancel: a research task is cancelled after its first step;
 *    status cancelled quickly; no model call starts after the cancel.
 * f) A2.7 audit over every task above: each `succeeded` task has ≥1 usage
 *    row and ≥1 model step; no canned strings.
 *
 * Vertex 429s are handled by the executor itself (retry_later with back-off
 * from the checkpoint); this script waits for the delay the executor asked
 * for and records every 429. Writes scripts/acceptance/out/phase2-report.json
 * (git-ignored). Prints names and numbers only, never tokens or env values.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { config } from "dotenv";

config({ path: ".env.local" });

import { generateText, type ModelMessage } from "ai";
import { HYDROGEN, NEON } from "../../lib/ai/routing/catalog";
import { getVertexWifAccessToken } from "../../lib/ai/vertex-auth";
import { createVertexGeminiAdapter } from "../../lib/ai/vertex-model";
import { createInMemoryMemoryStore } from "../../lib/memory/store";
import { createInMemoryExecutionJournalStore } from "../../lib/safety/approval-preferences";
import { readCheckpoint } from "../../lib/tasks/checkpoint";
import {
  type ExecutorDeps,
  type RunModelStep,
  runTaskSlice,
  type SliceResult,
} from "../../lib/tasks/executor";
import {
  type BackgroundTaskRecord,
  createInMemoryTaskStore,
} from "../../lib/tasks/runner";
import { resolveTaskRuntime, taskLocale } from "../../lib/tasks/runtime";
import { buildTaskToolSet } from "../../lib/tasks/task-tools";

const OUT = path.join("scripts", "acceptance", "out");
mkdirSync(OUT, { recursive: true });
const REPORT = path.join(OUT, "phase2-report.json");
const OWNER = "00000000-0000-4000-8000-0000000000aa";

const only = new Set(
  (process.argv.find((a) => a.startsWith("--only="))?.slice(7) ?? "a,b,c,d,e,f")
    .split(",")
    .map((s) => s.trim())
);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Report = Record<string, unknown>;
function loadReport(): Report {
  try {
    return JSON.parse(readFileSync(REPORT, "utf8")) as Report;
  } catch {
    return {};
  }
}
const report = loadReport();
function save() {
  report.updatedAt = new Date().toISOString();
  writeFileSync(REPORT, `${JSON.stringify(report, null, 2)}\n`);
}

let cachedToken: { value: string; at: number } | null = null;
async function token(): Promise<string> {
  if (!cachedToken || Date.now() - cachedToken.at > 40 * 60_000) {
    cachedToken = { value: await getVertexWifAccessToken(), at: Date.now() };
  }
  return cachedToken.value;
}

/** In-memory stand-in for `ModelUsage` (requestId = task id, as in prod). */
type UsageRow = {
  requestId: string;
  model: string;
  outcome: "ok" | "error";
  inputTokens: number | null;
  outputTokens: number | null;
  at: string;
  errorCode?: string;
};
const usage: UsageRow[] = [];
const rateLimits: Array<{ taskId: string; at: string }> = [];

function realModelStep(): RunModelStep {
  return async ({ task, system, messages, tools, abortSignal }) => {
    const modelId = task.modelId === NEON ? NEON : HYDROGEN;
    try {
      const result = await generateText({
        model: createVertexGeminiAdapter(modelId, { getAccessToken: token }),
        instructions: system,
        messages,
        tools,
        maxRetries: 0,
        abortSignal,
      });
      usage.push({
        requestId: task.id,
        model: modelId,
        outcome: "ok",
        inputTokens: result.usage.inputTokens ?? null,
        outputTokens: result.usage.outputTokens ?? null,
        at: new Date().toISOString(),
      });
      return {
        responseMessages: result.response.messages as ModelMessage[],
        text: result.text,
        toolCallCount: result.toolCalls.length,
      };
    } catch (err) {
      const msg = String((err as Error)?.message ?? err);
      const is429 = /\b429\b|RESOURCE_EXHAUSTED/.test(msg);
      if (is429) {
        rateLimits.push({ taskId: task.id, at: new Date().toISOString() });
      }
      usage.push({
        requestId: task.id,
        model: modelId,
        outcome: "error",
        inputTokens: null,
        outputTokens: null,
        at: new Date().toISOString(),
        errorCode: is429 ? "429" : "error",
      });
      throw err;
    }
  };
}

const store = createInMemoryTaskStore();
const journal = createInMemoryExecutionJournalStore();
const memoryStore = createInMemoryMemoryStore();
let toolExecutions: Array<{ taskId: string; tool: string; at: string }> = [];

function executorDeps(extra: Partial<ExecutorDeps> = {}): ExecutorDeps {
  return {
    store,
    journal,
    bootId: "phase2-local",
    runModelStep: realModelStep(),
    buildTools: (task) => {
      const tools = buildTaskToolSet({
        task,
        locale: taskLocale(task.prompt),
        approvalMode: "ask_every_time",
        rules: [],
        memoryStore,
      }) as Record<string, { execute?: (...a: unknown[]) => unknown }>;
      // Record real executions (to prove nothing repeats across slices).
      for (const [name, t] of Object.entries(tools)) {
        const exec = t.execute;
        if (typeof exec === "function") {
          t.execute = (...args: unknown[]) => {
            toolExecutions.push({
              taskId: task.id,
              tool: name,
              at: new Date().toISOString(),
            });
            return exec.apply(t, args);
          };
        }
      }
      return tools as never;
    },
    log: (event, fields) => {
      if (event !== "task.finished") {
        console.log(`  [executor] ${event}`, JSON.stringify(fields));
      }
    },
    ...extra,
  };
}

/** Drive slices like Cloud Tasks would: honour continuation delays. */
async function driveToEnd(
  taskId: string,
  opts: {
    sliceBudgetMs?: number;
    stepReserveMs?: number;
    maxSlices?: number;
    deps?: ExecutorDeps;
  } = {}
): Promise<{ slices: SliceResult[]; final: BackgroundTaskRecord | null }> {
  const slices: SliceResult[] = [];
  const delays: number[] = [];
  const deps =
    opts.deps ??
    executorDeps({
      enqueueContinuation: async (_id, o) => {
        await Promise.resolve();
        delays.push(o.delaySeconds);
      },
    });
  for (let i = 0; i < (opts.maxSlices ?? 12); i++) {
    const r = await runTaskSlice(deps, {
      taskId,
      deadlineAt: Date.now() + (opts.sliceBudgetMs ?? 20 * 60_000),
      stepReserveMs: opts.stepReserveMs ?? 1000,
    });
    slices.push(r);
    console.log(
      `  slice ${i + 1}: ${r.outcome} (model ${r.modelCalls}, tools ${r.toolSteps})`
    );
    if (r.outcome !== "continued" && r.outcome !== "retry_later") {
      break;
    }
    const wait = delays.at(-1) ?? 0;
    if (r.outcome === "retry_later") {
      console.log(`  Vertex busy; executor asked to retry in ${wait}s`);
      await sleep(wait * 1000 + 500);
    }
  }
  return { slices, final: await store.getTaskById(taskId) };
}

function summarize(task: BackgroundTaskRecord | null) {
  if (!task) {
    return null;
  }
  const cp = readCheckpoint(task.checkpoint, task.prompt);
  return {
    id: task.id,
    status: task.status,
    modelCalls: cp.modelCalls,
    toolSteps: cp.toolSteps,
    slices: cp.slices,
    attempts: task.attempts,
    usageRows: usage.filter(
      (u) => u.requestId === task.id && u.outcome === "ok"
    ).length,
    output: task.output?.slice(0, 600) ?? null,
    error: task.error,
    steps: task.steps.map((s) => s.message),
  };
}

async function enqueue(
  title: string,
  prompt: string,
  modelId: string = HYDROGEN
) {
  return await store.enqueueTask({
    userId: OWNER,
    kind: "routine",
    title,
    prompt,
    riskLevel: "low",
    modelId,
    origin: "routine",
    runtime: resolveTaskRuntime({ kind: "routine", prompt }),
  });
}

async function main() {
  report.startedAt = new Date().toISOString();
  report.models = { hydrogen: HYDROGEN, neon: NEON };

  if (only.has("a")) {
    console.log("a) EN routine: time in Istanbul and London");
    const t = await enqueue(
      "Time check",
      "Tell me the time in Istanbul and London."
    );
    const started = Date.now();
    const { final } = await driveToEnd(t.id);
    report.a = { ...summarize(final), wallMs: Date.now() - started };
    save();
  }

  if (only.has("b")) {
    console.log("b) TR routine");
    const t = await enqueue(
      "Saat",
      "İstanbul ve Londra'da şu an saat kaç? Kısaca söyle."
    );
    const started = Date.now();
    const { final } = await driveToEnd(t.id);
    const out = final?.output ?? "";
    report.b = {
      ...summarize(final),
      wallMs: Date.now() - started,
      looksTurkish: /[çğıöşüİ]|saat|Londra/i.test(out),
    };
    save();
  }

  if (only.has("c")) {
    console.log("c) three memory notes across forced slice hand-overs");
    toolExecutions = [];
    const t = await enqueue(
      "Three notes",
      "Save exactly three separate journal notes to memory, one tool call each, in this order: 'Phase 2 note one', 'Phase 2 note two', 'Phase 2 note three'. Then confirm in one sentence.",
      HYDROGEN
    );
    // Small slice budget: each slice fits about one model step (Vertex
    // steps take ~3-20 s), then hands over like a redeploy/timeout would.
    const started = Date.now();
    const { slices, final } = await driveToEnd(t.id, {
      sliceBudgetMs: 60_000,
      stepReserveMs: 45_000,
      maxSlices: 30,
    });
    const entries = await memoryStore
      .listJournalEntries({ userId: OWNER, limit: 50 })
      .catch(() => []);
    const facts = await memoryStore
      .listProfileFacts({ userId: OWNER })
      .catch(() => []);
    const notes = [
      ...entries.map((j) => `${j.title} ${j.body}`),
      ...facts.map((f) => f.value),
    ].filter((x) => /Phase 2 note/i.test(x));
    const saveCalls = toolExecutions.filter(
      (e) => e.taskId === t.id && /Journal|Fact|Memory/i.test(e.tool)
    );
    report.c = {
      ...summarize(final),
      wallMs: Date.now() - started,
      sliceOutcomes: slices.map((s) => s.outcome),
      notesFound: notes.length,
      notes,
      toolExecutions: saveCalls.map((e) => e.tool),
    };
    save();
  }

  if (only.has("d")) {
    console.log("d) browser task fails fast (A2.8)");
    const prompt =
      "Open my bank's site in a browser and download last month's statement.";
    const t = await store.enqueueTask({
      userId: OWNER,
      kind: "executor",
      title: "Bank statement",
      prompt,
      riskLevel: "low",
      runtime: resolveTaskRuntime({ kind: "executor", prompt }),
    });
    const before = usage.length;
    const started = Date.now();
    const { final } = await driveToEnd(t.id);
    report.d = {
      ...summarize(final),
      runtime: t.runtime,
      wallMs: Date.now() - started,
      modelCallsMade: usage.length - before,
    };
    save();
  }

  if (only.has("e")) {
    console.log("e) cancel a research task after its first step");
    const t = await enqueue(
      "ISA research",
      "Research the UK ISA allowance rules for the 2027/28 tax year using several web searches, then write a one-page brief with at least five source links.",
      HYDROGEN
    );
    let cancelAt: number | null = null;
    const deps = executorDeps();
    const original = deps.runModelStep;
    let calls = 0;
    deps.runModelStep = async (args) => {
      calls += 1;
      const r = await original(args);
      if (calls === 1) {
        // Owner presses Cancel right after the first model step.
        setTimeout(() => {
          cancelAt = Date.now();
          store.cancelTask({ userId: OWNER, id: t.id }).catch(() => null);
        }, 0);
      }
      return r;
    };
    const run = runTaskSlice(deps, {
      taskId: t.id,
      deadlineAt: Date.now() + 20 * 60_000,
      cancelPollMs: 1000,
    });
    const result = await run;
    const stoppedAt = Date.now();
    const final = await store.getTaskById(t.id);
    const callsAfterCancel = usage.filter(
      (u) =>
        u.requestId === t.id &&
        cancelAt !== null &&
        new Date(u.at).getTime() > cancelAt + 50
    ).length;
    report.e = {
      ...summarize(final),
      outcome: result.outcome,
      stopMsAfterCancel: cancelAt ? stoppedAt - cancelAt : null,
      modelCallsStartedAfterCancel: callsAfterCancel,
      modelStepsAttempted: calls,
    };
    save();
  }

  if (only.has("f")) {
    const all = await store.listTasks({ userId: OWNER, limit: 100 });
    report.f = {
      tasks: all.length,
      byStatus: all.reduce<Record<string, number>>((acc, t) => {
        acc[t.status] = (acc[t.status] ?? 0) + 1;
        return acc;
      }, {}),
      succeededWithoutUsage: all
        .filter((t) => t.status === "succeeded")
        .filter(
          (t) =>
            !usage.some((u) => u.requestId === t.id && u.outcome === "ok") ||
            readCheckpoint(t.checkpoint, t.prompt).modelCalls === 0
        )
        .map((t) => t.id),
      cannedStrings: all.filter((t) =>
        /Approved and completed|Plan recorded|Dry-run preview|Local Mac mini worker\] Executed/.test(
          t.output ?? ""
        )
      ).length,
    };
  }

  report.usageRows = usage.length;
  report.vertex429 = rateLimits;
  report.finishedAt = new Date().toISOString();
  save();
  console.log(`report: ${REPORT}`);
}

main().catch((err) => {
  console.error("phase2-local failed:", (err as Error)?.name ?? "error");
  report.fatal = String((err as Error)?.message ?? err).slice(0, 200);
  save();
  process.exit(1);
});
