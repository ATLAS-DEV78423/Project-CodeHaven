import { useId, useState, type InputHTMLAttributes } from "react";
import { Eye, EyeOff, CircleAlert } from "lucide-react";
import { cn } from "../lib/cn.ts";

const INPUT =
  "ring-focus h-[46px] w-full rounded-[8px] border bg-ink-780 px-3.5 text-sm text-fg placeholder:text-fg-4 transition-colors duration-150 hover:bg-ink-770 focus:bg-ink-770";

export interface FieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "id"> {
  readonly label: string;
  readonly hint?: string;
  /** When set, the hint is replaced by this message and the border turns red. */
  readonly error?: string;
}

/** Label above, control, then one line of help. The placeholder is never the label. */
export const Field = ({ label, hint, error, className, ...rest }: FieldProps) => {
  const id = useId();
  const describedBy = error !== undefined || hint !== undefined ? `${id}-note` : undefined;

  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <label htmlFor={id} className="text-[12px] font-medium leading-none text-fg-2">
        {label}
      </label>
      <input
        id={id}
        aria-invalid={error !== undefined}
        aria-describedby={describedBy}
        className={cn(INPUT, error !== undefined ? "border-danger/60" : "border-line")}
        {...rest}
      />
      {(error ?? hint) !== undefined && (
        <p
          id={describedBy}
          className={cn(
            "flex items-center gap-1.5 text-[12px] leading-snug",
            error !== undefined ? "text-danger" : "text-fg-4",
          )}
        >
          {error !== undefined && <CircleAlert aria-hidden size={13} />}
          {error ?? hint}
        </p>
      )}
    </div>
  );
};

/** The password field, with the reveal toggle the reference shows. */
export const PasswordField = ({ label, hint, error, ...rest }: FieldProps) => {
  const id = useId();
  const [shown, setShown] = useState(false);
  const noteId = `${id}-note`;

  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="text-[12px] font-medium leading-none text-fg-2">
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          type={shown ? "text" : "password"}
          aria-invalid={error !== undefined}
          aria-describedby={error !== undefined || hint !== undefined ? noteId : undefined}
          className={cn(
            INPUT,
            "pr-11",
            error !== undefined ? "border-danger/60" : "border-line",
          )}
          {...rest}
        />
        <button
          type="button"
          onClick={() => setShown((value) => !value)}
          aria-label={shown ? "Hide password" : "Show password"}
          aria-pressed={shown}
          className="ring-focus absolute right-1.5 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-[6px] text-fg-4 transition-colors hover:text-fg-2"
        >
          {shown ? <EyeOff aria-hidden size={16} /> : <Eye aria-hidden size={16} />}
        </button>
      </div>
      {(error ?? hint) !== undefined && (
        <p
          id={noteId}
          className={cn(
            "flex items-center gap-1.5 text-[12px] leading-snug",
            error !== undefined ? "text-danger" : "text-fg-4",
          )}
        >
          {error !== undefined && <CircleAlert aria-hidden size={13} />}
          {error ?? hint}
        </p>
      )}
    </div>
  );
};
