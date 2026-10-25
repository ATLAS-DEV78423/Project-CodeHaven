import type { CoordinationEvent } from "@codehaven/contracts";
import type { CoordinationResult } from "./engine.ts";

export type CoordinationSubscriber = (events: readonly CoordinationEvent[]) => void;

export interface CoordinationBus {
  /** Fan out events the engine has already appended. Delivers exactly `result.events`. */
  publishResult<T>(result: CoordinationResult<T>): void;
  /** Returns the unsubscribe function. */
  subscribe(subscriber: CoordinationSubscriber): () => void;
  readonly subscriberCount: number;
}

/**
 * Durable-first fan-out (seam 3): the bus delivers only the events a
 * `CoordinationResult` already carries, and the engine returns events only
 * after it appended them — a rolled-back mutation's events never leave the
 * engine, so "broadcast only after commit" holds by construction.
 */
export const createCoordinationBus = (): CoordinationBus => {
  const subscribers = new Set<CoordinationSubscriber>();
  return {
    publishResult<T>(result: CoordinationResult<T>): void {
      if (result.events.length === 0) return;
      for (const subscriber of subscribers) subscriber(result.events);
    },
    subscribe(subscriber: CoordinationSubscriber): () => void {
      subscribers.add(subscriber);
      return () => {
        subscribers.delete(subscriber);
      };
    },
    get subscriberCount(): number {
      return subscribers.size;
    },
  };
};

export type CursorDecision =
  | { readonly status: "applied"; readonly event: CoordinationEvent }
  | { readonly status: "duplicate"; readonly event: CoordinationEvent }
  | { readonly status: "gap"; readonly expected: number; readonly received: number }
  | { readonly status: "delayed"; readonly expected: number; readonly received: number };

export interface EventCursor {
  apply(event: CoordinationEvent): CursorDecision;
  readonly sequence: number; // last applied sequence; 0 before anything is applied
  readonly applied: number; // count of applied events; duplicates excluded
}

/**
 * A client-side projection of the engine's ordered log: dedupe by event id,
 * and refuse a gap or a delayed event without mutating — so re-delivery can
 * never apply an event, and therefore an ownership transition, twice.
 */
export const createEventCursor = (): EventCursor => {
  const appliedIds = new Set<CoordinationEvent["eventId"]>();
  let sequence = 0;
  let applied = 0;
  return {
    apply(event: CoordinationEvent): CursorDecision {
      if (appliedIds.has(event.eventId)) return { status: "duplicate", event };
      const expected = sequence + 1;
      if (event.sequence === expected) {
        appliedIds.add(event.eventId);
        sequence = expected;
        applied += 1;
        return { status: "applied", event };
      }
      return event.sequence > expected
        ? { status: "gap", expected, received: event.sequence }
        : { status: "delayed", expected, received: event.sequence };
    },
    get sequence(): number {
      return sequence;
    },
    get applied(): number {
      return applied;
    },
  };
};

/** Bounded exponential backoff in milliseconds: 100 * 2^attempt, clamped to 5000. */
export const retryDelayMs = (attempt: number): number =>
  Math.min(100 * 2 ** Math.max(0, Math.trunc(attempt)), 5000);
