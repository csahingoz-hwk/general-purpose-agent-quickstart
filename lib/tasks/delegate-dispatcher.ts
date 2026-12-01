import "server-only";
import type { DelegatedTaskDispatcher } from "@/lib/ai/tools/delegate-task";
import { dispatchTask } from "./executor-runtime";

/** Production dispatcher for `delegateTask` / approvals: hand the task to the executor. */
export const productionDelegatedTaskDispatcher: DelegatedTaskDispatcher =
  async ({ task }) => {
    const dispatched = await dispatchTask(task);
    return { task, mode: dispatched.mode };
  };
