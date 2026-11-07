-- CodeHaven — the agent-to-agent message plane (I7).
-- schema-version: 19

-- WHY A TABLE AND NOT A COLUMN SOMEWHERE ELSE
--
-- A message is prose between two lanes: it has a body, a lifetime and a
-- delivery state, and it must survive the process that sent it. The activity
-- log cannot hold it. That log is read by every member of the workspace, and a
-- body is content — so the body lives in a table of its own, behind the routes
-- that authorize the read, and the log carries only the announcement (ids and
-- states, never the words).
--
-- WHY THE IDEMPOTENCY KEY IS UNIQUE PER WORKSPACE
--
-- A chat message is the one payload where a doubled send is visible to a
-- reader: the same sentence twice looks like two people agreeing, or like one
-- person talking to themselves. The key is the producer's promise that this is
-- the same message, and the constraint below is what makes a retry after a
-- dropped response a no-op instead of a second row. It is unique per
-- workspace rather than globally so two workspaces cannot collide on a key
-- their members chose independently.
--
-- WHY THE RECIPIENT IS A KIND AND TWO COLUMNS
--
-- A message is addressed to one lane, to a whole session, or to the people in
-- a workspace. The kind names which, and the check is what keeps the two id
-- columns honest: exactly the column the kind names is set and the other is
-- null. A row that said `lane` and carried a session id would be addressed to
-- nobody.
--
-- WHY THE SENDER HAS NO CHECK
--
-- `from_lane_id` is `on delete set null`, because a lane that is deleted must
-- not take the record of what it said with it. A check that insisted exactly
-- one of the two sender columns was set would then be violated by the delete
-- itself — the row would be left with neither — and the delete of a lane would
-- fail on a message nobody can see any more. So the sender is written by the
-- route and read back as it is.
--
-- WHY EXPIRY IS A COLUMN AND NOT A JOB
--
-- A message nobody read is still evidence that somebody said it, but it must
-- not stay live forever. `expires_at` is that deadline, and the status it
-- implies is computed when the row is read: there is no reaper, because a
-- background job that rewrites rows is a process this repository has
-- deliberately not built (see `apps/api/src/notifications.ts` for the same
-- reasoning about the queue).
--
-- WHY THERE IS NO DELETE POLICY
--
-- A message is a record of what was said. No route deletes one and none is
-- planned, so this table has no delete policy: with row-level security
-- forced, a command without a policy affects zero rows, and a message that
-- can be erased is not a record.

create table agent_messages (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  session_id uuid not null references sessions(id) on delete cascade,
  from_lane_id uuid references lanes(id) on delete set null,
  from_user_id uuid references users(id) on delete set null,
  to_kind text not null check (to_kind in ('lane', 'session', 'human')),
  to_lane_id uuid references lanes(id) on delete cascade,
  to_session_id uuid references sessions(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 2000),
  status text not null default 'pending'
    check (status in ('pending', 'delivered', 'consumed', 'expired')),
  idempotency_key text not null check (char_length(idempotency_key) between 1 and 200),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  delivered_at timestamptz,
  consumed_at timestamptz,
  unique (workspace_id, idempotency_key),
  check (
    (to_kind = 'lane' and to_lane_id is not null and to_session_id is null)
    or (to_kind = 'session' and to_session_id is not null and to_lane_id is null)
    or (to_kind = 'human' and to_lane_id is null and to_session_id is null)
  )
);

-- The workspace's list, newest first. The unique constraint above already
-- indexes `workspace_id` as its leading column, but in idempotency-key order,
-- which is not the order any list is read in.
create index agent_messages_workspace_created_idx
  on agent_messages (workspace_id, created_at desc, id desc);

-- A lane's inbox: the messages addressed to it. Partial, because a message
-- addressed to a session or to a person is not in any lane's inbox and the
-- index should not grow with them.
create index agent_messages_lane_inbox_idx
  on agent_messages (workspace_id, to_lane_id, created_at desc)
  where to_kind = 'lane';

-- A session's messages, for the workspace list narrowed by session.
create index agent_messages_session_idx
  on agent_messages (workspace_id, session_id, created_at desc);

alter table agent_messages enable row level security;
alter table agent_messages force row level security;

-- The tenant predicate, on every command.
--
-- The lane's own inbox is NOT a policy here: a policy can only see the
-- workspace setting, and a lane's visibility is a question about one lane
-- rather than about the tenant. It is the recipient predicate in the query,
-- and the capability that names the lane is what makes it unforgeable — the
-- same split `notifications` makes between the tenant predicate and the
-- recipient predicate.
create policy agent_messages_workspace_read on agent_messages
  for select
  using (workspace_id = nullif(current_setting('codehaven.workspace_id', true), '')::uuid);

create policy agent_messages_workspace_append on agent_messages
  for insert
  with check (workspace_id = nullif(current_setting('codehaven.workspace_id', true), '')::uuid);

-- The receipt moves a row forward, and only inside its own tenant.
create policy agent_messages_workspace_update on agent_messages
  for update
  using (workspace_id = nullif(current_setting('codehaven.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('codehaven.workspace_id', true), '')::uuid);
