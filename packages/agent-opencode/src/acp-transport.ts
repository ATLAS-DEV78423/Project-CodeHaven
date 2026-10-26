/// <reference types="node" />

/**
 * The ACP wire: newline-delimited JSON-RPC 2.0 over two injected streams.
 *
 * Nothing here spawns a process. The transport is given the child's stdin and
 * stdout and knows nothing about how they were made, so it can be tested
 * against a pair of `PassThrough`s and reused by whatever launches the agent.
 *
 * A frame's contents never appear in an error message: a raw frame can carry
 * repository content, and a rejected frame must not end up in a log. The one
 * exception is a JSON-RPC error's own `message`, which the peer wrote to be read.
 */

export type AcpNotification = { readonly method: string; readonly params: unknown };

export type AcpStreams = {
  readonly input: NodeJS.WritableStream;
  readonly output: NodeJS.ReadableStream;
};

export type AcpTransport = {
  request(method: string, params: unknown): Promise<unknown>;
  notify(method: string, params: unknown): void;
  onNotification(handler: (notification: AcpNotification) => void): void;
  onClose(handler: () => void): void;
  close(): void;
};

/** A frame past this is not buffered: the transport closes instead of growing. */
export const ACP_MAX_FRAME_BYTES = 1_048_576;

const CLOSED_MESSAGE = "the ACP transport closed";

type Pending = {
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: Error) => void;
};

const errorFromFrame = (error: unknown): Error => {
  if (typeof error === "object" && error !== null) {
    const record = error as Record<string, unknown>;
    const message = record.message;
    if (typeof message === "string") {
      const code = record.code;
      return new Error(typeof code === "number" ? `${message} (code ${code})` : message);
    }
  }
  return new Error("the ACP peer returned an error");
};

export function createAcpTransport(streams: AcpStreams): AcpTransport {
  const pending = new Map<number, Pending>();
  const notificationHandlers: ((notification: AcpNotification) => void)[] = [];
  const closeHandlers: (() => void)[] = [];
  let nextId = 1;
  let buffered = "";
  let closed = false;

  const close = () => {
    if (closed) {
      return;
    }
    closed = true;
    buffered = "";
    for (const entry of pending.values()) {
      entry.reject(new Error(CLOSED_MESSAGE));
    }
    pending.clear();
    for (const handler of closeHandlers) {
      handler();
    }
  };

  const dispatch = (line: string) => {
    let frame: unknown;
    try {
      frame = JSON.parse(line);
    } catch {
      // A frame that is not JSON is dropped without echoing it: it may be content.
      return;
    }
    if (typeof frame !== "object" || frame === null) {
      return;
    }
    const record = frame as Record<string, unknown>;
    const id = record.id;

    if (typeof id === "number") {
      const entry = pending.get(id);
      if (entry === undefined) {
        return;
      }
      pending.delete(id);
      const error = record.error;
      if (error === undefined) {
        entry.resolve(record.result);
      } else {
        entry.reject(errorFromFrame(error));
      }
      return;
    }

    const method = record.method;
    if (id === undefined && typeof method === "string") {
      const notification: AcpNotification = { method, params: record.params };
      for (const handler of notificationHandlers) {
        handler(notification);
      }
    }
  };

  streams.output.on("data", (chunk: Buffer | string) => {
    if (closed) {
      return;
    }
    buffered += typeof chunk === "string" ? chunk : chunk.toString("utf8");

    let index = buffered.indexOf("\n");
    while (index !== -1) {
      const line = buffered.slice(0, index);
      buffered = buffered.slice(index + 1);
      if (line.length > 0) {
        dispatch(line);
      }
      index = buffered.indexOf("\n");
    }

    // Measured in code units, so a multi-byte frame is stopped slightly late.
    // The cap is here to stop unbounded growth, not to police a byte count.
    if (buffered.length > ACP_MAX_FRAME_BYTES) {
      close();
    }
  });

  streams.output.on("end", close);
  streams.output.on("close", close);
  streams.output.on("error", close);

  return {
    request(method, params) {
      if (closed) {
        return Promise.reject(new Error(CLOSED_MESSAGE));
      }
      const id = nextId;
      nextId += 1;
      return new Promise<unknown>((resolve, reject) => {
        // Registered before the write, so a fast reply cannot arrive unmatched.
        pending.set(id, { resolve, reject });
        streams.input.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      });
    },

    notify(method, params) {
      if (closed) {
        throw new Error(CLOSED_MESSAGE);
      }
      streams.input.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`);
    },

    onNotification(handler) {
      notificationHandlers.push(handler);
    },

    onClose(handler) {
      closeHandlers.push(handler);
    },

    close,
  };
}
