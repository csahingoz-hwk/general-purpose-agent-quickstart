import { tool } from "ai";
import { z } from "zod";
import {
  sendCalendarInvite,
  sendGmailMessage,
  submitGithubReview,
  trashDriveFile,
} from "@/lib/connectors/approved-sends";
import { withGithubPat } from "@/lib/connectors/calendar-and-github";
import { resolveGoogleAccessTokenFromVault } from "@/lib/connectors/google-vault-auth";
import type { VaultUseLogStore } from "@/lib/vault/secret-use";
import type { SecretVaultStore } from "@/lib/vault/secret-vault";

/**
 * Phase 4 real sends. Every one is hard floor (D9): the approval pipeline
 * always shows a card (no "Always allow"), and the connector functions
 * refuse unless the pipeline consumed an approved row whose digest equals
 * this exact input. Inputs have no defaults or transforms, so the digest the
 * owner approved is the digest that runs.
 */

const RECONNECT_MESSAGE =
  "Sending needs Google reconnected with sending permission (Setup → Reconnect for sending).";

export function createSendTools(opts: {
  userId: string;
  vaultStore?: SecretVaultStore;
  useLog?: VaultUseLogStore;
  fetchImpl?: typeof fetch;
}) {
  const { userId, vaultStore, useLog, fetchImpl } = opts;
  const googleToken = (toolName: string) =>
    resolveGoogleAccessTokenFromVault({
      userId,
      vaultStore,
      fetchImpl,
      tool: toolName,
      useLog,
    });

  const gmailSendMessage = tool({
    description:
      "Send an email from the owner's Gmail. Always shows the owner an approval card with recipient, subject and body first; nothing is sent until they press Allow once. Use only when the owner asked to send (not draft).",
    inputSchema: z.object({
      to: z.string().trim().min(3).max(320),
      subject: z.string().min(1).max(300),
      body: z.string().min(1).max(20_000),
    }),
    needsApproval: true,
    execute: async (input) => {
      const auth = await googleToken("gmailSendMessage");
      if (!auth.ok) {
        return {
          status: "setup_required" as const,
          message: RECONNECT_MESSAGE,
        };
      }
      return await sendGmailMessage({
        input,
        accessToken: auth.accessToken,
        fetchImpl,
      });
    },
  });

  const calendarSendInvite = tool({
    description:
      "Create a Google Calendar event and send invitations to the guests. Always shows an approval card first; nothing is sent until the owner presses Allow once.",
    inputSchema: z.object({
      title: z.string().min(1).max(200),
      startIso: z.string().min(10).max(40),
      endIso: z.string().min(10).max(40),
      attendees: z.array(z.string().trim().min(3).max(320)).min(1).max(30),
      location: z.string().max(300).optional(),
      description: z.string().max(5000).optional(),
    }),
    needsApproval: true,
    execute: async (input) => {
      const auth = await googleToken("calendarSendInvite");
      if (!auth.ok) {
        return {
          status: "setup_required" as const,
          message: RECONNECT_MESSAGE,
        };
      }
      return await sendCalendarInvite({
        input,
        accessToken: auth.accessToken,
        fetchImpl,
      });
    },
  });

  const githubSubmitReview = tool({
    description:
      "Submit (publish) a pull request review on GitHub: COMMENT, APPROVE or REQUEST_CHANGES. Always shows an approval card first.",
    inputSchema: z.object({
      owner: z.string().min(1).max(100),
      repo: z.string().min(1).max(100),
      pullNumber: z.number().int().positive(),
      event: z.enum(["COMMENT", "APPROVE", "REQUEST_CHANGES"]),
      body: z.string().min(1).max(20_000),
    }),
    needsApproval: true,
    execute: async (input) => {
      const result = await withGithubPat(
        { userId, vaultStore, useLog, tool: "githubSubmitReview" },
        (token) => submitGithubReview({ input, token, fetchImpl })
      );
      return (
        result ?? {
          status: "setup_required" as const,
          message: "Connect GitHub first.",
        }
      );
    },
  });

  const driveTrashFile = tool({
    description:
      "Delete a file from the owner's Google Drive (moves it to Drive's trash). Always shows an approval card that says it can't be undone from here.",
    inputSchema: z.object({
      fileId: z.string().min(5).max(200),
      fileName: z.string().max(300).optional(),
    }),
    needsApproval: true,
    execute: async (input) => {
      const auth = await googleToken("driveTrashFile");
      if (!auth.ok) {
        return {
          status: "setup_required" as const,
          message: RECONNECT_MESSAGE,
        };
      }
      return await trashDriveFile({
        input,
        accessToken: auth.accessToken,
        fetchImpl,
      });
    },
  });

  return {
    gmailSendMessage,
    calendarSendInvite,
    githubSubmitReview,
    driveTrashFile,
  };
}
