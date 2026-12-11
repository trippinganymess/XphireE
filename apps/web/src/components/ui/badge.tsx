import { cva, type VariantProps } from "class-variance-authority";
import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium tracking-tight",
  {
    variants: {
      variant: {
        default: "border-slate-200 bg-slate-100 text-slate-800",
        active: "border-emerald-200 bg-emerald-50 text-emerald-800",
        missing: "border-amber-200 bg-amber-50 text-amber-800",
        degraded: "border-rose-200 bg-rose-50 text-rose-800",
        mock: "border-sky-200 bg-sky-50 text-sky-800",
        tierA: "border-teal-300 bg-teal-50 text-teal-900 font-semibold"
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
