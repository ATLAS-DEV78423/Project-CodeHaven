import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

/** Join class names, letting a caller override a component's own utilities. */
export const cn = (...inputs: ClassValue[]): string => twMerge(clsx(inputs));
