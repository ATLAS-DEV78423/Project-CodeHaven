-- CodeHaven browser activity lane events.
-- schema-version: 20

alter table lane_events drop constraint if exists lane_events_type_check;
alter table lane_events
  add constraint lane_events_type_check
  check (type in ('session_started', 'status_changed', 'progress_summary', 'approval_waiting', 'files_changed', 'session_finished', 'session_error', 'browser_activity'));

alter table lane_events add column browser_activity text;
alter table lane_events
  add constraint lane_events_browser_activity_value_check
  check (browser_activity is null or browser_activity in ('started', 'finished'));
alter table lane_events
  add constraint lane_events_browser_activity_consistency_check
  check ((type = 'browser_activity') = (browser_activity is not null));
