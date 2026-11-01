/* Vendored from kokonutui components/kokonutui/ai-tool-approval.tsx. MIT.
 * source: kokonut-labs/kokonutui/components/kokonutui/ai-tool-approval.tsx — trimmed: no demo run, no output ticker. */

import { SquareTerminal, Wrench } from "lucide-react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { useEffect, useId, useRef, useState } from "react";
import { cn } from "../../lib/cn.ts";
import { slashBreak } from "../../lib/slash-break.tsx";

export type ToolCallState = "approval-requested" | "approval-responded" | "output-available" | "output-denied" | "output-error";

export interface ToolCall {
  readonly id: string;
  /** The tool's name, such as `bash` or `write_file`. */
  readonly tool: string;
  /** What the agent wants to do, in plain words: "Run a command". */
  readonly title: string;
  readonly input: string | Record<string, string | number | boolean>;
  readonly reason?: string;
  /** Destructive calls need a press and hold, and are never auto-approved. */
  readonly destructive?: boolean;
  readonly state: ToolCallState;
  readonly output?: string[];
}

export interface AIToolApprovalProps {
  /** The conversation's tool calls, oldest first. */
  readonly calls: ToolCall[];
  readonly onRespond?: (id: string, approved: boolean, always: boolean) => void;
  readonly className?: string;
  /**
   * Whether to offer "Always allow {tool}". Added because some gates have no
   * memory to remember a standing approval — a launch gate asks once per launch,
   * and a checkbox there would promise a persistence the caller does not have.
   * Defaults to true, which is the upstream behaviour.
   */
  readonly showAlwaysAllow?: boolean;
}

const EASE_OUT = [0.23, 1, 0.32, 1] as const;
const HOLD_MS = 900;

const DEMO_CALLS: ToolCall[] = [
  { id: "test", tool: "bash", title: "Run a command", input: "bun test --filter checkout",
    reason: "Check the checkout tests before changing the form.", state: "approval-requested",
    output: ["checkout/cart.test.ts  ✓ 6 passed", "7 tests, 1 failure (412ms)"] },
  { id: "clean", tool: "bash", title: "Run a command", input: "rm -rf .next && bun run build",
    reason: "Clear the stale build cache, then rebuild.", destructive: true, state: "approval-requested" },
];

const inputSummary = (input: ToolCall["input"]): string =>
  typeof input === "string" ? input : Object.entries(input).map(([key, value]) => `${key}: ${String(value)}`).join("  ");

const ToolInput = ({ input }: { readonly input: ToolCall["input"] }) =>
  typeof input === "string" ? (
    <pre className="whitespace-pre-wrap rounded-lg bg-white/5 px-3 py-2.5 font-mono text-[13px] leading-relaxed text-fg ring-1 ring-inset ring-white/10">
      <span aria-hidden className="select-none text-fg-4">$ </span>
      {slashBreak(input)}
    </pre>
  ) : (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 rounded-lg bg-white/5 px-3 py-2.5 text-[13px] ring-1 ring-inset ring-white/10">
      {Object.entries(input).map(([key, value]) => (
        <div key={key} className="contents">
          <dt className="text-fg-3">{key}</dt>
          <dd className="min-w-0 truncate font-mono text-fg">{String(value)}</dd>
        </div>
      ))}
    </dl>
  );

/** The red fill wipes across while held and runs back when let go early. */
const HoldToAllow = ({ onConfirm }: { readonly onConfirm: () => void }) => {
  const [holding, setHolding] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stop = () => {
    setHolding(false);
    if (timer.current !== null) clearTimeout(timer.current);
  };
  const start = () => {
    stop();
    setHolding(true);
    timer.current = setTimeout(() => { setHolding(false); onConfirm(); }, HOLD_MS);
  };
  useEffect(() => () => { if (timer.current !== null) clearTimeout(timer.current); }, []);

  return (
    <button
      type="button"
      aria-label="Allow. Press and hold to confirm"
      onBlur={stop}
      onContextMenu={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        if ((event.key === " " || event.key === "Enter") && !event.repeat) {
          event.preventDefault();
          start();
        }
      }}
      onKeyUp={(event) => {
        if (event.key === " " || event.key === "Enter") stop();
      }}
      onPointerCancel={stop}
      onPointerDown={(event) => { if (event.button === 0) start(); }}
      onPointerLeave={stop}
      onPointerUp={stop}
      className="ring-focus relative h-8 select-none overflow-hidden rounded-lg bg-danger/10 px-3 text-sm font-medium text-danger ring-1 ring-inset ring-danger/20"
    >
      Hold to allow
      <span
        aria-hidden
        className="absolute inset-0 flex items-center justify-center bg-danger text-ink-950"
        style={{
          clipPath: holding ? "inset(0 0 0 0)" : "inset(0 100% 0 0)",
          transition: holding ? `clip-path ${HOLD_MS}ms linear` : "clip-path 200ms cubic-bezier(0.23,1,0.32,1)",
        }}
      >
        Hold to allow
      </span>
    </button>
  );
};

interface ApprovalCardProps {
  readonly call: ToolCall;
  readonly onRespond: (approved: boolean, always: boolean) => void;
  readonly showAlwaysAllow: boolean;
}

const ApprovalCard = ({ call, onRespond, showAlwaysAllow }: ApprovalCardProps) => {
  const [always, setAlways] = useState(false);
  const titleId = useId();
  const alwaysId = useId();

  return (
    <section
      aria-labelledby={titleId}
      data-call-id={call.id}
      tabIndex={-1}
      onKeyDown={(event) => { if (event.key === "Escape") onRespond(false, false); }}
      className="ring-focus rounded-xl bg-ink-870 p-3 ring-1 ring-inset ring-line"
    >
      <header className="mb-2.5 flex items-center gap-2">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-white/10 text-fg-2">
          {call.tool === "bash" ? <SquareTerminal className="size-3.5" /> : <Wrench className="size-3.5" />}
        </span>
        <h3 className="text-sm font-medium text-fg" id={titleId}>{call.title}</h3>
        <span className="font-mono text-xs text-fg-4">{call.tool}</span>
        {call.destructive === true && (
          <span className="ml-auto rounded-md bg-danger/10 px-1.5 py-0.5 text-[11px] font-medium text-danger">Destructive</span>
        )}
      </header>

      <ToolInput input={call.input} />
      {call.reason !== undefined && <p className="mt-2 text-xs leading-relaxed text-fg-3">{call.reason}</p>}

      <div className="mt-3 flex items-center gap-2">
        {showAlwaysAllow && (
          <label className="flex items-center gap-1.5 text-xs text-fg-3" htmlFor={alwaysId}>
            <input id={alwaysId} type="checkbox" checked={always} onChange={(event) => setAlways(event.target.checked)} className="size-3.5 accent-violet-500" />
            Always allow {call.tool}
          </label>
        )}
        <div className="ml-auto flex items-center gap-1.5">
          <button type="button" onClick={() => onRespond(false, always)} className="ring-focus h-8 rounded-lg px-2.5 text-sm text-fg-2 transition-colors hover:bg-white/5 hover:text-fg">
            Deny
          </button>
          {call.destructive === true ? (
            <HoldToAllow onConfirm={() => onRespond(true, always)} />
          ) : (
            <button type="button" onClick={() => onRespond(true, always)} className="ring-focus h-8 rounded-lg bg-fg px-3 text-sm font-medium text-ink-950 transition-colors hover:bg-fg-2">
              Allow
            </button>
          )}
        </div>
      </div>
    </section>
  );
};

export default function AIToolApproval({ calls: callsProp, onRespond, className, showAlwaysAllow = true }: AIToolApprovalProps) {
  const [calls, setCalls] = useState(callsProp ?? DEMO_CALLS);
  const pending = calls.filter((call) => call.state === "approval-requested");
  const current = pending[0];

  const respond = (id: string, approved: boolean, always: boolean) => {
    setCalls((list) =>
      list.map((call) => (call.id === id ? { ...call, state: approved ? "output-available" : "output-denied" } : call)),
    );
    onRespond?.(id, approved, always);
  };

  return (
    <MotionConfig reducedMotion="user">
      <div data-vendored className={cn("w-full max-w-md", className)}>
        <div className="rounded-2xl bg-white/5 p-1.5">
          <AnimatePresence initial={false} mode="popLayout">
            {current !== undefined && (
              <motion.div key={current.id} initial={{ opacity: 0, y: 8, filter: "blur(2px)" }}
                animate={{ opacity: 1, y: 0, filter: "blur(0px)" }} exit={{ opacity: 0, y: -6, filter: "blur(2px)" }}
                transition={{ duration: 0.22, ease: EASE_OUT }}>
                {pending.length > 1 && (
                  <p className="px-2.5 pb-1.5 text-xs tabular-nums text-fg-3">1 of {pending.length} waiting</p>
                )}
                <ApprovalCard call={current} onRespond={(approved, always) => respond(current.id, approved, always)} showAlwaysAllow={showAlwaysAllow} />
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </MotionConfig>
  );
}
