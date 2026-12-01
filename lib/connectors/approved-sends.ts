import { containsRestrictedWorkData } from "@/lib/connectors/google-workspace";
import { requireApprovedAction } from "@/lib/safety/approved-context";
import { buildRfc2822DraftRaw } from "./google-workspace";

/**
 * Real sends (REDESIGN_PLAN Phase 4): Gmail send, Calendar invitation with
 * attendees, GitHub review submit, and Drive delete (to trash). Each function
 * refuses unless it runs inside the scope the approval pipeline opens after
 * consuming an approved `Approval` row whose digest equals THIS input
 * (`requireApprovedAction`). The read/draft URL guards
 * (`assertSafeGoogleRequest`, `assertSafeCalendarOrGithubRequest`) stay as
 * they were; sends use their own exact allow-list below.
 */

export type GmailSendInput = { to: string; subject: string; body: string };
export type CalendarInviteInput = {
  title: string;
  startIso: string;
  endIso: string;
  attendees: string[];
  location?: string;
  description?: string;
};
export type GithubReviewInput = {
  owner: string;
  repo: string;
  pullNumber: number;
  event: "COMMENT" | "APPROVE" | "REQUEST_CHANGES";
  body: string;
};
export type DriveTrashInput = { fileId: string; fileName?: string };

const EMAIL_RE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

/** The only outbound endpoints a send may call. */
export function assertApprovedSendRequest(method: string, rawUrl: string): URL {
  const upper = method.toUpperCase();
  const url = new URL(rawUrl);
  if (url.protocol !== "https:") {
    throw new Error("Send requests must use HTTPS");
  }
  const ok =
    (upper === "POST" &&
      url.hostname === "gmail.googleapis.com" &&
      url.pathname === "/gmail/v1/users/me/messages/send") ||
    (upper === "POST" &&
      url.hostname === "www.googleapis.com" &&
      url.pathname === "/calendar/v3/calendars/primary/events" &&
      url.searchParams.get("sendUpdates") === "all") ||
    (upper === "POST" &&
      url.hostname === "api.github.com" &&
      /^\/repos\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pulls\/\d+\/reviews$/.test(
        url.pathname
      )) ||
    (upper === "PATCH" &&
      url.hostname === "www.googleapis.com" &&
      /^\/drive\/v3\/files\/[A-Za-z0-9_-]+$/.test(url.pathname));
  if (!ok) {
    throw new Error(`Blocked send request (${upper} ${url.pathname})`);
  }
  return url;
}

export type SendResult =
  | { status: "sent"; id: string }
  | { status: "error"; message: string };

function boundary(text: string): void {
  if (containsRestrictedWorkData(text)) {
    throw new Error(
      "Blocked by data governance rule: employer/Korn Ferry material is never sent."
    );
  }
}

export async function sendGmailMessage(opts: {
  /** The exact tool input that was approved (digest-checked). */
  input: GmailSendInput;
  accessToken: string;
  fetchImpl?: typeof fetch;
}): Promise<SendResult> {
  requireApprovedAction("gmailSendMessage", opts.input);
  const { to, subject, body } = opts.input;
  if (!EMAIL_RE.test(to.trim())) {
    return { status: "error", message: "Invalid recipient address." };
  }
  boundary(`${to}\n${subject}\n${body}`);
  const url = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
  assertApprovedSendRequest("POST", url);
  const res = await (opts.fetchImpl ?? fetch)(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${opts.accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ raw: buildRfc2822DraftRaw({ to, subject, body }) }),
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  }).catch(() => null);
  if (!res?.ok) {
    return {
      status: "error",
      message: `Gmail send failed${res ? ` (HTTP ${res.status})` : ""}.`,
    };
  }
  const sent = (await res.json().catch(() => ({}))) as { id?: string };
  return { status: "sent", id: String(sent.id ?? "sent") };
}

export async function sendCalendarInvite(opts: {
  input: CalendarInviteInput;
  accessToken: string;
  fetchImpl?: typeof fetch;
}): Promise<SendResult> {
  requireApprovedAction("calendarSendInvite", opts.input);
  const { title, startIso, endIso, attendees, location, description } =
    opts.input;
  const guests = attendees.map((a) => a.trim()).filter(Boolean);
  if (guests.length === 0 || guests.some((g) => !EMAIL_RE.test(g))) {
    return { status: "error", message: "Invalid guest address." };
  }
  if (
    Number.isNaN(Date.parse(startIso)) ||
    Number.isNaN(Date.parse(endIso)) ||
    Date.parse(endIso) <= Date.parse(startIso)
  ) {
    return { status: "error", message: "Invalid start or end time." };
  }
  boundary(`${title}\n${description ?? ""}\n${guests.join(",")}`);
  const url =
    "https://www.googleapis.com/calendar/v3/calendars/primary/events?sendUpdates=all";
  assertApprovedSendRequest("POST", url);
  const res = await (opts.fetchImpl ?? fetch)(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${opts.accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      summary: title,
      start: { dateTime: startIso },
      end: { dateTime: endIso },
      attendees: guests.map((email) => ({ email })),
      ...(location ? { location } : {}),
      ...(description ? { description } : {}),
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  }).catch(() => null);
  if (!res?.ok) {
    return {
      status: "error",
      message: `Calendar invitation failed${res ? ` (HTTP ${res.status})` : ""}.`,
    };
  }
  const created = (await res.json().catch(() => ({}))) as { id?: string };
  return { status: "sent", id: String(created.id ?? "event") };
}

export async function submitGithubReview(opts: {
  input: GithubReviewInput;
  token: string;
  fetchImpl?: typeof fetch;
}): Promise<SendResult> {
  requireApprovedAction("githubSubmitReview", opts.input);
  const { owner, repo, pullNumber, event, body } = opts.input;
  if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo)) {
    return { status: "error", message: "Invalid GitHub owner or repository." };
  }
  boundary(body);
  const url = `https://api.github.com/repos/${owner}/${repo}/pulls/${pullNumber}/reviews`;
  assertApprovedSendRequest("POST", url);
  const res = await (opts.fetchImpl ?? fetch)(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${opts.token}`,
      Accept: "application/vnd.github+json",
      "Content-Type": "application/json",
      "X-GitHub-Api-Version": "2022-11-28",
    },
    body: JSON.stringify({ body, event }),
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  }).catch(() => null);
  if (!res?.ok) {
    return {
      status: "error",
      message: `GitHub review submit failed${res ? ` (HTTP ${res.status})` : ""}.`,
    };
  }
  const created = (await res.json().catch(() => ({}))) as {
    id?: number | string;
  };
  return { status: "sent", id: String(created.id ?? "review") };
}

/** Delete = move to Drive's trash (recoverable for 30 days; D16 spirit). */
export async function trashDriveFile(opts: {
  input: DriveTrashInput;
  accessToken: string;
  fetchImpl?: typeof fetch;
}): Promise<SendResult> {
  requireApprovedAction("driveTrashFile", opts.input);
  if (!/^[A-Za-z0-9_-]{5,}$/.test(opts.input.fileId)) {
    return { status: "error", message: "Invalid Drive file id." };
  }
  const url = `https://www.googleapis.com/drive/v3/files/${opts.input.fileId}`;
  assertApprovedSendRequest("PATCH", url);
  const res = await (opts.fetchImpl ?? fetch)(url, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${opts.accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ trashed: true }),
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  }).catch(() => null);
  if (!res?.ok) {
    return {
      status: "error",
      message: `Drive delete failed${res ? ` (HTTP ${res.status})` : ""}.`,
    };
  }
  return { status: "sent", id: opts.input.fileId };
}
