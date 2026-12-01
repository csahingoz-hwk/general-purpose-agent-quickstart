import { AsyncLocalStorage } from "node:async_hooks";
import { computeActionDigest } from "./digest";

/**
 * Proof that an `Approval` row was consumed for exactly this action. It
 * exists only inside the async scope the pipeline opens after a successful
 * `consume` (digest match, status approved → executed). Connector functions
 * that really send / delete (Gmail send, Calendar invitations, GitHub review
 * submit, Drive trash) call `requireApprovedAction` and refuse without it, so
 * even a bug that skips the wrapper cannot send.
 */
export type ApprovedActionProof = {
  approvalId: string;
  toolName: string;
  actionDigest: string;
};

const storage = new AsyncLocalStorage<ApprovedActionProof>();

export function runWithApprovedAction<T>(
  proof: ApprovedActionProof,
  fn: () => T
): T {
  return storage.run(Object.freeze({ ...proof }), fn);
}

export function currentApprovedAction(): ApprovedActionProof | null {
  return storage.getStore() ?? null;
}

export class ApprovalRequiredError extends Error {
  readonly code = "approval_required" as const;
  constructor(toolName: string) {
    super(
      `${toolName} needs an approved Approval whose digest matches this exact action.`
    );
  }
}

/** Throws unless the current scope holds a consumed approval for this input. */
export function requireApprovedAction(
  toolName: string,
  input: unknown
): ApprovedActionProof {
  const proof = currentApprovedAction();
  if (
    !proof ||
    proof.toolName !== toolName ||
    proof.actionDigest !== computeActionDigest(toolName, input)
  ) {
    throw new ApprovalRequiredError(toolName);
  }
  return proof;
}

export function isApprovedInScope(toolName: string, input: unknown): boolean {
  const proof = currentApprovedAction();
  return Boolean(
    proof &&
      proof.toolName === toolName &&
      proof.actionDigest === computeActionDigest(toolName, input)
  );
}
