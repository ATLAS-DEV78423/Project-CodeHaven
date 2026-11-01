import { useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { cn } from "../lib/cn.ts";
import { completedCode } from "./code.ts";

export interface CodeInputProps {
  readonly length?: number;
  readonly onComplete?: (code: string) => void;
  readonly invalid?: boolean;
}

/**
 * Six boxes. Each box is its own input so a screen reader reads one digit at a
 * time, paste fills the row, and backspace walks backwards.
 */
export const CodeInput = ({ length = 6, onComplete, invalid = false }: CodeInputProps) => {
  const [digits, setDigits] = useState<string[]>(() => Array.from({ length }, () => ""));
  const inputs = useRef<Array<HTMLInputElement | null>>([]);

  const commit = (next: string[]): void => {
    setDigits(next);
    // The completeness rule is `completedCode`'s, and it is a module of its own
    // because this line was once wrong in a way nothing here could show.
    const code = completedCode(next);
    if (code !== null) onComplete?.(code);
  };

  const setAt = (index: number, value: string): void => {
    const next = [...digits];
    next[index] = value;
    commit(next);
  };

  const handleChange = (index: number, raw: string): void => {
    const digit = raw.replace(/\D/g, "").slice(-1);
    setAt(index, digit);
    if (digit !== "") {
      inputs.current[index + 1]?.focus();
    }
  };

  const handleKey = (index: number, event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === "Backspace" && digits[index] === "") {
      inputs.current[index - 1]?.focus();
    }
    if (event.key === "ArrowLeft") inputs.current[index - 1]?.focus();
    if (event.key === "ArrowRight") inputs.current[index + 1]?.focus();
  };

  const handlePaste = (event: ClipboardEvent<HTMLInputElement>): void => {
    const pasted = event.clipboardData.getData("text").replace(/\D/g, "").slice(0, length);
    if (pasted === "") return;
    event.preventDefault();
    const next = Array.from({ length }, (_, index) => pasted[index] ?? "");
    commit(next);
    inputs.current[Math.min(pasted.length, length - 1)]?.focus();
  };

  return (
    <fieldset>
      <legend className="sr-only">Verification code</legend>
      <div className="flex justify-between gap-2">
        {digits.map((digit, index) => (
          <input
            // The row is fixed and never reordered, so the index is the identity.
            // biome-ignore lint/suspicious/noArrayIndexKey: fixed-length digit row
            key={index}
            ref={(element) => {
              inputs.current[index] = element;
            }}
            value={digit}
            onChange={(event) => handleChange(index, event.target.value)}
            onKeyDown={(event) => handleKey(index, event)}
            onPaste={handlePaste}
            inputMode="numeric"
            autoComplete={index === 0 ? "one-time-code" : "off"}
            maxLength={1}
            aria-label={`Digit ${index + 1} of ${length}`}
            aria-invalid={invalid}
            className={cn(
              "ring-focus h-[52px] w-full rounded-[8px] border bg-ink-780 text-center text-[18px] font-medium tabular-nums text-fg transition-colors",
              invalid ? "border-danger/60" : "border-line focus:border-violet-500",
            )}
          />
        ))}
      </div>
    </fieldset>
  );
};
