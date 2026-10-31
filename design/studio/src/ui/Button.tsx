import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cn } from "../lib/cn.ts";

type Variant = "primary" | "social" | "secondary" | "danger";
type Size = "md" | "lg";

const VARIANT: Record<Variant, string> = {
  // The inverse of the page: the brightest thing on the form side.
  primary:
    "bg-fg text-ink-950 font-semibold hover:bg-white active:translate-y-px disabled:opacity-45 disabled:hover:bg-fg",
  social:
    "bg-ink-800 text-fg border border-line hover:bg-ink-770 hover:border-line-2 disabled:opacity-45",
  secondary:
    "bg-transparent text-fg-2 border border-line hover:bg-ink-800 hover:text-fg disabled:opacity-45",
  danger:
    "bg-transparent text-danger border border-danger/30 hover:bg-danger/10 disabled:opacity-45",
};

const SIZE: Record<Size, string> = {
  md: "h-10 px-4 text-[13px] rounded-[8px]",
  lg: "h-12 px-5 text-sm rounded-[8px]",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly variant?: Variant;
  readonly size?: Size;
  readonly block?: boolean;
  readonly icon?: ReactNode;
}

export const Button = ({
  variant = "primary",
  size = "lg",
  block = false,
  icon,
  className,
  children,
  type = "button",
  ...rest
}: ButtonProps) => (
  <button
    type={type}
    className={cn(
      "ring-focus inline-flex items-center justify-center gap-2 transition-[background-color,color,border-color,transform] duration-150 ease-[cubic-bezier(.2,.6,.2,1)] disabled:cursor-not-allowed",
      VARIANT[variant],
      SIZE[size],
      block && "w-full",
      className,
    )}
    {...rest}
  >
    {icon}
    {children}
  </button>
);
