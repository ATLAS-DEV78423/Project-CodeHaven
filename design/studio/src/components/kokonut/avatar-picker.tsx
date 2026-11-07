/* Vendored from kokonutui components/kokonutui/avatar-picker.tsx. MIT.
 * source: kokonut-labs/kokonutui/components/kokonutui/avatar-picker.tsx
 * Trimmed: the 22-parameter face model, the morphing coin, the bezel spin and
 * the drag-to-spin are dropped. A face is still a pure function of its seed,
 * the slots, shuffle, name field and submit are kept. */

import { ArrowRight, Dices } from "lucide-react";
import { MotionConfig, motion } from "motion/react";
import { useId, useState } from "react";
import { cn } from "../../lib/cn.ts";

const SLOT_COUNT = 4;
const MIN_NAME = 2;
const FACE_BG = ["bg-ink-800", "bg-ink-770", "bg-ink-780", "bg-ink-850"];
const FACE_FG = ["var(--color-fg-2)", "var(--color-fg-3)", "var(--color-violet-300)", "var(--color-fg-4)"];

export interface AvatarValue {
  readonly displayName: string;
  readonly variant: number;
  readonly seed: string;
}

export interface AvatarPickerProps {
  readonly title?: string;
  readonly description?: string;
  readonly submitLabel?: string;
  readonly name?: string;
  readonly defaultValue?: string;
  readonly onChange?: (value: AvatarValue) => void;
  readonly onComplete?: (value: AvatarValue) => void;
  readonly className?: string;
}

/** A small deterministic hash: the same seed always draws the same face. */
const hash = (seed: string): number => {
  let value = 2166136261;
  for (let index = 0; index < seed.length; index += 1) {
    value ^= seed.charCodeAt(index);
    value = Math.imul(value, 16777619);
  }
  return Math.abs(value);
};

export const avatarSeed = (displayName: string, variant: number): string => `${displayName.trim().toLowerCase()}#${variant}`;

const Face = ({ seed, size = "size-10" }: { readonly seed: string; readonly size?: string }) => {
  const n = hash(seed);
  const tone = FACE_BG[n % FACE_BG.length];
  const ink = FACE_FG[(n >> 3) % FACE_FG.length];
  const eyeY = 15 + ((n >> 5) % 3);
  const mouth = 19 + ((n >> 7) % 3);

  return (
    <span className={cn("grid place-items-center rounded-full", size, tone)}>
      <svg viewBox="0 0 32 32" aria-hidden className="size-full">
        <circle cx="16" cy="16" r="8.5" fill={ink} opacity="0.9" />
        <circle cx="12.6" cy={eyeY} r="1.1" fill="var(--color-ink-950)" />
        <circle cx="19.4" cy={eyeY} r="1.1" fill="var(--color-ink-950)" />
        <path d={`M12 ${mouth}q4 3 8 0`} stroke="var(--color-ink-950)" strokeWidth="1.2" fill="none" strokeLinecap="round" />
        <path d="M8 24c1.6-3 4.4-4.4 8-4.4s6.4 1.4 8 4.4" fill={ink} opacity="0.55" />
      </svg>
    </span>
  );
};

export default function AvatarPicker({
  title = "Pick an avatar",
  description = "A face is generated from your name and the variant you choose.",
  submitLabel = "Continue",
  name,
  defaultValue = "",
  onChange,
  onComplete,
  className,
}: AvatarPickerProps) {
  const uid = useId();
  const [displayName, setDisplayName] = useState(defaultValue);
  const [selected, setSelected] = useState(0);
  const [variant, setVariant] = useState(0);
  const [slots, setSlots] = useState([0, 1, 2, 3]);

  const seed = avatarSeed(displayName, variant);
  const nameOk = displayName.trim().length >= MIN_NAME;

  const emit = (nextName: string, nextVariant: number) =>
    onChange?.({ displayName: nextName, variant: nextVariant, seed: avatarSeed(nextName, nextVariant) });

  const choose = (index: number) => {
    setSelected(index);
    setVariant(slots[index]);
    emit(displayName, slots[index]);
  };

  const shuffle = () => {
    const next = slots.map((slot) => (slot + 1 + Math.floor(Math.random() * 5)) % 24);
    setSlots(next);
    setVariant(next[selected]);
    emit(displayName, next[selected]);
  };

  return (
    <MotionConfig reducedMotion="user">
      <div data-vendored className={cn("mx-auto w-full max-w-[360px] rounded-2xl border border-line bg-ink-900 p-5 text-fg", className)}>
        <div className="space-y-1">
          <h2 className="text-base font-semibold tracking-tight">{title}</h2>
          <p className="text-sm text-fg-3">{description}</p>
        </div>

        <div className="mt-5 flex flex-col items-center">
          <motion.div key={selected} initial={{ opacity: 0, scale: 0.94 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}>
            <Face seed={seed} size="size-24" />
          </motion.div>
          <div className="mt-2 flex items-baseline gap-2 text-xs">
            <span className="max-w-[180px] truncate font-medium">{displayName.trim() || "Anonymous"}</span>
            <span className="font-mono tabular-nums text-fg-4">No. {String(variant).padStart(3, "0")}</span>
          </div>
        </div>

        <div className="mt-5 flex items-center justify-between gap-3">
          <div aria-label="Avatar options" role="toolbar" className="flex gap-2">
            {slots.map((slotVariant, index) => {
              const isSelected = index === selected;
              return (
                <button
                  key={index}
                  type="button"
                  aria-pressed={isSelected}
                  aria-label={`Option ${index + 1}`}
                  onClick={() => choose(index)}
                  className="ring-focus relative size-10 rounded-full"
                >
                  <span
                    aria-hidden
                    className={cn("absolute inset-0 rounded-full border transition-colors duration-150", isSelected ? "border-dashed border-line-2 bg-ink-800" : "border-transparent")}
                  />
                  {isSelected ? (
                    <span aria-hidden className="absolute inset-0 m-auto size-1.5 rounded-full bg-fg-4" />
                  ) : (
                    <span className="absolute inset-0 overflow-hidden rounded-full ring-1 ring-inset ring-line">
                      <Face seed={avatarSeed(displayName, slotVariant)} />
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            aria-label="Shuffle avatar"
            title="Shuffle"
            onClick={shuffle}
            className="ring-focus grid size-10 shrink-0 place-items-center rounded-full border border-line text-fg-3 transition-colors duration-150 hover:bg-ink-800 hover:text-fg"
          >
            <Dices aria-hidden className="size-4" />
          </button>
        </div>

        <div className="mt-5 space-y-2">
          <label className="block text-sm font-medium" htmlFor={`${uid}-display-name`}>
            Display name
          </label>
          <input
            id={`${uid}-display-name`}
            type="text"
            autoComplete="name"
            maxLength={32}
            spellCheck={false}
            placeholder="Your name"
            value={displayName}
            onChange={(event) => {
              setDisplayName(event.target.value);
              emit(event.target.value, variant);
            }}
            className="ring-focus h-10 w-full rounded-lg border border-line bg-transparent px-3 text-sm outline-none placeholder:text-fg-4"
          />
        </div>

        {name !== undefined && <input type="hidden" name={name} value={seed} />}

        <button
          type="button"
          disabled={!nameOk}
          onClick={() => onComplete?.({ displayName: displayName.trim(), variant, seed })}
          className="ring-focus group/submit mt-4 flex h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-fg text-sm font-medium text-ink-950 transition-colors duration-150 hover:bg-fg-2 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {submitLabel}
          <ArrowRight aria-hidden className="size-4 transition-transform duration-150 group-hover/submit:translate-x-0.5" />
        </button>
      </div>
    </MotionConfig>
  );
}
