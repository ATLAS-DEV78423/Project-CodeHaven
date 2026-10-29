/** The complete launch description accepted by the provider-neutral port. */
export type AgentProcessLaunch = {
  readonly executable: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
};

/** The interactive line-oriented process surface an adapter needs. */
export type AgentProcess = {
  readonly stdout: AsyncIterable<string>;
  readonly writeLine: (line: string) => Promise<void>;
  /** Close the child's stdin. Closing an already-closed pipe is not an error. */
  readonly endInput: () => Promise<void>;
  readonly wait: () => Promise<{
    readonly exitCode: number | null;
    readonly signal: string | null;
  }>;
  readonly stop: () => Promise<{
    readonly exitCode: number | null;
    readonly signal: string | null;
  }>;
};

/** A bridge-owned implementation is supplied by a later integration task. */
export type AgentProcessPort = {
  readonly launch: (input: AgentProcessLaunch) => Promise<AgentProcess>;
};
