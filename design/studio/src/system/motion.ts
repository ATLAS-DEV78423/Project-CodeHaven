export const ease = [0.2, 0.6, 0.2, 1] as const;
export const durations = { hover: 0.12, state: 0.18, panel: 0.24 } as const;

export const prefersReducedMotion = (): boolean =>
  typeof window !== "undefined" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;
