import assert from "node:assert/strict";
import test from "node:test";
import type {
  AgentId,
  LaneId,
  MemoryActorRef,
  MemoryId,
  MemoryItem,
  MemoryScope,
  SystemActorId,
  UserId,
  WorkspaceId,
} from "@codehaven/contracts";
import { createDefaultMemoryPolicy } from "../src/policy.ts";

const WORKSPACE = "10000000-0000-4000-8000-000000000001" as WorkspaceId;
const USER_A = "10000000-0000-4000-8000-000000000002" as UserId;
const USER_B = "10000000-0000-4000-8000-000000000003" as UserId;
const AGENT = "10000000-0000-4000-8000-000000000004" as AgentId;
const SYSTEM = "10000000-0000-4000-8000-000000000005" as SystemActorId;
const LANE_A = "10000000-0000-4000-8000-000000000006" as LaneId;
const LANE_B = "10000000-0000-4000-8000-000000000007" as LaneId;
const CREATED_AT = "2026-10-22T10:00:00.000Z";

const userActor = (ownerUserId: UserId): MemoryActorRef => ({
  actorId: ownerUserId,
  kind: "user",
  ownerUserId,
});

const agentActor = (ownerUserId: UserId, laneId: LaneId): MemoryActorRef => ({
  actorId: AGENT,
  kind: "agent",
  ownerUserId,
  laneId,
});

const systemActor = (): MemoryActorRef => ({
  actorId: SYSTEM,
  kind: "system",
});

const sharedItem = (author: MemoryActorRef): MemoryItem => ({
  id: "30000000-0000-4000-8000-000000000001" as MemoryId,
  schemaVersion: 1,
  workspaceId: WORKSPACE,
  scope: "workspace_shared",
  kind: "fact",
  statement: "the workspace lints with biome",
  status: "approved",
  confidence: 0.9,
  author,
  sourceRefs: [],
  anchors: [],
  createdAt: CREATED_AT,
  updatedAt: CREATED_AT,
});

const sessionItem = (author: MemoryActorRef): MemoryItem => ({
  ...sharedItem(author),
  id: "30000000-0000-4000-8000-000000000002" as MemoryId,
  scope: "session_shared",
  sessionId: "10000000-0000-4000-8000-000000000008" as MemoryItem["sessionId"],
});

const privateItem = (author: MemoryActorRef): MemoryItem => ({
  id: "30000000-0000-4000-8000-000000000003" as MemoryId,
  schemaVersion: 1,
  scope: "user_private",
  kind: "preference",
  statement: "the user prefers tabs over spaces",
  status: "approved",
  confidence: 1,
  author,
  sourceRefs: [],
  anchors: [],
  createdAt: CREATED_AT,
  updatedAt: CREATED_AT,
});

const agentPrivateItem = (author: MemoryActorRef): MemoryItem => ({
  id: "30000000-0000-4000-8000-000000000004" as MemoryId,
  schemaVersion: 1,
  scope: "agent_private",
  kind: "lesson",
  statement: "the lane retries the flaky test",
  status: "approved",
  confidence: 0.7,
  author,
  sourceRefs: [],
  anchors: [],
  createdAt: CREATED_AT,
  updatedAt: CREATED_AT,
});

test("an agent may propose workspace memory", () => {
  const policy = createDefaultMemoryPolicy();
  assert.equal(policy.canPropose(agentActor(USER_A, LANE_A), "workspace_shared"), true);
  assert.equal(policy.canPropose(agentActor(USER_A, LANE_A), "session_shared"), true);
  assert.equal(policy.canPropose(userActor(USER_A), "workspace_shared"), true);
});

test("an agent may not approve shared memory", () => {
  const policy = createDefaultMemoryPolicy();
  assert.equal(policy.canApprove(agentActor(USER_A, LANE_A), sharedItem(userActor(USER_A))), false);
});

test("an agent may not archive shared memory", () => {
  const policy = createDefaultMemoryPolicy();
  assert.equal(policy.canArchive(agentActor(USER_A, LANE_A), sharedItem(userActor(USER_A))), false);
});

test("a user may approve shared memory", () => {
  const policy = createDefaultMemoryPolicy();
  assert.equal(policy.canApprove(userActor(USER_A), sharedItem(userActor(USER_A))), true);
  assert.equal(policy.canArchive(userActor(USER_A), sharedItem(userActor(USER_A))), true);
});

test("a system actor may approve shared memory", () => {
  const policy = createDefaultMemoryPolicy();
  assert.equal(policy.canApprove(systemActor(), sharedItem(systemActor())), true);
  assert.equal(policy.canArchive(systemActor(), sharedItem(systemActor())), true);
});

test("a user reads their own private memory", () => {
  const policy = createDefaultMemoryPolicy();
  assert.equal(policy.canRead(userActor(USER_A), privateItem(userActor(USER_A))), true);
});

test("a user does not read another user's private memory", () => {
  const policy = createDefaultMemoryPolicy();
  assert.equal(policy.canRead(userActor(USER_B), privateItem(userActor(USER_A))), false);
});

test("an agent reads only the private memory of its own lane", () => {
  const policy = createDefaultMemoryPolicy();
  const item = agentPrivateItem(agentActor(USER_A, LANE_A));
  assert.equal(policy.canRead(agentActor(USER_A, LANE_A), item), true);
  assert.equal(policy.canRead(agentActor(USER_A, LANE_B), item), false);
  assert.equal(policy.canRead(userActor(USER_A), item), false);
});

test("a workspace member reads shared memory", () => {
  const policy = createDefaultMemoryPolicy();
  const item = sharedItem(userActor(USER_A));
  assert.equal(policy.canRead(userActor(USER_B), item), true);
  assert.equal(policy.canRead(agentActor(USER_A, LANE_A), item), true);
  assert.equal(policy.canRead(userActor(USER_B), sessionItem(userActor(USER_A))), true);
});

test("an owner-restricted policy reads only that owner's private memory", () => {
  const policy = createDefaultMemoryPolicy({ ownerUserId: USER_A });
  assert.equal(policy.canRead(userActor(USER_A), privateItem(userActor(USER_A))), true);
  assert.equal(policy.canRead(userActor(USER_B), privateItem(userActor(USER_A))), false);
});

test("an agent may propose a private scope for its own lane", () => {
  const policy = createDefaultMemoryPolicy();
  const scope: MemoryScope = "agent_private";
  assert.equal(policy.canPropose(agentActor(USER_A, LANE_A), scope), true);
});
