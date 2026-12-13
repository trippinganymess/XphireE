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
      <label htmlFor={id} className="text-caption font-medium text-ink">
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
        <p id={hintId} className="text-caption text-muted">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} role="alert" className="text-caption text-semantic-error">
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
      <label htmlFor={id} className="text-caption font-medium text-ink">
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
        <p id={hintId} className="text-caption text-muted">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} role="alert" className="text-caption text-semantic-error">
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
      <legend className="text-caption font-medium text-ink">{label}</legend>
      {hint ? <p className="text-caption text-muted">{hint}</p> : null}
      {values.length === 0 ? (
        <p className="text-caption text-muted-soft">No items yet.</p>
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
    success: "border-semantic-success/30 bg-semantic-success/10 text-semantic-success",
    error: "border-semantic-error/30 bg-semantic-error/10 text-semantic-error",
    info: "border-hairline bg-canvas-soft text-body"
  };

  return (
    <div
      role={variant === "error" ? "alert" : "status"}
      aria-live={variant === "success" ? "polite" : undefined}
      className={cn(
        "rounded-md border px-3 py-2 text-body-sm",
        styles[variant],
        className
      )}
    >
      {children}
    </div>
  );
}
