import type {
  LanguageModelV4,
  LanguageModelV4CallOptions,
  LanguageModelV4Content,
  LanguageModelV4StreamPart,
  LanguageModelV4Usage,
} from "@ai-sdk/provider";
import { containsRestrictedWorkData } from "@/lib/connectors/google-workspace";
import {
  BRIDGE_DEFAULT_MODEL,
  BRIDGE_MAX_PROMPT_CHARS,
  BRIDGE_MAX_SYSTEM_CHARS,
  type BridgeEngine,
} from "@/lib/mac-bridge/core.mjs";
import { bridgeRun } from "@/lib/mac-bridge/http-bridge";
import { ModelFailure } from "./routing/policy";

export const MAC_BRIDGE_ENGINE_LABEL: Record<BridgeEngine, string> = {
  claude: "Claude",
  codex: "Codex",
  agy: "Antigravity",
};

/**
 * System note for the Mac lane: the CLI runs as a plain model (no tools,
 * read-only / plan mode), so the model must not pretend otherwise.
 */
export function macBridgeLaneNote(engine: BridgeEngine): string {
  return `You are answering through the owner's Mac mini (${MAC_BRIDGE_ENGINE_LABEL[engine]} CLI) as a plain model. No tools are available on this lane: you cannot search the web, browse, read mail, run code or call any app tool. Answer from your own knowledge, in the user's language, and say plainly when something needs live data or a tool.`;
}

type PromptMessage = LanguageModelV4CallOptions["prompt"][number];

function messageText(msg: PromptMessage): string {
  if (msg.role === "system") {
    return msg.content;
  }
  const parts: string[] = [];
  for (const part of msg.content) {
    if (part.type === "text") {
      parts.push(part.text);
    } else if (part.type === "tool-result") {
      const out = JSON.stringify(part.output ?? null);
      parts.push(`[tool result: ${part.toolName}] ${out.slice(0, 1500)}`);
    } else if (part.type === "tool-call") {
      parts.push(`[called tool: ${part.toolName}]`);
    } else if (part.type === "file") {
      parts.push("[attachment omitted on the Mac mini lane]");
    }
  }
  return parts.join("\n").trim();
}

/**
 * Flattens an AI SDK prompt into `{ system, prompt }` within the bridge
 * limits: the system text is capped, the newest user message is always kept
 * and older turns are added newest-first while they fit.
 */
export function flattenPromptForBridge(
  prompt: LanguageModelV4CallOptions["prompt"],
  engine: BridgeEngine
): { system: string; prompt: string } {
  const systemText = prompt
    .filter((m) => m.role === "system")
    .map((m) => messageText(m))
    .join("\n\n");
  const note = macBridgeLaneNote(engine);
  const system = `${note}\n\n${systemText}`.slice(0, BRIDGE_MAX_SYSTEM_CHARS);

  const turns = prompt
    .filter((m) => m.role !== "system")
    .map((m) => ({
      role:
        m.role === "assistant"
          ? "Assistant"
          : m.role === "tool"
            ? "Tool"
            : "User",
      text: messageText(m),
    }))
    .filter((t) => t.text);
  const lastUserIdx = turns.map((t) => t.role).lastIndexOf("User");
  const budget = BRIDGE_MAX_PROMPT_CHARS - 200;
  const chosen = new Map<number, string>();
  let used = 0;
  const lastUser = turns[lastUserIdx];
  if (lastUser) {
    // The newest user message is always sent (tail-trimmed if huge).
    const line = `User: ${lastUser.text.slice(-(budget - 16))}`;
    chosen.set(lastUserIdx, line);
    used += line.length + 2;
  }
  for (let i = turns.length - 1; i >= 0; i -= 1) {
    const t = turns[i];
    if (!t || i === lastUserIdx) {
      continue;
    }
    const line = `${t.role}: ${t.text}`;
    if (used + line.length + 2 > budget) {
      if (i > lastUserIdx) {
        continue;
      }
      break;
    }
    chosen.set(i, line);
    used += line.length + 2;
  }
  const picked = [...chosen.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, line]) => line);
  const transcript = picked.join("\n\n");
  return {
    system,
    prompt:
      picked.length > 1
        ? `Conversation so far (most recent last). Reply to the final User message only.\n\n${transcript}`
        : (turns[lastUserIdx]?.text ?? transcript).slice(-budget),
  };
}

function estimateUsage(
  inChars: number,
  outChars: number
): LanguageModelV4Usage {
  const input = Math.max(1, Math.ceil(inChars / 4));
  const output = Math.max(0, Math.ceil(outChars / 4));
  return {
    inputTokens: { total: input, noCache: input, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: output, text: output, reasoning: undefined },
  };
}

/**
 * LanguageModel adapter for the Mac mini bridge. The reply arrives in one
 * piece (CLI output), so the stream emits it as a single text chunk. No
 * tools on this lane: any offered function tools are ignored (the system
 * note says so) and no tool call is ever produced.
 */
export function createMacBridgeAdapter(
  target: { engine: BridgeEngine; model?: string } = { engine: "claude" },
  deps?: { run?: typeof bridgeRun }
): LanguageModelV4 {
  const engine = target.engine;
  const model = target.model ?? BRIDGE_DEFAULT_MODEL[engine];
  const run = deps?.run ?? bridgeRun;

  async function generate(params: LanguageModelV4CallOptions) {
    params.abortSignal?.throwIfAborted();
    const flat = flattenPromptForBridge(params.prompt, engine);
    // Employer material never goes through personal CLI subscriptions.
    if (containsRestrictedWorkData(`${flat.system}\n${flat.prompt}`)) {
      throw new ModelFailure("work_boundary");
    }
    const result = await run({
      engine,
      model,
      prompt: flat.prompt,
      system: flat.system,
      signal: params.abortSignal,
    });
    return {
      text: result.text,
      usage: estimateUsage(
        flat.system.length + flat.prompt.length,
        result.text.length
      ),
    };
  }

  return {
    specificationVersion: "v4",
    provider: "mac-mini.bridge",
    modelId: `mac-bridge:${engine}:${model}`,
    supportedUrls: {},
    async doGenerate(params) {
      const { text, usage } = await generate(params);
      const content: LanguageModelV4Content[] = [{ type: "text", text }];
      return {
        content,
        finishReason: { unified: "stop", raw: "stop" },
        usage,
        warnings: [],
      };
    },
    async doStream(params) {
      const { text, usage } = await generate(params);
      const id = `mac-${Math.random().toString(36).slice(2, 10)}`;
      return {
        stream: new ReadableStream<LanguageModelV4StreamPart>({
          start(controller) {
            controller.enqueue({ type: "stream-start", warnings: [] });
            controller.enqueue({ type: "text-start", id });
            controller.enqueue({ type: "text-delta", id, delta: text });
            controller.enqueue({ type: "text-end", id });
            controller.enqueue({
              type: "finish",
              finishReason: { unified: "stop", raw: "stop" },
              usage,
            });
            controller.close();
          },
        }),
      };
    },
  };
}
