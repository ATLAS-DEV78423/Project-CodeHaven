/**
 * The commands the shell contributes.
 *
 * The manifest contributes the same ids, and the shell registers exactly
 * these — nothing else — so the palette and the view can only run what the
 * shell knows.
 */
export const COMMAND_IDS = {
  connectBridge: "codehaven.connectBridge",
  disconnectBridge: "codehaven.disconnectBridge",
  signIn: "codehaven.signIn",
  signOut: "codehaven.signOut",
  openMissionControl: "codehaven.openMissionControl",
  openContextPreview: "codehaven.openContextPreview",
  toggleContextExclusion: "codehaven.toggleContextExclusion",
  startLane: "codehaven.startLane",
  publishSnapshot: "codehaven.publishSnapshot",
  openIncomingChanges: "codehaven.openIncomingChanges",
  reviewSnapshot: "codehaven.reviewSnapshot",
  applySnapshot: "codehaven.applySnapshot",
} as const;

/**
 * The two things a person may do to an incoming snapshot, as command ids.
 *
 * WHY THESE ARE NOT IN `COMMAND_IDS`
 *
 * `COMMAND_IDS` is the set the shell registers and the manifest contributes, and
 * the two are pinned to be exactly equal. This slice wires the read and the
 * paint only: no handler reviews or applies a snapshot yet, so registering these
 * ids would put a palette entry that does nothing, and contributing them would
 * make the manifest claim a command the shell has not implemented.
 *
 * They live here rather than inline at the call site because the model takes
 * them as its `commands` input and puts them on the presentation, so the ids a
 * row's verbs carry are declared in exactly one place — and that place names
 * what is still missing. When the verb handlers land, these two move into
 * `COMMAND_IDS` in the same change that registers them, and the manifest pin
 * then holds without being edited.
 */
export const INCOMING_CHANGE_COMMANDS = {
  review: COMMAND_IDS.reviewSnapshot,
  apply: COMMAND_IDS.applySnapshot,
} as const;
