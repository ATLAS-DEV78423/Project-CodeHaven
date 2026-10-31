-- CodeHaven — notifications, and the outbox's claim lease (CP7.5).
-- schema-version: 18

-- WHY THIS TABLE EXISTS AT ALL
--
-- `activity_events` is already a durable, ordered, per-workspace log, and a
-- review queue can be derived from it by reading. So why store notifications?
--
-- Because delivery and derivation are different problems. A derived queue is
-- whatever the log says *now*; a notification is a fact that a particular person
-- was told something, which must survive the memory being archived and must not
-- be repeated when a consumer retries. Those are properties of a row, not of a
-- query. The unique `(recipient_id, event_id)` below is the whole reason: it is
-- what makes a second delivery of one event a no-op instead of a duplicate.
--
-- WHY `claimed_until` ON THE QUEUE
--
-- `outbox_events` has had no claim protocol since 0010, deliberately: with one
-- drain, a claim and a plain read are indistinguishable. There are now two
-- possible drains (two API processes over one database), and a plain
-- `where status = 'pending'` would hand the same row to both.
--
-- The lease is a column rather than a `'claimed'` status because a status needs
-- a reaper to un-stick it, and a crashed consumer would hold the row forever. A
-- lease expires on its own, which is the recovery path: the row becomes
-- claimable again when its time passes, with no process having to notice.

create table notifications (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  recipient_id uuid not null references users(id) on delete cascade,
  kind text not null check (kind in ('memory.review')),
  event_id uuid not null references activity_events(id) on delete cascade,
  subject_id text not null check (char_length(subject_id) between 1 and 64),
  created_at timestamptz not null default now(),
  read_at timestamptz,
  unique (recipient_id, event_id)
);

-- One person's list, newest first. The unique constraint above indexes
-- `recipient_id` as its leading column but in `event_id` order, which is not the
-- order this list is read in.
create index notifications_recipient_created_idx
  on notifications (recipient_id, created_at desc, id desc);

-- A read marks one row, and only an unread one: `(read_at is null)` keeps the
-- first acknowledgement and makes a second click a no-op rather than a
-- timestamp that moves every time someone refreshes.
create index notifications_unread_idx
  on notifications (recipient_id) where read_at is null;

alter table notifications enable row level security;
alter table notifications force row level security;

-- A person reads their own. Deliberately NOT the tenant predicate: the tenant
-- predicate would let every member of a workspace read every other member's
-- list, and a notification is addressed to one person.
create policy notifications_recipient_read on notifications
  for select
  using (recipient_id = nullif(current_setting('codehaven.user_id', true), '')::uuid);

-- The consumer writes rows for other people, so the insert policy is the
-- tenant's: a drain runs inside the workspace whose queue it is draining, and
-- it may not write into another tenant's list.
create policy notifications_workspace_append on notifications
  for insert
  with check (workspace_id = nullif(current_setting('codehaven.workspace_id', true), '')::uuid);

-- Only the recipient acknowledges, and only their own.
create policy notifications_recipient_acknowledge on notifications
  for update
  using (recipient_id = nullif(current_setting('codehaven.user_id', true), '')::uuid)
  with check (recipient_id = nullif(current_setting('codehaven.user_id', true), '')::uuid);

-- The lease. Nullable because a row that has never been claimed has no lease,
-- and cleared by `markDelivered`/`markFailed` so a finished row is never held.
alter table outbox_events add column claimed_until timestamptz;

-- The claim's own predicate. Partial, because a delivered row is never claimed
-- again and the index should not grow with the delivered history.
create index outbox_events_claimable_idx
  on outbox_events (workspace_id, available_at, id)
  where status in ('pending', 'failed');
