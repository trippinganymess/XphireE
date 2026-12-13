import type { InputHTMLAttributes, TextareaHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

// text-input — 8px radius, hairline-strong outline, white card surface.
const fieldClassName =
  "flex w-full rounded-md border border-hairline-strong bg-surface-card px-4 text-body-sm text-ink transition-colors placeholder:text-muted-soft focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/25 focus-visible:outline-none disabled:opacity-50";

export function Input({
  className,
  ...props
}: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input className={cn(fieldClassName, "h-11 py-2", className)} {...props} />
  );
}

export function Textarea({
  className,
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      className={cn(fieldClassName, "min-h-24 py-3", className)}
      {...props}
    />
  );
}
