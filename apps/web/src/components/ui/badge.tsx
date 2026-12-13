import { cva, type VariantProps } from "class-variance-authority";
import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

// badge-pill — 11px / 600 / 0.88px tracking, uppercase, pill radius.
const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-caption-uppercase uppercase",
  {
    variants: {
      variant: {
        default: "bg-surface-strong text-ink",
        active:
          "bg-semantic-success/10 text-semantic-success ring-1 ring-semantic-success/25 ring-inset",
        missing: "bg-canvas-soft text-body ring-1 ring-hairline-strong ring-inset",
        degraded:
          "bg-semantic-error/10 text-semantic-error ring-1 ring-semantic-error/25 ring-inset",
        mock: "bg-canvas-soft text-muted ring-1 ring-hairline ring-inset",
        // Ink inversion is the strongest emphasis — pricing-tier-featured logic.
        tierA: "bg-ink text-canvas"
      }
    },
    defaultVariants: {
      variant: "default"
    }
  }
);

export interface BadgeProps
  extends HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <span className={cn(badgeVariants({ variant }), className)} {...props} />
  );
}
