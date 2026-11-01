/* Vendored from kokonutui components/kokonutui/ai-model-selector.tsx. MIT.
 * source: kokonut-labs/kokonutui/components/kokonutui/ai-model-selector.tsx — trimmed: dark only, tokens only, click-and-keyboard effort track. */

import { Check, ChevronDown } from "lucide-react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { useId, useRef, useState } from "react";
import { cn } from "../../lib/cn.ts";

export interface EffortLevel { readonly id: string; readonly label: string; readonly hint?: string }
export interface ModelOption {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly efforts: EffortLevel[]; // lowest first
  readonly defaultEffort?: string;
  /**
   * Shown but not selectable. Added for a value the setting can hold but nothing
   * can run: listing it is honest, offering it as a choice is not.
   */
  readonly disabled?: boolean;
}
export interface ModelSelection { readonly model: string; readonly effort: string }
export interface AIModelSelectorProps {
  readonly models?: ModelOption[];
  readonly value?: ModelSelection;
  readonly defaultValue?: ModelSelection;
  readonly onChange?: (value: ModelSelection) => void;
  readonly defaultOpen?: boolean;
  readonly className?: string;
}

const EASE_OUT = [0.23, 1, 0.32, 1] as const;
const LOW: EffortLevel = { id: "low", label: "Low", hint: "Answers right away. Best for quick edits and lookups." };
const MEDIUM: EffortLevel = { id: "medium", label: "Medium", hint: "Thinks briefly first. A good default for most work." };
const HIGH: EffortLevel = { id: "high", label: "High", hint: "Thinks longer on hard problems. Slower, uses more tokens." };
const MAX: EffortLevel = { id: "max", label: "Max", hint: "No limit on thinking. For the hardest tasks only." };

const DEMO_MODELS: ModelOption[] = [
  { id: "opus", name: "Claude Opus 5.5", description: "Most capable, for complex work", efforts: [LOW, MEDIUM, HIGH, MAX], defaultEffort: "high" },
  { id: "sonnet", name: "Claude Sonnet 5.5", description: "Fast and capable for everyday tasks", efforts: [LOW, MEDIUM, HIGH], defaultEffort: "medium" },
  { id: "haiku", name: "Claude Haiku 5.5", description: "Fastest, for quick answers", efforts: [LOW, MEDIUM], defaultEffort: "low" },
  { id: "gpt", name: "GPT-5.6", description: "Strong at agentic coding", efforts: [LOW, MEDIUM, HIGH], defaultEffort: "medium" },
];

const effortIndex = (model: ModelOption, effort: string): number => Math.max(0, model.efforts.findIndex((level) => level.id === effort));

/** Keep the same level if the new model has it, else the same relative height. */
const carryEffort = (from: ModelOption, to: ModelOption, effort: string): string => {
  if (to.efforts.some((level) => level.id === effort)) return effort;
  const share = from.efforts.length > 1 ? effortIndex(from, effort) / (from.efforts.length - 1) : 0;
  const index = Math.round(share * (to.efforts.length - 1));
  return to.efforts[index]?.id ?? to.defaultEffort ?? to.efforts[0].id;
};
/** Rising bars that fill to the current effort, like a signal meter. */
const EffortGlyph = ({ count, level }: { readonly count: number; readonly level: number }) => (
  <span aria-hidden className="flex h-3 items-end gap-[2px]">
    {Array.from({ length: count }, (_, i) => (
      <span
        key={i}
        className={cn("w-[3px] rounded-[1px] transition-colors duration-200", i <= level ? "bg-fg-2" : "bg-line-2")}
        style={{ height: `${((i + 1) / count) * 100}%` }}
      />
    ))}
  </span>
);
/** A detent track: click a stop or use the arrow keys. */
const EffortTrack = ({ levels, value, onChange, labelId }: {
  readonly levels: EffortLevel[];
  readonly value: number;
  readonly onChange: (index: number) => void;
  readonly labelId: string;
}) => {
  const count = levels.length;
  const onKeyDown = (event: React.KeyboardEvent) => {
    const moves: Record<string, number> = { ArrowLeft: value - 1, ArrowDown: value - 1, ArrowRight: value + 1, ArrowUp: value + 1, Home: 0, End: count - 1 };
    if (!(event.key in moves)) return;
    event.preventDefault();
    onChange(Math.min(count - 1, Math.max(0, moves[event.key])));
  };

  return (
    <div role="slider" tabIndex={0} aria-labelledby={labelId} aria-valuemin={0} aria-valuemax={count - 1} aria-valuenow={value}
      aria-valuetext={levels[value]?.label} onKeyDown={onKeyDown}
      className="ring-focus h-8 cursor-pointer select-none rounded-lg bg-white/5 p-0.5">
      <div className="relative flex h-full">
        {/* The thumb glides between stops, and resizes with the level count. */}
        <span
          aria-hidden
          className="absolute inset-y-0 left-0 rounded-md bg-ink-700 ring-1 ring-inset ring-line-2 transition-[translate,width] duration-250 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none"
          style={{ translate: `${value * 100}% 0`, width: `${100 / count}%` }}
        />
        {levels.map((level, index) => (
          <button key={level.id} type="button" onClick={() => onChange(index)}
            className={cn("relative flex flex-1 items-center justify-center text-xs transition-colors duration-150", index === value ? "font-medium text-fg" : "text-fg-3")}>
            {level.label}
          </button>
        ))}
      </div>
    </div>
  );
};
export default function AIModelSelector({
  models = DEMO_MODELS, value: valueProp, defaultValue, onChange, defaultOpen = false, className,
}: AIModelSelectorProps) {
  const first = models.find((item) => item.disabled !== true) ?? models[0];
  const [inner, setInner] = useState<ModelSelection>(defaultValue ?? { model: first.id, effort: first.defaultEffort ?? first.efforts[0].id });
  const value = valueProp ?? inner;
  const model = models.find((item) => item.id === value.model) ?? first;
  const level = effortIndex(model, value.effort);
  const effort = model.efforts[level];
  const [open, setOpen] = useState(defaultOpen);
  const rootRef = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const effortLabelId = useId();

  const commit = (next: ModelSelection) => {
    if (valueProp === undefined) setInner(next);
    onChange?.(next);
  };

  return (
    <MotionConfig reducedMotion="user">
      <div
        data-vendored
        ref={rootRef}
        className={cn("w-full max-w-sm", className)}
        onKeyDown={(event) => {
          if (event.key === "Escape") setOpen(false);
        }}
      >
        <div className="relative flex h-11 items-center rounded-xl bg-white/5 px-1.5">
          <button
            type="button"
            aria-controls={panelId}
            aria-expanded={open}
            aria-label={`Model: ${model.name}, ${effort?.label} effort. Change`}
            className={cn("ring-focus flex h-8 items-center gap-2 rounded-lg px-2 text-xs text-fg-2 transition-colors duration-150 hover:bg-white/10", open && "bg-white/10")}
            onClick={() => setOpen((current) => !current)}
          >
            <span className="font-medium">{model.name}</span>
            <span className="flex items-center gap-1.5 text-fg-3">
              <EffortGlyph count={model.efforts.length} level={level} />
              {effort?.label}
            </span>
            <ChevronDown aria-hidden className={cn("size-3 text-fg-4 transition-transform duration-200 ease-[cubic-bezier(0.23,1,0.32,1)]", open && "rotate-180")} />
          </button>
          <AnimatePresence>
            {open && (
              <motion.div
                id={panelId}
                className="pop-shadow absolute bottom-full left-0 z-10 mb-2 w-72 origin-bottom-left rounded-xl border border-line bg-ink-850 p-1"
                initial={{ opacity: 0, scale: 0.97, y: 4 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.97, y: 4 }}
                transition={{ duration: 0.16, ease: EASE_OUT }}
              >
                <div aria-label="Model" role="radiogroup">
                  {models.map((option) => {
                    const selected = option.id === model.id;
                    const disabled = option.disabled === true;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        aria-disabled={disabled}
                        disabled={disabled}
                        tabIndex={selected ? 0 : -1}
                        className={cn(
                          "flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors duration-150 focus-visible:bg-white/5",
                          disabled ? "cursor-not-allowed opacity-55" : "hover:bg-white/5",
                        )}
                        onClick={() => {
                          if (disabled) return;
                          commit({ model: option.id, effort: carryEffort(model, option, value.effort) });
                        }}
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm text-fg">{option.name}</span>
                          {option.description !== undefined && <span className="block truncate text-xs text-fg-3">{option.description}</span>}
                        </span>
                        <span className="flex size-4 shrink-0 items-center justify-center">
                          {selected && <Check aria-hidden className="size-4 text-fg" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <div className="mx-1.5 my-1 border-t border-line" />
                <div className="px-1.5 pb-2 pt-1.5">
                  <div className="mb-2 flex items-baseline justify-between">
                    <p className="text-xs font-medium text-fg" id={effortLabelId}>Effort</p>
                    <p className="text-[11px] text-fg-4 [@media(hover:none)]:hidden">← → to adjust</p>
                  </div>
                  <EffortTrack
                    labelId={effortLabelId}
                    levels={model.efforts}
                    onChange={(index) => commit({ model: model.id, effort: model.efforts[index].id })}
                    value={level}
                  />
                  <p className="mt-2 h-8 text-xs leading-4 text-fg-3">{effort?.hint}</p>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </MotionConfig>
  );
}
