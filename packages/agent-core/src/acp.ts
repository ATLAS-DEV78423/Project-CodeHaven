import type { AgentProcess } from "./process.ts";

type JsonRpcId = number;
type JsonRpcResponse = {
  readonly jsonrpc?: unknown;
  readonly id?: unknown;
  readonly result?: unknown;
  readonly error?: unknown;
};

export type AcpNotification = {
  readonly method: string;
  readonly params: unknown;
};

export type AcpClient = {
  readonly request: (method: string, params: unknown) => Promise<unknown>;
  /**
   * Send a JSON-RPC notification: no id, no answer.
   *
   * `session/cancel` is a notification in ACP — it is acknowledged by the
   * `session/prompt` request settling, not by a reply of its own.
   */
  readonly notify: (method: string, params: unknown) => Promise<void>;
  readonly notifications: AsyncIterable<AcpNotification>;
  readonly close: () => void;
};

type Pending = {
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: Error) => void;
};

type NotificationQueue = {
  readonly push: (notification: AcpNotification) => void;
  readonly close: () => void;
  readonly events: AsyncIterable<AcpNotification>;
};

const createNotificationQueue = (): NotificationQueue => {
  const buffer: AcpNotification[] = [];
  const waiters: Array<(result: IteratorResult<AcpNotification>) => void> = [];
  let closed = false;

  const close = (): void => {
    if (closed) return;
    closed = true;
    while (waiters.length > 0) {
      waiters.shift()?.({ value: undefined, done: true });
    }
  };

  return {
    push: (notification) => {
      if (closed) return;
      const waiter = waiters.shift();
      if (waiter) waiter({ value: notification, done: false });
      else buffer.push(notification);
    },
    close,
    events: {
      [Symbol.asyncIterator]: () => ({
        next: async (): Promise<IteratorResult<AcpNotification>> => {
          const value = buffer.shift();
          if (value !== undefined) return { value, done: false };
          if (closed) return { value: undefined, done: true };
          return new Promise((resolve) => waiters.push(resolve));
        },
      }),
    },
  };
};

const disconnected = (): Error => new Error("ACP transport disconnected");

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/**
 * JSON-RPC 2.0 over ACP's one-JSON-value-per-line transport.
 *
 * This client deliberately exposes only correlated results and notifications.
 * The adapter is responsible for turning those provider values into normalized
 * events; raw frames never leave this module.
 */
export const createAcpClient = (process: AgentProcess): AcpClient => {
  const pending = new Map<JsonRpcId, Pending>();
  const notifications = createNotificationQueue();
  let nextId = 1;
  let closed = false;
  let remainder = "";

  const close = (): void => {
    if (closed) return;
    closed = true;
    const error = disconnected();
    for (const entry of pending.values()) entry.reject(error);
    pending.clear();
    notifications.close();
  };

  const handleLine = (line: string): void => {
    if (line.trim() === "") return;
    let value: unknown;
    try {
      value = JSON.parse(line) as unknown;
    } catch {
      close();
      return;
    }
    if (!isRecord(value)) return;

    const id = value.id;
    if (typeof id === "number") {
      const response = value as JsonRpcResponse;
      const entry = pending.get(id);
      if (!entry) return;
      pending.delete(id);
      if ("error" in response) {
        entry.reject(new Error("ACP request failed"));
      } else {
        entry.resolve(response.result);
      }
      return;
    }

    if (typeof value.method === "string") {
      notifications.push({ method: value.method, params: value.params });
    }
  };

  const read = async (): Promise<void> => {
    try {
      for await (const chunk of process.stdout) {
        remainder += chunk;
        let newline = remainder.indexOf("\n");
        while (newline >= 0) {
          const line = remainder.slice(0, newline).replace(/\r$/, "");
          remainder = remainder.slice(newline + 1);
          handleLine(line);
          if (closed) return;
          newline = remainder.indexOf("\n");
        }
      }
      if (remainder.trim() !== "") handleLine(remainder);
      close();
    } catch {
      close();
    }
  };

  void read();
  void process.wait().then(close, close);

  return {
    request: async (method, params) => {
      if (closed) throw disconnected();
      const id = nextId;
      nextId += 1;
      const result = new Promise<unknown>((resolve, reject) => {
        pending.set(id, { resolve, reject });
      });
      try {
        await process.writeLine(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
      } catch {
        pending.delete(id);
        close();
        throw disconnected();
      }
      return result;
    },
    notify: async (method, params) => {
      if (closed) throw disconnected();
      try {
        await process.writeLine(JSON.stringify({ jsonrpc: "2.0", method, params }));
      } catch {
        close();
        throw disconnected();
      }
    },
    notifications: notifications.events,
    close,
  };
};
