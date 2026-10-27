import assert from "node:assert/strict";
import test from "node:test";
import {
  approveLaunch,
  denyLaunch,
  type LaunchApprovalBridge,
  type LaunchApprovalRequest,
  presentLaunchApproval,
} from "../src/session/launch-approval.ts";

const request: LaunchApprovalRequest = {
  workspaceId: "workspace-1",
  executable: "/opt/provider/bin/agent",
  args: ["run", "--task", "a value; never shell-join this"],
  cwd: "/workspace/project",
  env: { PATH: "PRIVATE_ENV_VALUE" },
};

test("approval presentation preserves executable, ordered args, and cwd without environment values", () => {
  const presentation = presentLaunchApproval(request);

  assert.equal(presentation.executable, request.executable);
  assert.deepEqual(presentation.args, request.args);
  assert.equal(presentation.cwd, request.cwd);
  assert.equal("env" in presentation, false);
  assert.equal(JSON.stringify(presentation).includes("PRIVATE_ENV_VALUE"), false);
  assert.equal(JSON.stringify(presentation).includes("/opt/provider/bin/agent run"), false);
});

test("denial is a pure decision and makes no bridge call", async () => {
  let calls = 0;
  const bridge: LaunchApprovalBridge = {
    launchProcess: async () => {
      calls += 1;
      return { processId: "unexpected" };
    },
  };

  const result = denyLaunch(presentLaunchApproval(request));
  assert.deepEqual(result, { status: "denied" });
  assert.equal(calls, 0);
  assert.equal(bridge.launchProcess, bridge.launchProcess);
});

test("acceptance passes the exact structured command to the bridge seam", async () => {
  const calls: unknown[] = [];
  const bridge: LaunchApprovalBridge = {
    launchProcess: async (input) => {
      calls.push(input);
      return { processId: "started" };
    },
  };
  const presentation = presentLaunchApproval(request);

  await approveLaunch(presentation, request, bridge);

  assert.deepEqual(calls, [
    {
      workspaceId: request.workspaceId,
      executable: request.executable,
      args: request.args,
      cwd: request.cwd,
      env: request.env,
    },
  ]);
});
