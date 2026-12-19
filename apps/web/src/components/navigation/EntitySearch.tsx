import { Search } from "lucide-react";
import { useId, useMemo, useRef, useState } from "react";

import { cn } from "@/lib/utils";

import type { EntityOption } from "@/lib/entities";

/**
 * Search-and-jump combobox (WAI-ARIA combobox with a listbox popup).
 * Arrow keys move, Enter selects, Escape closes. Used by both the 3D village
 * and the geographic map so search behaves the same in each.
 */
export function EntitySearch({
  options,
  onSelect,
  placeholder = "Find a centre, shelter, van or volunteer",
  tone = "page",
  className,
}: {
  options: EntityOption[];
  onSelect: (option: EntityOption) => void;
  placeholder?: string;
  tone?: "page" | "scene";
  className?: string;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q ? options.filter((o) => `${o.label} ${o.detail} ${o.group}`.toLowerCase().includes(q)) : options;
    return list.slice(0, 12);
  }, [options, query]);

  const choose = (o: EntityOption | undefined) => {
    if (!o) return;
    onSelect(o);
    setQuery("");
    setOpen(false);
    inputRef.current?.blur();
  };

  const scene = tone === "scene";
  return (
    <div className={cn("relative", className)}>
      <Search
        className={cn(
          "pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2",
          scene ? "text-slate-400" : "text-ink-3",
        )}
        aria-hidden
      />
      <input
        ref={inputRef}
        type="search"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && results[active] ? `${listId}-${active}` : undefined}
        aria-label="Search locations and entities"
        placeholder={placeholder}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 120)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setOpen(true);
            setActive((i) => Math.min(results.length - 1, i + 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((i) => Math.max(0, i - 1));
          } else if (e.key === "Enter") {
            e.preventDefault();
            choose(results[active]);
          } else if (e.key === "Escape") {
            // Keep Escape local: the village uses it to return to the overview.
            e.preventDefault();
            setOpen(false);
          }
        }}
        className={cn(
          "tap h-8 w-full rounded-md border pl-8 pr-2 text-[13.5px] outline-none",
          scene
            ? "border-white/10 bg-white/[0.06] text-white placeholder:text-slate-400 focus:border-sky-300/60"
            : "border-line-strong bg-surface text-ink placeholder:text-ink-3 focus:border-route",
        )}
      />
      {open && (
        <ul
          id={listId}
          role="listbox"
          aria-label="Matching entities"
          className={cn(
            "absolute left-0 right-0 top-[calc(100%+4px)] z-[1000] max-h-80 overflow-y-auto rounded-md border py-1 shadow-lg",
            scene ? "border-white/10 bg-[#0e1a2e] text-slate-100" : "border-line bg-surface text-ink",
          )}
        >
          {results.length === 0 ? (
            <li className={cn("px-3 py-2 text-[13px]", scene ? "text-slate-400" : "text-ink-3")}>No matches.</li>
          ) : (
            results.map((o, i) => (
              <li
                key={`${o.kind}:${o.id}`}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                onMouseDown={(e) => {
                  e.preventDefault();
                  choose(o);
                }}
                onMouseEnter={() => setActive(i)}
                className={cn(
                  "tap flex cursor-pointer items-baseline justify-between gap-3 px-3 py-1.5 text-[13.5px]",
                  i === active && (scene ? "bg-white/[0.08]" : "bg-sunken"),
                )}
              >
                <span className="min-w-0">
                  <span className="block truncate font-semibold">{o.label}</span>
                  <span className={cn("block truncate text-[12px]", scene ? "text-slate-400" : "text-ink-3")}>
                    {o.detail}
                  </span>
                </span>
                <span className={cn("shrink-0 text-[11.5px]", scene ? "text-slate-400" : "text-ink-3")}>{o.group}</span>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
