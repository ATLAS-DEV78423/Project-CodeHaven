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
} as const;
