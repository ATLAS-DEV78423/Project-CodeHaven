/** The shapes the dashboard draws, in one place. A wired caller hands a real
 * read in through the page's `data` prop, and every card, chart and list below
 * is then handed its numbers by that caller — the page invents none of its own.
 * `DEFAULT_DASHBOARD` is NOT such a read: it is the design surface's mock,
 * reachable only through the page's named `shape` prop and never as a silent
 * default, and the page says of every panel it fills that it is a shape, not a
 * read. Nothing here claims the mock invents no numbers; it does, and it is
 * labelled as such. */

export type LaneTone = "violet" | "success" | "warning";
export type ActivityKind = "snapshot" | "lane" | "comment" | "session";
export type NeedKind = "diff" | "comment";

export interface Metric {
  readonly label: string;
  readonly value: number;
  readonly detail: string;
  /** Oldest first; the sparkline reads it as a trend, not as a forecast. */
  readonly trend: readonly number[];
  readonly accent?: boolean;
}

export interface LaneSeries {
  readonly name: string;
  readonly values: readonly number[];
  readonly tone: LaneTone;
}

export interface ActivityPart {
  readonly text: string;
  readonly strong?: boolean;
  readonly code?: boolean;
}

export interface ActivityEntry {
  readonly id: string;
  readonly kind: ActivityKind;
  readonly time: string;
  /** Oldest first: the list reveals itself in order and rests newest on top. */
  readonly parts: readonly ActivityPart[];
}

export interface NeedEntry {
  readonly id: string;
  readonly kind: NeedKind;
  readonly title: string;
  readonly detail: string;
  readonly code?: string;
  readonly action?: { readonly label: string; readonly route: string };
}

export interface HealthRow {
  readonly label: string;
  readonly value: string;
}

export interface DashboardData {
  readonly workspace: {
    readonly name: string;
    readonly slug: string;
    readonly role: string;
    readonly repository: string;
    readonly members: number;
    readonly branch: string;
  };
  readonly metrics: readonly Metric[];
  /** Events per hour, oldest first — 24 buckets. */
  readonly events: readonly number[];
  readonly lanes: readonly LaneSeries[];
  readonly activity: readonly ActivityEntry[];
  readonly needs: readonly NeedEntry[];
  readonly health: readonly HealthRow[];
}

export const DEFAULT_DASHBOARD: DashboardData = {
  workspace: {
    name: "Acme API",
    slug: "acme-api",
    role: "Owner",
    repository: "github.com/acme/api",
    members: 4,
    branch: "main",
  },
  metrics: [
    {
      label: "Open sessions",
      value: 2,
      detail: "one started 14m ago",
      trend: [1, 1, 2, 1, 2, 2, 3, 2, 2, 1, 2, 2, 2, 2],
    },
    {
      label: "Active lanes",
      value: 3,
      detail: "2 running, 1 waiting",
      trend: [2, 3, 3, 2, 3, 4, 3, 3, 2, 3, 3, 3, 3, 3],
    },
    {
      label: "Incoming changes",
      value: 1,
      detail: "needs your review",
      trend: [0, 1, 1, 2, 1, 0, 1, 1, 2, 1, 1, 0, 1, 1],
      accent: true,
    },
    {
      label: "Members",
      value: 4,
      detail: "1 owner, 3 editors",
      trend: [3, 3, 3, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4],
    },
  ],
  events: [12, 9, 7, 6, 5, 8, 14, 26, 41, 58, 72, 84, 96, 88, 79, 91, 103, 88, 74, 62, 48, 35, 24, 18],
  lanes: [
    { name: "running", values: [1, 1, 2, 2, 3, 3, 3, 2, 3, 3, 3, 2], tone: "success" },
    { name: "waiting", values: [0, 0, 0, 1, 1, 0, 1, 1, 0, 1, 1, 1], tone: "warning" },
  ],
  activity: [
    {
      id: "session-started",
      kind: "session",
      time: "1h",
      parts: [
        { text: "Session " },
        { text: "Ship the snapshot route", strong: true },
        { text: " started with 3 lanes." },
      ],
    },
    {
      id: "comment-resolved",
      kind: "comment",
      time: "14m",
      parts: [
        { text: "Ada Lovelace", strong: true },
        { text: " resolved a comment on " },
        { text: "engine.ts", code: true },
      ],
    },
    {
      id: "lane-joined",
      kind: "lane",
      time: "4m",
      parts: [
        { text: "Grace Hopper", strong: true },
        { text: " joined lane " },
        { text: "docs-pass", strong: true },
      ],
    },
    {
      id: "snapshot-applied",
      kind: "snapshot",
      time: "just now",
      parts: [
        { text: "backend-api", strong: true },
        { text: " applied a snapshot from " },
        { text: "ui-surface", strong: true },
      ],
    },
  ],
  needs: [
    {
      id: "conflict-ui-surface",
      kind: "diff",
      title: "Snapshot from ui-surface",
      detail: "Three files changed. One conflict in",
      code: "contracts/index.ts",
      action: { label: "Review", route: "/incoming-changes" },
    },
    {
      id: "question-backend-api",
      kind: "comment",
      title: "Comment on lane backend-api",
      detail: "Grace asked whether the advisory lock covers the retry.",
      action: { label: "Open lane", route: "/session" },
    },
  ],
  health: [
    { label: "Repository", value: "linked" },
    { label: "Presence", value: "3 online" },
    { label: "Last snapshot", value: "14 minutes ago" },
  ],
};
