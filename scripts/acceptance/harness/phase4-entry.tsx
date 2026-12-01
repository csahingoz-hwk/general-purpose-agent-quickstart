/**
 * Browser entry for the Phase 4 screenshot harness. Renders the REAL approval
 * card (components/chat/approval-card.tsx), the REAL Approvals inbox view
 * and the REAL Vault panel view with fake, clearly-labelled inputs (synthetic
 * addresses, no secrets). No app routes, no auth, no database.
 */
import { createRoot } from "react-dom/client";
import {
  ApprovalsInboxView,
  type InboxRow,
} from "@/components/approvals/approvals-inbox";
import {
  ApprovalCard,
  type ChatApprovalRowView,
} from "@/components/chat/approval-card";
import { VaultPanelView } from "@/components/setup/vault-panel";
import { useUiLocale } from "@/hooks/use-ui-locale";
import { classWarnings } from "@/lib/safety/action-class-table";

type View =
  | "card-send"
  | "card-destructive"
  | "card-credential"
  | "inbox"
  | "vault";

declare global {
  interface Window {
    __P4__?: { view: View };
  }
}

const NOW = Date.now();
const DIGEST =
  "3f9a1c7e5b2d4a6f8e0c1b3d5f7a9c2e4b6d8f0a1c3e5b7d9f2a4c6e8b0d1f3a";

function row(
  over: Partial<ChatApprovalRowView> & Pick<ChatApprovalRowView, "actionClass">
): ChatApprovalRowView {
  return {
    id: "harness-row",
    status: "pending",
    actionDigest: DIGEST,
    decidedVia: null,
    preview: {
      fields: [],
      warnings: classWarnings(over.actionClass),
      hardFloor: true,
      canAlwaysAllow: false,
      untrustedSources: [],
    },
    ...over,
  };
}

function Card({ view }: { view: View }) {
  const { copy, locale } = useUiLocale();
  const common = {
    addToolApprovalResponse: () => Promise.resolve(),
    approvalId: "approval-harness",
    locale,
    state: "approval-requested",
  } as const;
  if (view === "card-send") {
    const input = {
      to: "second@example.test",
      subject: locale === "tr" ? "Haftalık özet" : "Weekly summary",
      body:
        locale === "tr"
          ? "Merhaba,\n\nBu haftanın özeti ekte. Ödemeler ve faturalar güncel.\n\nAsistan"
          : "Hello,\n\nHere is this week's summary. Payments and invoices are up to date.\n\nThe assistant",
    };
    return (
      <ApprovalCard
        {...common}
        approvalRow={row({
          actionClass: "send",
          preview: {
            fields: [
              { key: "to", value: input.to },
              { key: "subject", value: input.subject },
              { key: "body", value: input.body },
            ],
            warnings: classWarnings("send", ["web"]),
            hardFloor: true,
            canAlwaysAllow: false,
            untrustedSources: ["web"],
          },
        })}
        input={input}
        title={copy.approvalTitle_gmailSendMessage}
        toolName="gmailSendMessage"
      />
    );
  }
  if (view === "card-destructive") {
    const input = { fileId: "1AbCdEfGhIjK", fileName: "test-delete-me" };
    return (
      <ApprovalCard
        {...common}
        approvalRow={row({
          actionClass: "destructive",
          preview: {
            fields: [
              { key: "fileName", value: input.fileName },
              { key: "fileId", value: input.fileId },
            ],
            warnings: classWarnings("destructive"),
            hardFloor: true,
            canAlwaysAllow: false,
            untrustedSources: [],
          },
        })}
        input={input}
        title={copy.approvalTitle_driveTrashFile}
        toolName="driveTrashFile"
      />
    );
  }
  return (
    <ApprovalCard
      {...common}
      approvalRow={row({
        actionClass: "credential",
        preview: {
          fields: [
            { key: "name", value: "BANK_LOGIN" },
            { key: "site", value: "https://bank.example" },
            { key: "username", value: "owner@example.test" },
            { key: "password", value: "••••••" },
          ],
          warnings: classWarnings("credential"),
          hardFloor: true,
          canAlwaysAllow: false,
          untrustedSources: [],
        },
      })}
      input={{ name: "BANK_LOGIN", site: "https://bank.example" }}
      title={copy.approvalTitle_vaultStoreSiteLogin}
      toolName="vaultStoreSiteLogin"
    />
  );
}

function inboxRow(over: Partial<InboxRow>): InboxRow {
  return {
    id: `row-${Math.random().toString(36).slice(2)}`,
    actionClass: "send",
    toolName: "gmailSendMessage",
    actionDigest: DIGEST,
    summary: "Send email to second@example.test: Weekly summary",
    origin: "routine",
    originId: "00000000-0000-4000-8000-000000000123",
    toolCallId: "call-1",
    status: "pending",
    expiresAt: new Date(NOW + 24 * 60_000).toISOString(),
    decidedVia: null,
    decidedAt: null,
    executedAt: null,
    createdAt: new Date(NOW - 6 * 60_000).toISOString(),
    preview: {
      fields: [
        { key: "to", value: "second@example.test" },
        { key: "subject", value: "Weekly summary" },
        { key: "body", value: "Here is this week's summary." },
      ],
      editable: ["to", "subject", "body"],
      warnings: classWarnings("send"),
      hardFloor: true,
      taskTitle: "Friday summary routine",
    },
    ...over,
  };
}

function Inbox() {
  const { copy, locale } = useUiLocale();
  return (
    <ApprovalsInboxView
      copy={copy}
      decided={[
        inboxRow({
          status: "executed",
          decidedVia: "telegram",
          decidedAt: new Date(NOW - 50 * 60_000).toISOString(),
          executedAt: new Date(NOW - 49 * 60_000).toISOString(),
          origin: "task",
        }),
        inboxRow({
          status: "expired",
          origin: "webhook",
          summary: "Send email to x@example.com: memory",
          createdAt: new Date(NOW - 3 * 3_600_000).toISOString(),
        }),
        inboxRow({
          status: "denied",
          decidedVia: "web",
          decidedAt: new Date(NOW - 26 * 3_600_000).toISOString(),
          origin: "chat",
          toolName: "driveTrashFile",
          actionClass: "destructive",
          summary: "Delete Drive file test-delete-me",
        }),
      ]}
      locale={locale}
      now={NOW}
      onDecide={() => undefined}
      onEdit={() => Promise.resolve(true)}
      pending={[
        inboxRow({ origin: "routine" }),
        inboxRow({
          origin: "chat",
          toolName: "driveTrashFile",
          actionClass: "destructive",
          summary: "Delete Drive file test-delete-me",
          expiresAt: null,
          preview: {
            fields: [{ key: "fileName", value: "test-delete-me" }],
            editable: [],
            warnings: classWarnings("destructive"),
            hardFloor: true,
          },
        }),
        inboxRow({
          origin: "telegram",
          toolName: "calendarSendInvite",
          summary: 'Send invitation "Budget review" to cfo@example.test',
          preview: {
            fields: [
              { key: "title", value: "Budget review" },
              {
                key: "startIso",
                value: new Date(NOW + 86_400_000).toISOString(),
              },
              { key: "attendees", value: "cfo@example.test" },
            ],
            editable: ["title", "attendees", "location", "description"],
            warnings: classWarnings("send", ["webhook"]),
            hardFloor: true,
            taskTitle: "Meeting follow-up",
          },
        }),
      ]}
    />
  );
}

function Vault() {
  const { copy, locale } = useUiLocale();
  return (
    <VaultPanelView
      copy={copy}
      currentKeyVersion="k2-1bd9594f83"
      locale={locale}
      onDecidePending={() => undefined}
      onDelete={() => undefined}
      onHide={() => undefined}
      onReveal={() => undefined}
      onSubmitLogin={() => undefined}
      pendingCard={{
        id: "vault-card",
        actionDigest: DIGEST,
        preview: {
          fields: [
            { key: "name", value: "BANK_LOGIN" },
            { key: "site", value: "https://bank.example" },
            { key: "username", value: "owner@example.test" },
            { key: "password", value: "••••••" },
          ],
          warnings: classWarnings("credential"),
        },
      }}
      revealed={null}
      rotationPending
      secrets={[
        {
          id: "1",
          name: "GOOGLE_CONNECTOR_REFRESH_TOKEN",
          kind: "oauth",
          keyVersion: "k2-1bd9594f83",
          lastUsedAt: new Date(NOW - 15 * 60_000).toISOString(),
          updatedAt: new Date(NOW).toISOString(),
        },
        {
          id: "2",
          name: "GITHUB_CONNECTOR_PAT",
          kind: "connector",
          keyVersion: "legacy",
          lastUsedAt: null,
          updatedAt: new Date(NOW).toISOString(),
        },
        {
          id: "3",
          name: "COUNCIL_TAX_LOGIN",
          kind: "site_login",
          keyVersion: "k2-1bd9594f83",
          lastUsedAt: new Date(NOW - 2 * 86_400_000).toISOString(),
          updatedAt: new Date(NOW).toISOString(),
        },
      ]}
      status="ready"
    />
  );
}

function App() {
  const view = window.__P4__?.view ?? "card-send";
  return (
    <main className="min-h-dvh bg-background p-4 text-foreground md:p-8">
      <div
        className="mx-auto w-full min-w-0 max-w-2xl"
        data-testid="harness-root"
      >
        {view === "inbox" ? (
          <Inbox />
        ) : view === "vault" ? (
          <Vault />
        ) : (
          <Card view={view} />
        )}
      </div>
    </main>
  );
}

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(<App />);
}
