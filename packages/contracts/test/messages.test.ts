import assert from "node:assert/strict";
import test from "node:test";
import {
  laneCapabilityResultSchema,
  laneCapabilitySchema,
  MESSAGE_BODY_MAX_LENGTH,
  MESSAGE_PAGE_LIMIT,
  MESSAGE_RECEIPT_LIMIT,
  MESSAGE_TTL_MS,
  messageBodySchema,
  messageListQuerySchema,
  messageListResultSchema,
  messageReceiptPayloadSchema,
  messageReceiptResultSchema,
  messageSchema,
  messageSendPayloadSchema,
  messageSendResultSchema,
  messageSignalSchema,
  messageStatusSchema,
} from "../src/messages.ts";

const LANE = "3f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";
const OTHER_LANE = "9c2f4b71-0a1e-4d2b-8f3a-51c7d9e0a2b3";
const SESSION = "6b2d4c1e-9a70-4c1e-8f3a-3f1c1a520d55";
const WORKSPACE = "11111111-2222-4333-8444-555555555555";
const USER = "99999999-8888-4777-8666-555555555555";
const MESSAGE = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const AT = "2026-11-06T09:00:00.000Z";

const SENDER = { kind: "lane", laneId: LANE };
const RECIPIENT = { kind: "lane", laneId: OTHER_LANE };

const MESSAGE_ROW = {
  messageId: MESSAGE,
  workspaceId: WORKSPACE,
  sessionId: SESSION,
  from: SENDER,
  to: RECIPIENT,
  body: "the review is on the branch",
  status: "pending",
  createdAt: AT,
  expiresAt: "2026-11-07T09:00:00.000Z",
  idempotencyKey: "send-1",
};

test("a message body is prose, not a payload", () => {
  assert.equal(messageBodySchema.parse("hello").length, 5);
  assert.equal(messageBodySchema.safeParse("").success, false);
  assert.equal(messageBodySchema.safeParse("a".repeat(MESSAGE_BODY_MAX_LENGTH)).success, true);
  assert.equal(
    messageBodySchema.safeParse("a".repeat(MESSAGE_BODY_MAX_LENGTH + 1)).success,
    false,
  );
});

test("a sender is a lane or a person, and a recipient is a lane, a session or a person", () => {
  assert.equal(messageSchema.shape.from.safeParse(SENDER).success, true);
  assert.equal(messageSchema.shape.from.safeParse({ kind: "human", userId: USER }).success, true);
  assert.equal(messageSchema.shape.from.safeParse({ kind: "lane", laneId: LANE, extra: 1 }).success, false);
  assert.equal(messageSchema.shape.to.safeParse({ kind: "session", sessionId: SESSION }).success, true);
  assert.equal(messageSchema.shape.to.safeParse({ kind: "human" }).success, true);
  assert.equal(messageSchema.shape.to.safeParse({ kind: "human", userId: USER }).success, false);
});

test("a message carries the body, and only the contract says so", () => {
  assert.equal(messageSchema.parse(MESSAGE_ROW).body, "the review is on the branch");
});

test("the status is one of four known states", () => {
  for (const status of ["pending", "delivered", "consumed", "expired"]) {
    assert.equal(messageStatusSchema.safeParse(status).success, true);
  }
  assert.equal(messageStatusSchema.safeParse("read").success, false);
});

test("a message is a strict object: an unknown field is a contract error", () => {
  assert.equal(messageSchema.safeParse({ ...MESSAGE_ROW, workspace: WORKSPACE }).success, false);
});

test("the idempotency key is required, because a doubled send is visible to a reader", () => {
  const { idempotencyKey: _key, ...withoutKey } = MESSAGE_ROW;
  assert.equal(messageSchema.safeParse(withoutKey).success, false);
  assert.equal(messageSchema.safeParse({ ...MESSAGE_ROW, idempotencyKey: "" }).success, false);
});

test("a send payload names the recipient, the body and the key", () => {
  assert.equal(
    messageSendPayloadSchema.safeParse({
      body: "hello",
      to: RECIPIENT,
      idempotencyKey: "send-1",
    }).success,
    true,
  );
  assert.equal(
    messageSendPayloadSchema.safeParse({ body: "hello", to: RECIPIENT }).success,
    false,
  );
});

test("a send result says whether it wrote anything new", () => {
  assert.equal(
    messageSendResultSchema.safeParse({ message: MESSAGE_ROW, deduplicated: true }).success,
    true,
  );
  assert.equal(
    messageSendResultSchema.safeParse({ message: MESSAGE_ROW }).success,
    false,
  );
});

test("a list answers at most one page", () => {
  assert.equal(messageListQuerySchema.safeParse({ limit: 1 }).success, true);
  assert.equal(messageListQuerySchema.safeParse({ limit: 0 }).success, false);
  assert.equal(messageListQuerySchema.safeParse({ limit: MESSAGE_PAGE_LIMIT + 1 }).success, false);
  assert.equal(messageListQuerySchema.safeParse({ limit: 1.5 }).success, false);
  assert.equal(messageListQuerySchema.safeParse({ laneId: LANE }).success, true);
  assert.equal(messageListQuerySchema.safeParse({ sessionId: SESSION }).success, true);
  assert.equal(messageListQuerySchema.safeParse({ unknown: "x" }).success, false);
  assert.equal(
    messageListResultSchema.safeParse({
      messages: Array.from({ length: MESSAGE_PAGE_LIMIT + 1 }, () => MESSAGE_ROW),
    }).success,
    false,
  );
});

test("a receipt names exact ids and moves a message forward", () => {
  assert.equal(
    messageReceiptPayloadSchema.safeParse({
      messageIds: [MESSAGE],
      state: "delivered",
    }).success,
    true,
  );
  assert.equal(
    messageReceiptPayloadSchema.safeParse({ messageIds: [MESSAGE], state: "pending" }).success,
    false,
  );
  assert.equal(messageReceiptPayloadSchema.safeParse({ messageIds: [], state: "delivered" }).success, false);
  assert.equal(
    messageReceiptPayloadSchema.safeParse({
      messageIds: Array.from({ length: MESSAGE_RECEIPT_LIMIT + 1 }, () => MESSAGE),
      state: "consumed",
    }).success,
    false,
  );
});

test("a receipt result carries the messages it moved", () => {
  assert.equal(
    messageReceiptResultSchema.safeParse({ messages: [MESSAGE_ROW] }).success,
    true,
  );
});

test("the live signal carries ids and states, and never the body", () => {
  const signal = messageSignalSchema.parse({
    messageId: MESSAGE,
    sessionId: SESSION,
    from: SENDER,
    to: RECIPIENT,
    status: "pending",
    createdAt: AT,
  });
  assert.equal(Object.hasOwn(signal, "body"), false);
  assert.equal(messageSignalSchema.safeParse({ ...signal, body: "hello" }).success, false);
});

test("a lane capability names one lane, one workspace, and an expiry", () => {
  assert.equal(
    laneCapabilitySchema.safeParse({
      token: "signed",
      laneId: LANE,
      workspaceId: WORKSPACE,
      expiresAt: "2026-11-06T10:00:00.000Z",
    }).success,
    true,
  );
  assert.equal(laneCapabilitySchema.safeParse({ token: "", laneId: LANE, workspaceId: WORKSPACE }).success, false);
  assert.equal(
    laneCapabilityResultSchema.safeParse({
      capability: {
        token: "signed",
        laneId: LANE,
        workspaceId: WORKSPACE,
        expiresAt: "2026-11-06T10:00:00.000Z",
      },
    }).success,
    true,
  );
});

test("a message lives for a day", () => {
  assert.equal(MESSAGE_TTL_MS, 24 * 60 * 60 * 1000);
});
