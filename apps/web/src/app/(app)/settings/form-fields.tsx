"use client";

import {
  useState,
  type InputHTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
  type TextareaHTMLAttributes
} from "react";
import { AlertCircle, CheckCircle2, Info, Plus, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { cn } from "@/lib/utils";

type TextFieldProps = InputHTMLAttributes<HTMLInputElement> & {
  id: string;
  label: string;
  hint?: ReactNode;
  error?: string | null;
  labelAction?: ReactNode;
};

export function TextField({
  id,
  label,
  hint,
  error,
  labelAction,
  className,
  required,
  ...props
}: TextFieldProps) {
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-caption font-medium text-ink">
          {label}
          {required ? (
            <span className="ml-0.5 text-semantic-error" aria-hidden>
              *
            </span>
          ) : null}
        </label>
        {labelAction}
      </div>
      <Input
        id={id}
        required={required}
        className={cn(
          error && "border-semantic-error focus-visible:border-semantic-error focus-visible:ring-semantic-error/25",
          className
        )}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        {...props}
      />
      {hint ? (
        <p id={hintId} className="text-caption leading-relaxed text-muted">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} role="alert" className="text-caption font-medium text-semantic-error">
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
  labelAction?: ReactNode;
};

export function TextareaField({
  id,
  label,
  hint,
  error,
  labelAction,
  className,
  required,
  ...props
}: TextareaFieldProps) {
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-caption font-medium text-ink">
          {label}
          {required ? (
            <span className="ml-0.5 text-semantic-error" aria-hidden>
              *
            </span>
          ) : null}
        </label>
        {labelAction}
      </div>
      <Textarea
        id={id}
        required={required}
        className={cn(
          error && "border-semantic-error focus-visible:border-semantic-error focus-visible:ring-semantic-error/25",
          className
        )}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        {...props}
      />
      {hint ? (
        <p id={hintId} className="text-caption leading-relaxed text-muted">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} role="alert" className="text-caption font-medium text-semantic-error">
          {error}
        </p>
      ) : null}
    </div>
  );
}

const TAG_TONE_STYLES: Record<"default" | "positive" | "negative", string> = {
  default: "border-hairline-strong bg-canvas-soft text-ink",
  positive: "border-semantic-success/30 bg-semantic-success/10 text-semantic-success",
  negative: "border-semantic-error/30 bg-semantic-error/10 text-semantic-error"
};

export function TagListField({
  id,
  label,
  hint,
  values,
  onChange,
  placeholder,
  addLabel = "Add",
  tone = "default"
}: {
  id: string;
  label: string;
  hint?: ReactNode;
  values: string[];
  onChange: (values: string[]) => void;
  placeholder?: string;
  addLabel?: string;
  tone?: "default" | "positive" | "negative";
}) {
  const [draft, setDraft] = useState("");
  const inputId = `${id}-input`;

  function addDraft() {
    const trimmed = draft.trim();
    if (!trimmed) return;
    const exists = values.some(
      (item) => item.trim().toLowerCase() === trimmed.toLowerCase()
    );
    if (!exists) {
      onChange([...values, trimmed]);
    }
    setDraft("");
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      addDraft();
    } else if (event.key === "Backspace" && draft === "" && values.length > 0) {
      onChange(values.slice(0, -1));
    }
  }

  return (
    <fieldset id={id} className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={inputId} className="text-caption font-medium text-ink">
          {label}
        </label>
        {values.length > 0 ? (
          <span className="font-mono text-code text-muted">
            {values.length}
          </span>
        ) : null}
      </div>

      <div className="flex gap-2">
        <Input
          id={inputId}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          className="h-9 text-body-sm"
        />
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={addDraft}
          disabled={draft.trim().length === 0}
          className="h-9 shrink-0"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden />
          {addLabel}
        </Button>
      </div>

      {values.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5 pt-0.5" aria-label={label}>
          {values.map((value, index) => (
            <li
              key={`${value}-${index}`}
              className={cn(
                "inline-flex max-w-full items-center gap-1.5 rounded-full border py-1 pl-3 pr-1.5 text-caption font-medium",
                TAG_TONE_STYLES[tone]
              )}
            >
              <span className="truncate leading-5">{value}</span>
              <button
                type="button"
                aria-label={`Remove ${label} item ${index + 1}`}
                onClick={() =>
                  onChange(values.filter((_, itemIndex) => itemIndex !== index))
                }
                className="inline-flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted transition-colors hover:bg-surface-strong hover:text-ink focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none"
              >
                <X className="h-3 w-3" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-caption text-muted-soft">
          Press Enter or click {addLabel} to add.
        </p>
      )}

      {hint ? (
        <p className="text-caption leading-relaxed text-muted">{hint}</p>
      ) : null}
    </fieldset>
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
      <div className="flex items-center justify-between gap-2">
        <legend className="text-caption font-medium text-ink">{label}</legend>
        {values.length > 0 ? (
          <span className="font-mono text-code text-muted">
            {values.length}
          </span>
        ) : null}
      </div>
      {hint ? (
        <p className="text-caption leading-relaxed text-muted">{hint}</p>
      ) : null}
      {values.length === 0 ? (
        <p className="rounded-md border border-dashed border-hairline-strong bg-canvas-soft px-3 py-2 text-caption text-muted">
          No items yet.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {values.map((value, index) => (
            <li key={index} className="flex items-center gap-2">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xs border border-hairline bg-canvas-soft font-mono text-code text-muted">
                {index + 1}
              </span>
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
                className="shrink-0 text-muted hover:text-semantic-error"
                onClick={() =>
                  onChange(values.filter((_, itemIndex) => itemIndex !== index))
                }
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden />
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
          <Plus className="h-3.5 w-3.5" aria-hidden />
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
    info: "border-hairline bg-canvas-soft text-ink"
  };

  const Icon =
    variant === "success"
      ? CheckCircle2
      : variant === "error"
        ? AlertCircle
        : Info;

  return (
    <div
      role={variant === "error" ? "alert" : "status"}
      aria-live={variant === "success" ? "polite" : undefined}
      className={cn(
        "flex items-start gap-2 rounded-md border px-3.5 py-2.5 text-body-sm",
        styles[variant],
        className
      )}
    >
      <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
