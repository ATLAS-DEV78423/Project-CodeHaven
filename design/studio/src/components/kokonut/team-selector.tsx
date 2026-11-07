/* Vendored from kokonutui components/kokonutui/team-selector.tsx. MIT.
 * source: kokonut-labs/kokonutui/components/kokonutui/team-selector.tsx — trimmed: no sideways scrub, no rolling digits. */

import { Minus, Plus } from "lucide-react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { useId, useState } from "react";
import { cn } from "../../lib/cn.ts";

/** Avatars shown before the stack collapses into a "+N" chip. */
const VISIBLE_AVATARS = 5;
const AVATAR_OVERLAP = 8;
const EASE_OUT = [0.23, 1, 0.32, 1] as const;

export interface TeamMember {
  readonly id: string;
  readonly name: string;
  /** Optional photo. Without it the avatar shows the member's initials. */
  readonly avatarUrl?: string;
}

export interface TeamSelectorProps {
  readonly label?: string;
  readonly members?: TeamMember[];
  readonly min?: number;
  readonly max?: number;
  readonly defaultValue?: number;
  /** Shown per seat, and multiplied by the count. */
  readonly pricePerSeat?: number;
  readonly currency?: string;
  readonly className?: string;
}

const DEFAULT_MEMBERS: TeamMember[] = [
  { id: "member-1", name: "Alex Rivera" },
  { id: "member-2", name: "Blair Kim" },
  { id: "member-3", name: "Casey Lin" },
  { id: "member-4", name: "Devon Marsh" },
];

const STEPPER_BUTTON =
  "ring-focus flex size-9 items-center justify-center rounded-full border border-line bg-ink-800 text-fg-2 transition-colors duration-150 hover:border-line-2 hover:text-fg aria-disabled:opacity-40";

const initials = (name: string): string =>
  name
    .split(" ")
    .map((part) => part[0] ?? "")
    .join("")
    .slice(0, 2)
    .toUpperCase();

interface Seat extends TeamMember { readonly open: boolean }

interface SeatAvatarProps {
  readonly name: string;
  readonly open: boolean;
  readonly index: number;
  readonly avatarUrl?: string;
}

const SeatAvatar = ({ name, open, index, avatarUrl }: SeatAvatarProps) => (
  <span
    title={name}
    style={{ zIndex: VISIBLE_AVATARS - index }}
    className={cn("flex size-10 items-center justify-center rounded-full text-[12px] font-medium ring-2 ring-ink-870",
      open ? "border border-dashed border-line-2 bg-ink-800 text-fg-4" : "bg-ink-700 text-fg-2")}
  >
    {avatarUrl !== undefined ? <img alt="" src={avatarUrl} className="size-full rounded-full object-cover" />
      : open ? <Plus aria-hidden className="size-3.5" /> : initials(name)}
  </span>
);

export default function TeamSelector({
  label = "Seats",
  members = DEFAULT_MEMBERS,
  min = 1,
  max = 20,
  defaultValue = 3,
  pricePerSeat,
  currency = "USD",
  className,
}: TeamSelectorProps) {
  const labelId = useId();
  const [count, setCount] = useState(defaultValue);
  const upperBound = Math.max(min, Math.min(max, members.length + 8));

  const changeCount = (next: number) => setCount(Math.min(upperBound, Math.max(min, next)));
  const seats: Seat[] = Array.from({ length: count }, (_, index) => {
    const member = members.at(index);
    return member === undefined
      ? { id: `open-seat-${index + 1}`, name: `Seat ${index + 1}`, open: true }
      : { ...member, open: false };
  });
  const overflowCount = count > VISIBLE_AVATARS ? count - (VISIBLE_AVATARS - 1) : 0;
  const visibleSeats = overflowCount > 0 ? seats.slice(0, VISIBLE_AVATARS - 1) : seats;
  const unit = count === 1 ? "seat" : "seats";

  const formatPrice = (amount: number): string =>
    new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
      maximumFractionDigits: Number.isInteger(pricePerSeat ?? 0) ? 0 : 2,
    }).format(amount);

  return (
    <div data-vendored className={cn("flex w-full flex-col items-center justify-center", className)}>
      <div className="w-full max-w-xs rounded-2xl border border-line bg-ink-870 p-5 shadow-[0_1px_4px_rgba(0,0,0,0.04)]">
        <span className="block text-[13px] font-medium text-fg-3" id={labelId}>
          {label}
        </span>

        <MotionConfig reducedMotion="user">
          {/* Decorative: the spinbutton below carries the value. */}
          <div aria-hidden className="mb-6 mt-4 flex h-10 items-center justify-center">
            <AnimatePresence initial={false} mode="popLayout">
              {visibleSeats.map((seat, index) => (
                <motion.div key={seat.id} layout="position" style={{ marginLeft: index === 0 ? 0 : -AVATAR_OVERLAP }}
                  initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.8 }}
                  transition={{ layout: { duration: 0.2, ease: EASE_OUT }, duration: 0.2, ease: EASE_OUT }}>
                  <SeatAvatar name={seat.name} open={seat.open} index={index} avatarUrl={seat.avatarUrl} />
                </motion.div>
              ))}
              {overflowCount > 0 && (
                <motion.div key="overflow" layout="position" style={{ marginLeft: -AVATAR_OVERLAP, zIndex: 0 }}
                  initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.8 }}
                  transition={{ layout: { duration: 0.2, ease: EASE_OUT }, duration: 0.2, ease: EASE_OUT }}
                  className="flex h-10 min-w-10 items-center justify-center rounded-full bg-ink-800 px-2 text-[12px] font-medium text-fg-3 ring-2 ring-ink-870">
                  +{overflowCount}
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <div className="flex items-center justify-center gap-4">
            <button
              type="button"
              aria-disabled={count <= min}
              aria-label="Remove a seat"
              className={STEPPER_BUTTON}
              onClick={() => changeCount(count - 1)}
            >
              <Minus aria-hidden className="size-3.5" strokeWidth={2} />
            </button>

            <div
              role="spinbutton"
              tabIndex={0}
              aria-labelledby={labelId}
              aria-valuemin={min}
              aria-valuemax={upperBound}
              aria-valuenow={count}
              aria-valuetext={`${count} ${unit}`}
              className="ring-focus flex min-w-20 select-none flex-col items-center rounded-xl px-2 py-1 transition-colors duration-150"
              onKeyDown={(event) => {
                const moves: Record<string, number> = { ArrowUp: count + 1, ArrowRight: count + 1, ArrowDown: count - 1, ArrowLeft: count - 1, PageUp: count + 5, PageDown: count - 5, Home: min, End: upperBound };
                if (!(event.key in moves)) return;
                event.preventDefault();
                changeCount(moves[event.key]);
              }}
            >
              <span className="h-9 text-3xl font-semibold leading-9 tabular-nums text-fg">{count}</span>
              <span className="text-[11px] text-fg-4">{unit}</span>
            </div>

            <button
              type="button"
              aria-disabled={count >= upperBound}
              aria-label="Add a seat"
              className={STEPPER_BUTTON}
              onClick={() => changeCount(count + 1)}
            >
              <Plus aria-hidden className="size-3.5" strokeWidth={2} />
            </button>
          </div>

          {pricePerSeat !== undefined && (
            <p className="mt-5 flex items-center justify-center gap-1.5 border-t border-line pt-4 text-[13px] tabular-nums text-fg-3">
              <span>{formatPrice(pricePerSeat)} / seat</span>
              <span aria-hidden className="text-fg-4">·</span>
              <span><span className="font-medium text-fg">{formatPrice(pricePerSeat * count)}</span> / month</span>
            </p>
          )}
        </MotionConfig>

        <output aria-live="polite" className="sr-only">
          {count} {unit}
          {pricePerSeat === undefined ? "" : `, ${formatPrice(pricePerSeat * count)} per month`}
        </output>
      </div>
    </div>
  );
}
