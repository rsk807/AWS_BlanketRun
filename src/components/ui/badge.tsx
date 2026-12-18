import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium transition-colors",
  {
    variants: {
      variant: {
        ice: "bg-ice-500/12 text-ice-300",
        amber: "bg-amber-500/14 text-amber-300",
        critical: "bg-red-500/16 text-red-300",
        success: "bg-emerald-500/14 text-emerald-300",
        outline: "bg-white/[0.05] text-slate-300",
      },
    },
    defaultVariants: {
      variant: "ice",
    },
  }
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <div className={cn(badgeVariants({ variant }), className)} {...props} />
  );
}

export { Badge, badgeVariants };
