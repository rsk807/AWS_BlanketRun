import { Link } from "@tanstack/react-router";
import { LogIn, LogOut, UserPlus } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { signOutSession } from "@/lib/api-session";
import { ROLE_LABEL, useAuthUser } from "@/lib/auth-session";
import { cn } from "@/lib/utils";

type Tone = "page" | "scene";

/** Two letters from the email's local part: "asha.rao@…" → "AR". Nothing else about the person is shown. */
function initials(email: string) {
  const local = email.split("@")[0] ?? "";
  const parts = local.split(/[._-]+/).filter(Boolean);
  const letters = parts.length > 1 ? parts[0][0] + parts[1][0] : local.slice(0, 2);
  return letters.toUpperCase() || "?";
}

/**
 * The account entry point for the top bar and the village toolbar.
 * Signed out: a quiet Sign in link (and, in the village, Create account),
 * returning to the page the visitor came from. Signed in: who you are, your
 * role, and Sign out.
 */
export function AccountMenu({ tone = "page", returnTo }: { tone?: Tone; returnTo?: string }) {
  const user = useAuthUser();
  const scene = tone === "scene";
  const search = returnTo ? { next: returnTo } : undefined;

  const quiet = cn(
    "tap inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-[14px] font-medium transition-colors",
    scene ? "text-slate-200 hover:bg-white/[0.08] hover:text-white" : "text-ink-2 hover:bg-sunken hover:text-ink",
  );

  if (!user) {
    return (
      <div className="flex items-center gap-0.5" data-tour="sign-in">
        <Link to="/login" search={search} className={quiet}>
          {scene && <LogIn className="size-4" aria-hidden />}
          <span className={cn(scene && "max-sm:sr-only")}>Sign in</span>
        </Link>
        {scene && (
          <Link
            to="/login"
            search={{ screen: "create", ...search }}
            title="Create account"
            className={cn(quiet, "max-lg:hidden")}
          >
            <UserPlus className="size-4" aria-hidden />
            <span className="max-[1699px]:sr-only">Create account</span>
          </Link>
        )}
      </div>
    );
  }
  return <SignedInMenu tone={tone} email={user.email} role={ROLE_LABEL[user.role]} />;
}

function SignedInMenu({ tone, email, role }: { tone: Tone; email: string; role: string }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const panelId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const scene = tone === "scene";

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative" data-tour="account">
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={`Account: ${email}, ${role}`}
        onClick={() => setOpen((v) => !v)}
        className={cn(
          "tap inline-flex h-9 cursor-pointer items-center gap-2 rounded-md pl-1 pr-2.5 text-[14px] font-medium transition-colors",
          scene ? "text-slate-200 hover:bg-white/[0.08]" : "text-ink-2 hover:bg-sunken",
          open && (scene ? "bg-white/[0.1] text-white" : "bg-sunken text-ink"),
        )}
      >
        <span
          aria-hidden
          className={cn(
            "inline-flex size-7 items-center justify-center rounded-md text-[12px] font-semibold",
            scene ? "bg-white/[0.12] text-white" : "bg-accent text-accent-ink",
          )}
        >
          {initials(email)}
        </span>
        <span className="max-md:hidden">{role}</span>
      </button>
      {open && (
        <div
          id={panelId}
          className={cn(
            "animate-fade-in absolute right-0 top-[calc(100%+6px)] z-[80] w-64 rounded-lg border p-1.5 shadow-[var(--shadow-pop)]",
            scene ? "border-white/10 bg-[#0e1a2e]" : "border-line bg-surface",
          )}
        >
          <div className="px-2.5 py-2">
            <p className={cn("truncate text-[14px] font-medium", scene ? "text-white" : "text-ink")}>{email}</p>
            <p className={cn("text-[13px]", scene ? "text-slate-400" : "text-ink-3")}>{role}</p>
          </div>
          <div className={cn("my-1 h-px", scene ? "bg-white/10" : "bg-line")} />
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void signOutSession().finally(() => {
                setBusy(false);
                setOpen(false);
              });
            }}
            className={cn(
              "tap flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-[14px] disabled:cursor-progress",
              scene ? "text-slate-100 hover:bg-white/[0.07]" : "text-ink hover:bg-sunken",
            )}
          >
            <LogOut className="size-4 shrink-0" aria-hidden />
            {busy ? "Signing out…" : "Sign out"}
          </button>
        </div>
      )}
    </div>
  );
}
