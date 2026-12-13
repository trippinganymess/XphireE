import { cva, type VariantProps } from "class-variance-authority";
import type { ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-md text-button font-medium transition-colors focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-2 focus-visible:ring-offset-canvas focus-visible:outline-none disabled:pointer-events-none disabled:opacity-45",
  {
    variants: {
      variant: {
        // button-primary — Cursor Orange stays scarce: one primary action per view.
        default: "bg-primary text-on-primary hover:bg-primary-active",
        secondary:
          "border border-hairline-strong bg-surface-card text-ink hover:bg-canvas-soft",
        outline:
          "border border-hairline-strong bg-transparent text-ink hover:bg-surface-card",
        destructive: "bg-semantic-error text-on-primary hover:opacity-90",
        ghost: "text-body hover:bg-surface-strong hover:text-ink"
      },
      size: {
        default: "h-10 px-[18px]",
        sm: "h-8 px-3 text-caption",
        lg: "h-11 px-5"
      }
    },
    defaultVariants: {
      variant: "default",
      size: "default"
    }
  }
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export function Button({ className, variant, size, ...props }: ButtonProps) {
  return (
    <button
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
}
