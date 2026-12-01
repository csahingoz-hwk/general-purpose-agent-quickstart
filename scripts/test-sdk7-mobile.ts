import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { type BrowserContext, chromium, expect } from "@playwright/test";
import { encode } from "next-auth/jwt";
import postgres from "postgres";
import { acquireChatLock } from "../lib/db/chat-lock";
import type { ChatMessage } from "../lib/types";
import {
  COPILOT_FALLBACK_REPLY,
  RATE_BURST_FAILURES,
} from "../tests/sdk7/provider-fixture";

// Optional local override for environments with a preinstalled Chromium.
const launchBrowser = () =>
  chromium.launch({
    executablePath:
      process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
  });

// The chat runs on the Vertex Gemini 4 lanes (synthetic wire fixture).
const everydayId = "gemini-4-hydrogen";
const fallbackMode = process.env.SDK7_PROVIDER === "copilot-fallback";
const detailedId = "gemini-4-neon";

const origin = "http://localhost:3101";
const userId = "97a9a7c5-e220-425d-9589-7e63b607ca75";
const secret = "synthetic-readiness-ui-secret-with-at-least-32-characters";
const dbUrl =
  "postgres://postgres:synthetic-local-test-password@127.0.0.1:55432/sdk7_tests";

async function authenticate(context: BrowserContext) {
  const value = await encode({
    secret,
    salt: "authjs.session-token",
    token: { id: userId, email: "owner@example.test", type: "regular" },
  });
  await context.addCookies([
    { name: "authjs.session-token", value, url: origin },
  ]);
}

test(
  "real local chat routes: Auto (Hydrogen) and Neon, bilingual streaming, weather, interactive inbox and PostgreSQL History",
  {
    skip: fallbackMode,
  },
  async () => {
    const browser = await launchBrowser();
    try {
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        reducedMotion: "reduce",
      });
      await authenticate(context);
      // A long History must remain inside the mobile drawer. The inherited
      // bottom-sheet h-auto variant used to override the plain 70dvh height.
      const historyDb = postgres(dbUrl);
      try {
        for (let index = 0; index < 30; index++) {
          await historyDb`INSERT INTO "Chat" ("id","userId","title","visibility","createdAt") VALUES (${crypto.randomUUID()},${userId},${`Saved synthetic history ${index}`},'private',now()-interval '1 day')`;
        }
      } finally {
        await historyDb.end();
      }
      const page = await context.newPage();
      await page.route("**/a-4-a/c.js*", (route) =>
        route.fulfill({
          contentType: "application/javascript",
          body: "window.V_C.push({b:1,d:0});",
        })
      );
      for (const name of ["Auto", "Gemini 4 Neon"]) {
        await page.goto(origin);
        await page.getByTestId("model-selector").waitFor();
        if (name === "Gemini 4 Neon") {
          await page.getByTestId("model-selector").click();
          await page.getByTestId(`model-option-${detailedId}`).click();
          await expect(page.getByTestId("model-selector")).toContainText(
            "Gemini 4 Neon"
          );
        }
        await page
          .getByTestId("multimodal-input")
          .last()
          .fill("Merhaba, Türkçe cevap ver.");
        await page.getByTestId("send-button").last().click();
        await expect(page.getByTestId("message-assistant")).toContainText(
          "Türkçe yanıt"
        );
        // Visible text is not stream completion. Keep a draft while the
        // provider emits its delayed finish frames; Enter must not send it.
        await expect(page.getByTestId("stop-button").last()).toBeVisible();
        await expect(page.getByTestId("send-button")).toHaveCount(0);
        await page
          .getByTestId("multimodal-input")
          .last()
          .fill("Please answer in English now.");
        await page.getByTestId("multimodal-input").last().press("Enter");
        await expect(page.getByTestId("message-user")).toHaveCount(1);
        await expect(page.getByTestId("multimodal-input").last()).toHaveValue(
          "Please answer in English now."
        );
        const followUp = page.waitForResponse(
          (response) =>
            response.url().endsWith("/api/chat") &&
            response.request().method() === "POST"
        );
        // This waits for the real ready state, not a timeout or text heuristic.
        await page.getByTestId("send-button").last().click();
        const accepted = await followUp;
        assert.equal(accepted.status(), 200);
        const submitted = accepted.request().postDataJSON();
        assert.equal(
          submitted.message.parts[0].text,
          "Please answer in English now."
        );
        const choice: string = submitted.selectedChatModel;
        if (name === "Auto") {
          assert.ok(
            choice === "auto" || choice === everydayId,
            `unexpected Auto choice ${choice}`
          );
        } else {
          assert.equal(choice, detailedId);
        }
        await expect(
          page.getByTestId("message-assistant").last()
        ).toContainText("English reply");
        await expect(page.getByTestId("stop-button")).toHaveCount(0);
        const chatUrl = page.url();
        await page.reload();
        await expect(page.getByTestId("message-user")).toHaveCount(2);
        await expect(page.getByTestId("message-assistant")).toHaveCount(2);
        const persisted = await context.request.get(
          `${origin}/api/messages?chatId=${chatUrl.split("/").at(-1)}`
        );
        const body = (await persisted.json()) as { messages: ChatMessage[] };
        assert.equal(body.messages.length, 4);
        assert.ok(
          body.messages
            .filter((m) => m.role === "assistant")
            .every((m) =>
              m.parts.some(
                (p) =>
                  p.type === "data-reply-status" && p.data.status === "complete"
              )
            )
        );
        await page
          .getByTestId("multimodal-input")
          .last()
          .fill("What is the weather in London?");
        await page.getByTestId("send-button").last().click();
        await expect(
          page.getByTestId("message-assistant").last()
        ).toContainText("Here is the result");
        await expect(page.getByTestId("stop-button")).toHaveCount(0);
        await page
          .getByTestId("multimodal-input")
          .last()
          .fill("Please show a fictional inbox demo chart.");
        await page.getByTestId("send-button").last().click();
        await expect(page.getByTestId("fictional-inbox-card")).toBeVisible();
        // The card arrives in the tool step before its prose follow-up. Finish
        // that existing model work before measuring calls caused by the slider.
        await expect(page.getByTestId("stop-button")).toHaveCount(0);
        const callsBefore = readFileSync(
          "/tmp/sdk7-provider-calls.jsonl",
          "utf8"
        )
          .trim()
          .split("\n").length;
        await page.getByTestId("demo-inbox-slider").fill("5");
        await expect(page.getByTestId("demo-inbox-priority")).toHaveText(
          "5 / 5"
        );
        assert.equal(
          readFileSync("/tmp/sdk7-provider-calls.jsonl", "utf8")
            .trim()
            .split("\n").length,
          callsBefore
        );
        await expect(page.getByTestId("stop-button")).toHaveCount(0);
        await page.reload();
        await expect(page.getByTestId("fictional-inbox-card")).toBeVisible();
        const history = await context.request.get(
          `${origin}/api/history?limit=20`
        );
        assert.equal(history.status(), 200);
        assert.ok(
          (await history.json()).chats.some((c: { id: string }) =>
            chatUrl.endsWith(c.id)
          )
        );
        assert.equal(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth
          ),
          true
        );
        await page.goto(origin);
        await page
          .getByRole("button", { name: "Open History", exact: true })
          .click();
        await expect(
          page.locator('header button[aria-label="Open History"]')
        ).toHaveAttribute("aria-expanded", "true");
        await expect(page.getByRole("dialog")).toBeVisible();
        const drawer = await page.getByRole("dialog").boundingBox();
        assert.ok(drawer && drawer.y >= 0 && drawer.y + drawer.height <= 845);
        const historyLink = page.locator(
          `a[href="/chat/${chatUrl.split("/").at(-1)}"]`
        );
        await historyLink.click();
        await page.waitForURL(chatUrl);
        await expect(page.getByTestId("fictional-inbox-card")).toBeVisible();
        const artifactId = crypto.randomUUID();
        const artifactMessageId = crypto.randomUUID();
        const artifactResponse = await context.request.post(
          `${origin}/api/chat`,
          {
            data: {
              id: artifactId,
              message: {
                id: artifactMessageId,
                role: "user",
                parts: [
                  {
                    type: "text",
                    text: "Create a document about a synthetic test.",
                  },
                ],
              },
              selectedChatModel: choice,
              selectedVisibilityType: "private",
            },
          }
        );
        assert.equal(artifactResponse.status(), 200);
        const artifactStream = await artifactResponse.text();
        assert.match(artifactStream, /data-textDelta/);
        const streamedArtifact = artifactStream
          .split("\n")
          .filter((line) => line.startsWith("data: {"))
          .map((line) => JSON.parse(line.slice(6)))
          .filter((part) => part.type === "data-textDelta")
          .map((part) => part.data)
          .join("");
        assert.equal(streamedArtifact, "A complete synthetic artifact.");
        const sql = postgres(dbUrl);
        try {
          const docs =
            await sql`select content from "Document" where title='Synthetic artifact' and "userId"=${userId}`;
          assert.ok(docs.length > 0);
          assert.ok(
            docs.every(
              (doc) => doc.content === "A complete synthetic artifact."
            )
          );
        } finally {
          await sql.end();
        }
        console.log(
          `PASS ${name}: actual SDK 7 stream over the Vertex adapter, EN/TR, tool card, saved PostgreSQL turns and History; slider stays local`
        );
      }
      const rows = readFileSync("/tmp/sdk7-provider-calls.jsonl", "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      assert.ok(
        rows.some(
          (r) => r.model === everydayId && r.prompt.includes("Please answer")
        )
      );
      assert.ok(
        rows.some(
          (r) => r.model === detailedId && r.prompt.includes("Please answer")
        )
      );
      assert.ok(rows.some((r) => r.afterTool));
      for (const row of rows.filter((r) => r.afterTool)) {
        assert.doesNotMatch(
          JSON.stringify(row.contents),
          /mira@example.test|demo-12/
        );
      }
      // Chat only ever reached the two Vertex Gemini 4 lanes.
      assert.ok(
        rows.every((r) => r.model === everydayId || r.model === detailedId)
      );
      await page.screenshot({
        path: "/tmp/sdk7-mobile-inbox.png",
        fullPage: true,
      });
    } finally {
      await browser.close();
    }
  }
);

test(
  "real local retry recovers one persisted turn; repeated and simultaneous requests cannot duplicate work",
  {
    skip: fallbackMode,
  },
  async () => {
    const browser = await launchBrowser();
    try {
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        reducedMotion: "reduce",
      });
      await authenticate(context);
      const page = await context.newPage();
      await page.route("**/a-4-a/c.js*", (route) =>
        route.fulfill({
          contentType: "application/javascript",
          body: "window.V_C.push({b:1,d:0});",
        })
      );
      await page.goto(origin);
      await page.getByTestId("model-selector").waitFor();
      const burstPrompt = `Hello test-rate-burst ${crypto.randomUUID()}`;
      await page.getByTestId("multimodal-input").last().fill(burstPrompt);
      await page.getByTestId("send-button").last().click();
      await expect(page.getByTestId("retry-response")).toBeVisible();
      await expect(page.locator("body")).not.toContainText("org_private123");
      await expect(page.getByTestId("stop-button")).toHaveCount(0);
      // Every rate-limited call of the first request was refused; the fixture
      // lets the next request through (see RATE_BURST_FAILURES).
      const burstCalls = readFileSync("/tmp/sdk7-provider-calls.jsonl", "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line))
        .filter((row) => row.prompt === burstPrompt);
      assert.equal(burstCalls.length, RATE_BURST_FAILURES);
      assert.equal(
        await page.getByTestId("multimodal-input").last().inputValue(),
        ""
      );
      await page.reload();
      await page.getByTestId("retry-response").click();
      await expect(page.getByTestId("message-assistant")).toContainText(
        "English reply"
      );
      await page.reload();
      await expect(page.getByTestId("message-user")).toHaveCount(1);
      await expect(page.getByTestId("message-assistant")).toHaveCount(1);
      // Interrupt a real provider stream, persist the partial reply, then replace
      // that same assistant ID on retry rather than appending duplicates.
      await page.goto(origin);
      await page.getByTestId("model-selector").waitFor();
      await page
        .getByTestId("multimodal-input")
        .last()
        .fill(`Hello test-partial-once ${crypto.randomUUID()}`);
      await page.getByTestId("send-button").last().click();
      await expect(page.getByTestId("retry-response")).toBeVisible();
      await page.reload();
      await expect(page.getByTestId("message-assistant")).toContainText(
        "Partial synthetic reply"
      );
      await page.getByTestId("retry-response").click();
      await expect(page.getByTestId("message-assistant")).toContainText(
        "English reply"
      );
      await page.reload();
      await expect(page.getByTestId("message-user")).toHaveCount(1);
      await expect(page.getByTestId("message-assistant")).toHaveCount(1);

      const chatId = crypto.randomUUID();
      const message = {
        id: crypto.randomUUID(),
        role: "user",
        parts: [{ type: "text", text: "Hello test-concurrent" }],
      };
      const data = {
        id: chatId,
        message,
        selectedChatModel: everydayId,
        selectedVisibilityType: "private",
      };
      const results = await Promise.all([
        context.request.post(`${origin}/api/chat`, { data }),
        context.request.post(`${origin}/api/chat`, {
          data: { ...data, retry: true },
        }),
      ]);
      assert.deepEqual(results.map((r) => r.status()).sort(), [200, 429]);
      const replay = await context.request.post(`${origin}/api/chat`, {
        data: { ...data, retry: true },
      });
      assert.equal(replay.status(), 400);
      const saved = await context.request.get(
        `${origin}/api/messages?chatId=${chatId}`
      );
      assert.equal((await saved.json()).messages.length, 2);
      console.log(
        "PASS: reload-safe Retry, no composer duplicate, canonical server input, cross-connection concurrency guard and replay rejection"
      );
    } finally {
      await browser.close();
    }
  }
);

test("PostgreSQL coordination releases after success/error and fails closed without direct connection", async () => {
  const id = crypto.randomUUID();
  const release = await acquireChatLock(id, dbUrl);
  assert.ok(release);
  assert.equal(await acquireChatLock(id, dbUrl), null);
  await release();
  await release();
  const next = await acquireChatLock(id, dbUrl);
  assert.ok(next);
  await next();
  await assert.rejects(() => acquireChatLock(id, ""), /Direct database/);
  const sql = postgres(dbUrl);
  try {
    const rows =
      await sql`select count(*)::int as count from pg_locks where locktype='advisory' and granted`;
    assert.equal(rows[0].count, 0);
  } finally {
    await sql.end();
  }
});

test(
  "Vertex down: the turn falls back once to Copilot Claude Haiku 5.5, shows the backup badge and is saved",
  {
    skip: !fallbackMode,
  },
  async () => {
    const browser = await launchBrowser();
    try {
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        reducedMotion: "reduce",
      });
      await authenticate(context);
      const page = await context.newPage();
      await page.route("**/a-4-a/c.js*", (route) =>
        route.fulfill({
          contentType: "application/javascript",
          body: "window.V_C.push({b:1,d:0});",
        })
      );
      await page.goto(origin);
      await page.getByTestId("model-selector").waitFor();
      const prompt = `Hello test-vertex-down ${crypto.randomUUID()}`;
      await page.getByTestId("multimodal-input").last().fill(prompt);
      await page.getByTestId("send-button").last().click();
      await expect(page.getByTestId("message-assistant")).toContainText(
        COPILOT_FALLBACK_REPLY
      );
      await expect(page.getByTestId("stop-button")).toHaveCount(0);
      const badge = page.getByTestId("message-model-badge").last();
      await expect(badge).toHaveAttribute("data-fallback", "true");
      await expect(badge).toHaveAttribute("data-model-id", "claude-haiku-5.5");
      await expect(badge).toContainText("Copilot backup");
      await expect(page.locator("body")).not.toContainText("private outage");
      await page.reload();
      await expect(page.getByTestId("message-assistant")).toContainText(
        COPILOT_FALLBACK_REPLY
      );
      await expect(page.getByTestId("message-assistant")).toHaveCount(1);
      const rows = readFileSync("/tmp/sdk7-provider-calls.jsonl", "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line))
        .filter((row) => String(row.prompt).includes(prompt));
      const haiku = rows.filter((row) => row.model === "claude-haiku-5.5");
      const vertex = rows.filter((row) => row.model !== "claude-haiku-5.5");
      // Vertex is tried first (with its one same-model retry), then Haiku once.
      assert.ok(vertex.length >= 1);
      assert.equal(haiku.length, 1);
      assert.equal(rows.at(-1)?.model, "claude-haiku-5.5");
      console.log(
        `PASS: Vertex down (${vertex.length} Vertex attempts) -> one Copilot Claude Haiku 5.5 answer with the backup badge, saved across reload`
      );
    } finally {
      await browser.close();
    }
  }
);
