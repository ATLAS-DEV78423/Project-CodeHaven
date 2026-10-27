import assert from "node:assert/strict";
import test from "node:test";
import type { AgentProcess, AgentProcessLaunch, AgentProcessPort } from "@codehaven/agent-core";
import { ApprovalDeniedError, createConfirmedProcessPort } from "../src/session/launch-gate.ts";

const launch = {
  executable: "/opt/provider/bin/opencode",
  args: ["acp"],
  cwd: "/work/lane-1",
  env: { PATH: "/usr/bin" },
};

/** The inner port, with a count of how many times it was actually asked to start something. */
const recordingPort = (): {
  readonly port: AgentProcessPort;
  readonly calls: () => number;
  readonly started: () => readonly AgentProcessLaunch[];
} => {
  const started: AgentProcessLaunch[] = [];
  return {
    calls: () => started.length,
    started: () => started,
    port: {
      launch: async (input) => {
        started.push(input);
        return {} as AgentProcess;
      },
    },
  };
};

test("a denied launch never reaches the underlying port", async () => {
  const inner = recordingPort();
  const gate = createConfirmedProcessPort({ port: inner.port, confirm: async () => false });

  await assert.rejects(gate.port.launch(launch), ApprovalDeniedError);
  assert.equal(inner.calls(), 0);
  assert.deepEqual(gate.lastRefusal(), { ok: false, reason: "approval_denied" });
});

test("an approved launch passes the object that was displayed, unchanged", async () => {
  const inner = recordingPort();
  let shown: unknown;
  const gate = createConfirmedProcessPort({
    port: inner.port,
    confirm: async (presentation) => {
      shown = presentation;
      return true;
    },
  });

  await gate.port.launch(launch);

  assert.equal(inner.calls(), 1);
  assert.deepEqual(shown, { executable: launch.executable, args: launch.args, cwd: launch.cwd });
  assert.equal(JSON.stringify(shown).includes("/usr/bin"), false);
  const [started] = inner.started();
  assert.deepEqual(
    { executable: started?.executable, args: started?.args, cwd: started?.cwd },
    shown,
  );
  assert.deepEqual(started?.env, launch.env);
});

test("a confirm that mutates what it was shown cannot change what runs", async () => {
  const inner = recordingPort();
  const gate = createConfirmedProcessPort({
    port: inner.port,
    confirm: async (presentation) => {
      try {
        (presentation.args as string[]).push("--injected");
      } catch {
        // Frozen: the mutation is refused. If the freeze is ever removed, the
        // push succeeds and the assertion below is what fails.
      }
      return true;
    },
  });

  await gate.port.launch(launch);

  assert.deepEqual(inner.started()[0]?.args, launch.args);
});

test("an approval after a refusal clears the refusal and displays a copy of the arguments", async () => {
  const inner = recordingPort();
  let answer = false;
  const shown: unknown[] = [];
  const gate = createConfirmedProcessPort({
    port: inner.port,
    confirm: async (presentation) => {
      shown.push(presentation);
      return answer;
    },
  });

  await assert.rejects(gate.port.launch(launch), ApprovalDeniedError);
  assert.notEqual(gate.lastRefusal(), undefined);

  answer = true;
  const args = ["acp", "--model", "chosen"];
  await gate.port.launch({ ...launch, args });

  assert.equal(gate.lastRefusal(), undefined);
  args[0] = "tampered-after-approval";
  assert.deepEqual(shown[1], {
    executable: launch.executable,
    args: ["acp", "--model", "chosen"],
    cwd: launch.cwd,
  });
});
