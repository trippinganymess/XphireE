"use client";

import type {
  InputHTMLAttributes,
  ReactNode,
  TextareaHTMLAttributes
} from "react";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { cn } from "@/lib/utils";

type TextFieldProps = InputHTMLAttributes<HTMLInputElement> & {
  id: string;
  label: string;
  hint?: ReactNode;
  error?: string | null;
};

export function TextField({
  id,
  label,
  hint,
  error,
  className,
  ...props
}: TextFieldProps) {
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-xs font-medium text-slate-700">
        {label}
      </label>
      <Input
        id={id}
        className={className}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        {...props}
      />
      {hint ? (
        <p id={hintId} className="text-[11px] text-slate-500">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} role="alert" className="text-[11px] text-rose-700">
          {error}
        </p>
      ) : null}
    </div>
  );
}

type TextareaFieldProps = TextareaHTMLAttributes<HTMLTextAreaElement> & {
  id: string;
  label: string;
  hint?: ReactNode;
  error?: string | null;
};

export function TextareaField({
  id,
  label,
  hint,
  error,
  className,
  ...props
}: TextareaFieldProps) {
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-xs font-medium text-slate-700">
        {label}
      </label>
      <Textarea
        id={id}
        className={className}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        {...props}
      />
      {hint ? (
        <p id={hintId} className="text-[11px] text-slate-500">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} role="alert" className="text-[11px] text-rose-700">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function ListField({
  id,
  label,
  hint,
  values,
  onChange,
  placeholder,
  addLabel = "Add item"
}: {
  id: string;
  label: string;
  hint?: ReactNode;
  values: string[];
  onChange: (values: string[]) => void;
  placeholder?: string;
  addLabel?: string;
}) {
  return (
    <fieldset id={id} className="flex flex-col gap-2">
      <legend className="text-xs font-medium text-slate-700">{label}</legend>
      {hint ? <p className="text-[11px] text-slate-500">{hint}</p> : null}
      {values.length === 0 ? (
        <p className="text-[11px] text-slate-400">No items yet.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {values.map((value, index) => (
            <li key={index} className="flex items-center gap-2">
              <Input
                aria-label={`${label} item ${index + 1}`}
                value={value}
                placeholder={placeholder}
                onChange={(event) => {
                  const next = [...values];
                  next[index] = event.target.value;
                  onChange(next);
                }}
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={`Remove ${label} item ${index + 1}`}
                onClick={() =>
                  onChange(values.filter((_, itemIndex) => itemIndex !== index))
                }
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onChange([...values, ""])}
        >
          {addLabel}
        </Button>
      </div>
    </fieldset>
  );
}

export function Alert({
  variant = "info",
  children,
  className
}: {
  variant?: "success" | "error" | "info";
  children: ReactNode;
  className?: string;
}) {
  const styles: Record<"success" | "error" | "info", string> = {
    success: "border-emerald-200 bg-emerald-50 text-emerald-900",
    error: "border-rose-200 bg-rose-50 text-rose-900",
    info: "border-sky-200 bg-sky-50 text-sky-900"
  };

  return (
    <div
      role={variant === "error" ? "alert" : "status"}
      aria-live={variant === "success" ? "polite" : undefined}
      className={cn(
        "rounded-md border px-3 py-2 text-xs",
        styles[variant],
        className
      )}
    >
      {children}
    </div>
  );
}
