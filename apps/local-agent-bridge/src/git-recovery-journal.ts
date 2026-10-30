import { randomUUID } from "node:crypto";
import { chmod, mkdir, open, readdir, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import {
  type GitCommit,
  type GitResultCode,
  type LaneId,
  parseContract,
  type RecoveryJournalRecord,
  recoveryJournalRecordSchema,
  type SessionId,
  type WorkspaceId,
} from "@codehaven/contracts";

type JournalInput = Omit<RecoveryJournalRecord, "journalId" | "recordedAt"> & {
  journalId?: string;
};

/** A local-only, metadata-only record of an operation that needs recovery. */
export class GitRecoveryJournal {
  readonly #directory: string;

  constructor(directory: string) {
    this.#directory = path.resolve(directory);
  }

  async record(input: JournalInput): Promise<RecoveryJournalRecord> {
    const record = parseContract(recoveryJournalRecordSchema, {
      ...input,
      journalId: input.journalId ?? randomUUID(),
      recordedAt: new Date().toISOString(),
    });
    await mkdir(this.#directory, { recursive: true, mode: 0o700 });
    await chmod(this.#directory, 0o700);
    const destination = path.join(this.#directory, `${record.journalId}.json`);
    const temporary = path.join(this.#directory, `.${record.journalId}.${randomUUID()}.tmp`);
    const handle = await open(temporary, "wx", 0o600);
    try {
      await handle.writeFile(`${JSON.stringify(record)}\n`, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await chmod(temporary, 0o600);
    await rename(temporary, destination);
    return record;
  }

  async list(): Promise<RecoveryJournalRecord[]> {
    let names: string[];
    try {
      names = await readdir(this.#directory);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return [];
      }
      throw error;
    }
    const records: RecoveryJournalRecord[] = [];
    for (const name of names.sort()) {
      if (!name.endsWith(".json")) continue;
      const value: unknown = JSON.parse(await readFile(path.join(this.#directory, name), "utf8"));
      records.push(parseContract(recoveryJournalRecordSchema, value));
    }
    return records;
  }

  /**
   * The apply record for this snapshot into this lane, if one was written.
   *
   * An apply that died between `merge --no-commit` and its result left the
   * target worktree mid-merge and a record saying so. Reading it back is how a
   * later process distinguishes "this lane is conflicted" from "this lane is
   * dirty for an unrelated reason" without inspecting source.
   */
  async findApply(input: {
    readonly workspaceId: WorkspaceId;
    readonly sessionId: SessionId;
    readonly targetLaneId: LaneId;
    readonly snapshotCommit: GitCommit;
  }): Promise<RecoveryJournalRecord | undefined> {
    let found: RecoveryJournalRecord | undefined;
    // Reading through `list()` keeps one directory and one file format: a
    // separate lookup index would be a second thing that can disagree with the
    // records themselves after a crash between the two writes.
    for (const record of await this.list()) {
      if (record.stage !== "apply_merge") continue;
      if (record.workspaceId !== input.workspaceId) continue;
      if (record.sessionId !== input.sessionId) continue;
      if (record.targetLaneId !== input.targetLaneId) continue;
      if (record.snapshotCommit !== input.snapshotCommit) continue;
      // The newest record wins: an earlier one for the same target may already
      // have been resolved by a person, and the caller needs the state now.
      if (found === undefined || record.recordedAt >= found.recordedAt) found = record;
    }
    return found;
  }

  /** The result code used when an operation cannot establish its final state. */
  static readonly recoveryResultCode: GitResultCode = "recovery_required";

  async remove(record: RecoveryJournalRecord): Promise<void> {
    await rm(path.join(this.#directory, `${record.journalId}.json`), { force: true });
  }
}
