import {
  type CommentAnchor,
  type CommentAnchorState,
  type CommentId,
  commentAnchorSchema,
  commentBodySchema,
  commentIdSchema,
  type PlanStepId,
  planStepIdSchema,
  type SessionId,
  sessionIdSchema,
} from "@codehaven/contracts";
import { allowedFor, type ServiceActor } from "./authorization.ts";
import type {
  ActivityPort,
  CommentPort,
  MembershipPort,
  PlanPort,
  RepositoryLinkPort,
  SessionPort,
  StoredComment,
} from "./ports.ts";

/**
 * The comment service: remarks anchored to a step, an event, or a path.
 *
 * WHAT THIS FILE EXISTS TO DECIDE
 *
 * 1. **A comment never re-targets itself.** The anchor is written once, with the
 *    version the author was looking at, and never updated. What changes is the
 *    DERIVED state: `anchored` while the target is still what it was,
 *    `outdated` once it has moved, `orphaned` when it is gone. That is the
 *    difference between "this step is wrong" and "this step was wrong three
 *    versions ago", and it is the whole reason the anchor carries a version.
 *
 * 2. **The state is computed on read, never stored.** A stored state would be
 *    wrong the moment the target moved — which is precisely the event a comment
 *    has to survive. Migration 0011 records the same decision from the schema's
 *    side.
 *
 * 3. **An anchor is validated against the session it is written in.** A plan
 *    step from another session is `not_found`, not a comment that points
 *    across a boundary the caller cannot see. The activity anchor is checked the
 *    same way when the event belongs to a session.
 *
 * WHY RESOLVING USES `comment.create`
 *
 * The action matrix has `comment.create` (owner, editor, commenter) and
 * `comment.read` (everyone). Settling a remark is a write, so a viewer must not
 * do it — but there is no `comment.resolve` action, and inventing one would
 * widen a closed vocabulary for a distinction the matrix already draws. Any
 * non-viewer may resolve any comment in the session: a review thread is settled
 * by whoever is doing the review, not only by its author.
 *
 * WHAT A CLOSED SESSION DOES NOT REFUSE
 *
 * Comments are allowed after a session ends. Ending a session stops new plan
 * work; a remark about what was done is exactly what a review needs, and
 * refusing it would make the last thing anybody wants to say the one thing the
 * product will not record.
 */

export type CommentRejection =
  | "forbidden"
  | "not_found"
  | "invalid"
  /** The comment id is already taken. The id is server-minted, so this is a bug. */
  | "already_exists";

export type CommentOutcome<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: CommentRejection };

/** One comment as the API returns it: the stored record plus its derived state. */
export type CommentView = {
  readonly comment: StoredComment;
  readonly anchorState: CommentAnchorState;
};

export type CommentRef = ServiceActor & { readonly sessionId: SessionId };

export type CreateCommentInput = CommentRef & {
  readonly commentId: CommentId;
  readonly body: string;
  /** Validated here, never trusted: the anchor decides what the comment is about. */
  readonly anchor: unknown;
};

export type ListCommentsInput = CommentRef & {
  readonly stepId?: PlanStepId;
  readonly includeResolved?: boolean;
};

export type ResolveCommentInput = CommentRef & { readonly commentId: CommentId };

export type CollaborationCommentService = {
  readonly createComment: (input: CreateCommentInput) => Promise<CommentOutcome<CommentView>>;
  readonly listComments: (
    input: ListCommentsInput,
  ) => Promise<CommentOutcome<readonly CommentView[]>>;
  readonly resolveComment: (input: ResolveCommentInput) => Promise<CommentOutcome<CommentView>>;
};

export type CollaborationCommentServiceOptions = {
  readonly comments: CommentPort;
  readonly sessions: SessionPort;
  readonly memberships: MembershipPort;
  readonly plan: PlanPort;
  readonly activity: ActivityPort;
  readonly repositoryLinks: RepositoryLinkPort;
  readonly now: () => Date;
};

const ok = <T>(value: T): CommentOutcome<T> => ({ ok: true, value });
const refuse = <T>(reason: CommentRejection): CommentOutcome<T> => ({ ok: false, reason });

export const createCollaborationCommentService = (
  options: CollaborationCommentServiceOptions,
): CollaborationCommentService => {
  const { comments, sessions, memberships, plan, activity, repositoryLinks } = options;
  const nowIso = (): string => options.now().toISOString();

  const allowed = (
    input: CommentRef,
    action: "comment.create" | "comment.read",
  ): Promise<boolean> => allowedFor(memberships, input, action, "comment");

  /** The session, if it exists in this workspace. Absent and foreign are one answer. */
  const openSession = async (input: CommentRef) => {
    if (!sessionIdSchema.safeParse(input.sessionId).success) {
      return undefined;
    }
    return sessions.findSession(input.workspaceId, input.sessionId);
  };

  /**
   * Whether an anchor names something that exists, in the session it claims.
   *
   * A path anchor has nothing to check here: the file may not exist yet, and the
   * commit is the author's claim about what they were looking at. That claim is
   * compared, not validated — see `stateOf`.
   */
  const anchorResolves = async (input: CommentRef, anchor: CommentAnchor): Promise<boolean> => {
    switch (anchor.kind) {
      case "plan_step": {
        const step = await plan.findStep(input.workspaceId, anchor.stepId);
        return step !== undefined && step.sessionId === input.sessionId;
      }
      case "activity": {
        const event = await activity.findEvent(input.workspaceId, anchor.eventId);
        if (event === undefined) {
          return false;
        }
        // A workspace-level event has no session, so it is commentable from any
        // session in the workspace. A session event is commentable only from
        // its own session.
        return event.sessionId === undefined || event.sessionId === input.sessionId;
      }
      case "path":
        return true;
    }
  };

  /**
   * The derived state of one comment's anchor.
   *
   * `steps` is passed in because a list resolves every step anchor against one
   * read of the session's plan: asking per comment would be one query per
   * comment for a value the plan already answered.
   *
   * `head` is the workspace's confirmed commit, read once per list for the same
   * reason. A workspace with no confirmed link cannot answer "has this path
   * moved", so its path comments stay `anchored` — the anchor is a record, and
   * there is nothing to contradict it.
   */
  const stateOf = async (
    comment: StoredComment,
    context: {
      readonly steps: ReadonlyMap<string, number>;
      readonly head: string | undefined;
    },
  ): Promise<CommentAnchorState> => {
    const anchor = comment.anchor;
    switch (anchor.kind) {
      case "plan_step": {
        const version = context.steps.get(anchor.stepId);
        if (version === undefined) {
          return "orphaned";
        }
        return version === anchor.stepVersion ? "anchored" : "outdated";
      }
      case "activity": {
        const event = await activity.findEvent(comment.workspaceId, anchor.eventId);
        return event === undefined ? "orphaned" : "anchored";
      }
      case "path": {
        if (context.head === undefined) {
          return "anchored";
        }
        return context.head === anchor.commit ? "anchored" : "outdated";
      }
    }
  };

  /** One read of the plan and one of the link, for a whole page of comments. */
  const readContext = async (
    input: CommentRef,
    list: readonly StoredComment[],
  ): Promise<{
    readonly steps: ReadonlyMap<string, number>;
    readonly head: string | undefined;
  }> => {
    const needsSteps = list.some((comment) => comment.anchor.kind === "plan_step");
    const needsHead = list.some((comment) => comment.anchor.kind === "path");
    const steps = needsSteps
      ? new Map(
          (await plan.listSteps(input.workspaceId, input.sessionId)).map((step) => [
            step.stepId as string,
            step.version,
          ]),
        )
      : new Map<string, number>();
    const head = needsHead
      ? (await repositoryLinks.findRepositoryLink(input.workspaceId))?.confirmedHead
      : undefined;
    return { steps, head };
  };

  const view = async (input: CommentRef, comment: StoredComment): Promise<CommentView> => ({
    comment,
    anchorState: await stateOf(comment, await readContext(input, [comment])),
  });

  const createComment = async (input: CreateCommentInput): Promise<CommentOutcome<CommentView>> => {
    if (!(await allowed(input, "comment.create"))) {
      return refuse("forbidden");
    }
    if (!commentIdSchema.safeParse(input.commentId).success) {
      return refuse("invalid");
    }
    const body = commentBodySchema.safeParse(input.body);
    if (!body.success) {
      return refuse("invalid");
    }
    const anchor = commentAnchorSchema.safeParse(input.anchor);
    if (!anchor.success) {
      return refuse("invalid");
    }

    const session = await openSession(input);
    if (session === undefined) {
      return refuse("not_found");
    }
    // The anchor must name something this session can see. A step from another
    // session is `not_found` rather than a comment that reaches across a
    // boundary the caller cannot see.
    if (!(await anchorResolves(input, anchor.data))) {
      return refuse("not_found");
    }

    const comment: StoredComment = {
      commentId: input.commentId,
      workspaceId: input.workspaceId,
      sessionId: input.sessionId,
      anchor: anchor.data,
      body: body.data,
      createdBy: input.actorUserId,
      createdAt: nowIso(),
    };
    if (!(await comments.create(comment))) {
      return refuse("already_exists");
    }
    // Computed, not assumed `anchored`: a client that commented on version 2
    // while the step is at version 3 gets `outdated` on the very first read,
    // which is the truth and is better said immediately.
    return ok(await view(input, comment));
  };

  const listComments = async (
    input: ListCommentsInput,
  ): Promise<CommentOutcome<readonly CommentView[]>> => {
    if (!(await allowed(input, "comment.read"))) {
      return refuse("forbidden");
    }
    if (input.stepId !== undefined && !planStepIdSchema.safeParse(input.stepId).success) {
      return refuse("invalid");
    }
    const session = await openSession(input);
    if (session === undefined) {
      return refuse("not_found");
    }

    const list = await comments.list(input.workspaceId, input.sessionId, {
      ...(input.stepId === undefined ? {} : { stepId: input.stepId }),
      includeResolved: input.includeResolved === true,
    });
    const context = await readContext(input, list);
    return ok(
      await Promise.all(
        list.map(async (comment) => ({
          comment,
          anchorState: await stateOf(comment, context),
        })),
      ),
    );
  };

  const resolveComment = async (
    input: ResolveCommentInput,
  ): Promise<CommentOutcome<CommentView>> => {
    if (!(await allowed(input, "comment.create"))) {
      return refuse("forbidden");
    }
    if (!commentIdSchema.safeParse(input.commentId).success) {
      return refuse("invalid");
    }
    const session = await openSession(input);
    if (session === undefined) {
      return refuse("not_found");
    }
    const existing = await comments.find(input.workspaceId, input.commentId);
    // A comment from another session is not visible from this one, even though
    // it is in the same workspace: the route names a session, and a resolution
    // that reached outside it would be a way to enumerate other sessions.
    if (existing === undefined || existing.sessionId !== input.sessionId) {
      return refuse("not_found");
    }

    const resolved = await comments.resolve(
      input.workspaceId,
      input.commentId,
      nowIso(),
      input.actorUserId,
    );
    return resolved === undefined ? refuse("not_found") : ok(await view(input, resolved));
  };

  return { createComment, listComments, resolveComment };
};
