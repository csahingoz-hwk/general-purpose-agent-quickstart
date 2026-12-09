import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import type { ModelMessage } from "ai";
import {
  createStudioWorkerTool,
  resolveStudioWorkerConfig,
} from "../../lib/ai/tools/studio-worker";
import { verifyCloudRelayRequest } from "../../lib/cloud-computer/client";
import {
  extractTokenFromPrivateFileUrl,
  verifySignedFileToken,
} from "../../lib/files/signed-url";
import type { PrivateFileStore } from "../../lib/files/store";

const secret = "synthetic-studio-worker-secret-long-enough";
const signingSecret = "synthetic-file-signing-secret";
const source = "<!doctype html><title>Studio</title><p>Rendered</p>";
const input = { kind: "html" as const, source };
const config = { endpoint: "https://worker.example/studio/run", secret };
const options = { toolCallId: "studio-1", messages: [], context: undefined };

async function executeStudio(
  studio: ReturnType<typeof createStudioWorkerTool>,
  request: Parameters<typeof studio.execute>[0],
  toolOptions: Parameters<typeof studio.execute>[1] = options
) {
  const result = await studio.execute(request, toolOptions);
  if (!("status" in result)) {
    throw new Error("Expected a Studio result object");
  }
  return result;
}

function pngHeader(width: number, height: number) {
  const png = Buffer.alloc(45);
  Buffer.from("89504e470d0a1a0a", "hex").copy(png);
  png.writeUInt32BE(13, 8);
  png.write("IHDR", 12);
  png.writeUInt32BE(width, 16);
  png.writeUInt32BE(height, 20);
  png.write("IEND", 37);
  return png.toString("base64");
}

function evidence(passed: boolean) {
  const viewports = [
    [390, 844],
    [1440, 900],
  ].map(([width, height]) => ({
    viewport: [width, height],
    screenshot: `${width}x${height}.png`,
    metrics: {
      title: "Studio",
      textLength: passed ? 8 : 0,
      viewport: width,
      documentWidth: width,
      brokenImages: 0,
    },
    issues: passed ? [] : ["No visible body text"],
  }));
  return {
    status: passed ? "verified" : "failed_checks",
    report: {
      passed,
      sha256: createHash("sha256").update(source).digest("hex"),
      limitations: "Structural checks.",
      viewports,
    },
    files: passed
      ? viewports.map(({ screenshot, viewport: [width, height] }) => ({
          filename: screenshot,
          base64: pngHeader(width, height),
        }))
      : [],
  };
}

function makeStore() {
  const saved: Parameters<PrivateFileStore["save"]>[0][] = [];
  const store: PrivateFileStore = {
    save: (entry) => {
      saved.push(entry);
      return Promise.resolve({
        fileId: String(saved.length),
        storageRef: `synthetic-${saved.length}`,
      });
    },
    read: () => Promise.resolve(null),
  };
  return { saved, store };
}

test("Studio config stays disabled without an explicit URL and secret", () => {
  assert.equal(resolveStudioWorkerConfig({ AUTH_SECRET: secret }), null);
  assert.equal(
    resolveStudioWorkerConfig({
      STUDIO_WORKER_URL: "http://worker.example",
      STUDIO_WORKER_SECRET: secret,
    }),
    null
  );
  assert.deepEqual(
    resolveStudioWorkerConfig({
      STUDIO_WORKER_URL: "http://127.0.0.1:8788",
      STUDIO_WORKER_SECRET: secret,
    }),
    { endpoint: "http://127.0.0.1:8788/studio/run", secret }
  );
});

test("Studio signs the request and saves matched evidence as owner-bound artifacts", async () => {
  const { saved, store } = makeStore();
  const studio = createStudioWorkerTool({
    userId: "owner",
    config,
    fileStore: store,
    signingSecret,
    fetchImpl: (url, init) => {
      assert.equal(url, config.endpoint);
      assert.equal(init?.redirect, "error");
      assert.equal(init?.body, JSON.stringify(input));
      const headers = new Headers(init?.headers);
      assert.equal(
        verifyCloudRelayRequest({
          secret,
          method: "POST",
          pathname: "/studio/run",
          body: String(init?.body),
          timestamp: headers.get("X-Sandbox-Timestamp") ?? "",
          signature: headers.get("X-Sandbox-Signature") ?? "",
        }),
        true
      );
      return Promise.resolve(Response.json(evidence(true)));
    },
  });
  const result = await executeStudio(studio, input);
  assert.equal(result.status, "verified");
  assert.deepEqual(
    saved.map(({ safeName }) => safeName),
    ["index.html", "390x844.png", "1440x900.png"]
  );
  assert.equal(Buffer.from(saved[0].bytes).toString("utf8"), source);
  for (const { downloadUrl } of result.artifacts ?? []) {
    const token = extractTokenFromPrivateFileUrl(downloadUrl);
    assert.ok(token);
    assert.equal(
      verifySignedFileToken(token, {
        expectedUserId: "owner",
        secret: signingSecret,
      }).valid,
      true
    );
    assert.equal(
      verifySignedFileToken(token, {
        expectedUserId: "other",
        secret: signingSecret,
      }).valid,
      false
    );
  }
  assert.doesNotMatch(JSON.stringify(result), /base64/);
});

test("failed or mismatched Studio evidence never writes and the repair limit survives restart", async () => {
  const { saved, store } = makeStore();
  let calls = 0;
  const buildStudio = () =>
    createStudioWorkerTool({
      userId: "owner",
      config,
      fileStore: store,
      signingSecret,
      fetchImpl: () => {
        calls += 1;
        const body = evidence(calls > 1);
        if (calls > 1) {
          body.report.sha256 = "0".repeat(64);
        }
        return Promise.resolve(Response.json(body));
      },
    });
  const first = await executeStudio(buildStudio(), input);
  assert.equal(first.status, "failed_checks");
  const messages: ModelMessage[] = [
    {
      role: "tool",
      content: [
        {
          type: "tool-result",
          toolCallId: "studio-1",
          toolName: "runStudioJob",
          output: { type: "json", value: JSON.parse(JSON.stringify(first)) },
        },
      ],
    },
  ];
  const second = await executeStudio(buildStudio(), input, {
    context: undefined,
    toolCallId: "studio-2",
    messages,
  });
  assert.equal(second.status, "error");
  messages.push({
    role: "tool",
    content: [
      {
        type: "tool-result",
        toolCallId: "studio-2",
        toolName: "runStudioJob",
        output: { type: "json", value: JSON.parse(JSON.stringify(second)) },
      },
    ],
  });
  assert.equal(
    (
      await executeStudio(buildStudio(), input, {
        context: undefined,
        toolCallId: "studio-3",
        messages,
      })
    ).status,
    "attempt_limit"
  );
  assert.equal(calls, 2);
  assert.deepEqual(saved, []);
});

test("Studio blocks employer markers and HTML over the UTF-8 byte limit before sending", async () => {
  const studio = createStudioWorkerTool({
    userId: "owner",
    config,
    fetchImpl: () => {
      assert.fail("invalid or restricted source reached the worker");
    },
  });
  assert.equal(
    (await executeStudio(studio, { ...input, source: "<p>Korn Ferry</p>" }))
      .status,
    "blocked"
  );
  assert.equal(
    (await executeStudio(studio, { ...input, source: "é".repeat(1_000_001) }))
      .status,
    "invalid_input"
  );
});
