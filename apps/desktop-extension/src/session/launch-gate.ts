import type { AgentProcessPort } from "@codehaven/agent-core";
import type { LaunchApprovalPresentation } from "./launch-approval.ts";

/** Thrown when a person did not approve the command. Not an error condition — a decision. */
export class ApprovalDeniedError extends Error {
  constructor() {
    super("the launch was not approved");
    this.name = "ApprovalDeniedError";
  }
}

export type LaunchGateRefusal = { readonly ok: false; readonly reason: "approval_denied" };

/**
 * Wrap the only place a child can start.
 *
 * WHY A WRAPPER AND NOT A CHECK IN THE CALLER
 *
 * A check in the caller is a check that the next caller forgets. This port is the
 * single object through which `AgentProcessPort.launch` can happen, so wrapping it
 * makes "launched without asking" unrepresentable rather than merely checked — the
 * same argument `bridgeApprovalSchema` makes by keeping one copy of the command.
 *
 * The presentation is built from the launch itself, and the launch handed to the
 * inner port is built back out of that same presentation, so the command shown and
 * the command run are the same values by construction rather than by agreement.
 * The presentation is frozen and the forwarded arguments are a fresh copy, so a
 * dialog cannot edit the command it is asking about — the property does not depend
 * on `confirm` being well-behaved. Environment values are not in the presentation:
 * they are not what is being approved.
 */
export const createConfirmedProcessPort = (input: {
  readonly port: AgentProcessPort;
  readonly confirm: (presentation: LaunchApprovalPresentation) => Promise<boolean>;
}): {
  readonly port: AgentProcessPort;
  readonly lastRefusal: () => LaunchGateRefusal | undefined;
} => {
  let refusal: LaunchGateRefusal | undefined;
  return {
    lastRefusal: () => refusal,
    port: {
      launch: async (launch) => {
        const args = Object.freeze([...launch.args]);
        const presentation: LaunchApprovalPresentation = Object.freeze({
          executable: launch.executable,
          args,
          cwd: launch.cwd,
        });
        if (!(await input.confirm(presentation))) {
          refusal = { ok: false, reason: "approval_denied" };
          throw new ApprovalDeniedError();
        }
        refusal = undefined;
        return input.port.launch({
          executable: presentation.executable,
          args: [...presentation.args],
          cwd: presentation.cwd,
          env: launch.env,
        });
      },
    },
  };
};
