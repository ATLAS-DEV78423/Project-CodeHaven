import type { BridgeApproval } from "@codehaven/contracts";

/** The structured command a person sees before a local process is started. */
export type LaunchApprovalCommand = {
  readonly executable: BridgeApproval["executable"];
  readonly args: readonly BridgeApproval["args"][number][];
  readonly cwd: BridgeApproval["cwd"];
};

export interface LaunchApprovalPresentation extends LaunchApprovalCommand {
  readonly args: readonly string[];
}

/** The local launch request; environment values are deliberately not presentable. */
export interface LaunchApprovalRequest extends LaunchApprovalPresentation {
  readonly workspaceId: string;
  readonly env: Readonly<Record<string, string>>;
}

/** The bridge seam accepts the same structured input as the display, plus launch context. */
export interface LaunchApprovalBridge {
  readonly launchProcess: (input: LaunchApprovalRequest) => Promise<unknown>;
}

export type LaunchApprovalDecision = { readonly status: "denied" };

const validCommand = (request: LaunchApprovalRequest): void => {
  if (
    request.executable.length === 0 ||
    request.cwd.length === 0 ||
    request.args.some((argument) => typeof argument !== "string")
  ) {
    throw new Error("invalid launch command");
  }
};

/** Build the exact structured values to display; never flatten argv or include env. */
export const presentLaunchApproval = (
  request: LaunchApprovalRequest,
): LaunchApprovalPresentation => {
  validCommand(request);
  return {
    executable: request.executable,
    args: [...request.args],
    cwd: request.cwd,
  };
};

/**
 * The button the person clicks to approve.
 *
 * The host renders this label and `isApprovedChoice` compares against it, so the
 * two must be one value: renaming the button without renaming this would turn
 * every approval into a denial.
 */
export const APPROVAL_CHOICE_LABEL = "Run";

/**
 * The only answer that launches anything.
 *
 * Everything else — a dismissed dialog, a cancel, a button some future version
 * of the editor adds — is a denial. Stated once, as a function, because it is
 * the single line that decides whether a child process starts.
 */
export const isApprovedChoice = (choice: string | undefined): boolean =>
  choice === APPROVAL_CHOICE_LABEL;

/** Denial is intentionally pure: it has no bridge dependency and cannot launch. */
export const denyLaunch = (_approval: LaunchApprovalPresentation): LaunchApprovalDecision => ({
  status: "denied",
});

/** Approval sends the exact displayed command as an argument array to the bridge seam. */
export const approveLaunch = async <T extends LaunchApprovalPresentation>(
  approval: T,
  request: LaunchApprovalRequest,
  bridge: LaunchApprovalBridge,
): Promise<unknown> => {
  if (
    approval.executable !== request.executable ||
    approval.cwd !== request.cwd ||
    approval.args.length !== request.args.length ||
    approval.args.some((argument, index) => argument !== request.args[index])
  ) {
    throw new Error("launch approval does not match the requested command");
  }
  return bridge.launchProcess({
    workspaceId: request.workspaceId,
    executable: approval.executable,
    args: [...approval.args],
    cwd: approval.cwd,
    env: request.env,
  });
};
