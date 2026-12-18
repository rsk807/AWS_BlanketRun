import React from "react";

/** Folded blanket over a roofline: the Blanket Run mark. */
export function BrandMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
      <path d="M3 11.5 12 4l9 7.5" stroke="#7dd3fc" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="5.5" y="12.5" width="13" height="7.5" rx="1.4" fill="#f5a524" />
      <path d="M5.5 16.25h13" stroke="#0c1729" strokeWidth="1.2" strokeOpacity="0.55" />
    </svg>
  );
}
