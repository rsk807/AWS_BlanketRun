import { cn } from "@/lib/utils";

import { BRAND } from "./brand-assets";

/** The shelter mark (Logo 1): the compact application identity. */
export function BrandIcon({ className, decorative = true }: { className?: string; decorative?: boolean }) {
  return (
    <img
      src={BRAND.icon}
      width={BRAND.size.icon[0]}
      height={BRAND.size.icon[1]}
      alt={decorative ? "" : "Blanket Run"}
      decoding="async"
      draggable={false}
      className={cn("shrink-0 select-none object-contain", className)}
    />
  );
}

/** Text wordmark that echoes the delivery logo: "Blanket" in snow white, "Run" in ice blue. */
export function BrandWordmark({ className }: { className?: string }) {
  return (
    <span className={cn("font-extrabold tracking-[-0.02em] text-white", className)}>
      Blanket <span className="text-[#8cc8f5]">Run</span>
    </span>
  );
}
