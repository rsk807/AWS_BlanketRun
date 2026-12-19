import type { ForcedState, Screen } from "@/lib/auth-screens";

/**
 * Development-only controls for stepping through every sign-in screen and
 * state. Loaded only when `import.meta.env.DEV` is true, so production builds
 * do not contain this module at all.
 */
const SCREENS: { id: Screen; label: string }[] = [
  { id: "signin", label: "Sign in" },
  { id: "create", label: "Create account" },
  { id: "request", label: "Request access" },
  { id: "forgot", label: "Forgot password" },
  { id: "reset", label: "Reset code" },
  { id: "invite", label: "Invitation" },
  { id: "new-password", label: "Set password" },
  { id: "mfa", label: "MFA code" },
  { id: "mfa-setup", label: "MFA setup" },
  { id: "pending", label: "Pending approval" },
  { id: "suspended", label: "Account not active" },
  { id: "expired", label: "Session expired" },
  { id: "denied", label: "Access denied" },
];

export default function LoginPreviewControls({
  screen,
  setScreen,
  forced,
  setForced,
}: {
  screen: Screen;
  setScreen: (s: Screen) => void;
  forced: ForcedState;
  setForced: (f: ForcedState) => void;
}) {
  return (
    <aside
      aria-label="Development preview controls"
      className="fixed inset-x-3 bottom-3 z-20 mx-auto flex max-w-[1240px] flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-line bg-surface/92 px-3 py-2 text-[13px] shadow-[var(--shadow-pop)] backdrop-blur"
    >
      <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-ink-2">
        <span className="size-1.5 rounded-full bg-ink-3" aria-hidden />
        Development build
      </span>
      <label className="flex items-center gap-1.5 text-ink-2">
        Screen
        <select
          value={screen}
          onChange={(e) => setScreen(e.target.value as Screen)}
          className="tap h-8 rounded-md border border-line-strong bg-surface px-2 text-[13px] text-ink"
        >
          {SCREENS.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-1.5 text-ink-2">
        State
        <select
          value={forced}
          onChange={(e) => setForced(e.target.value as ForcedState)}
          className="tap h-8 rounded-md border border-line-strong bg-surface px-2 text-[13px] text-ink"
        >
          <option value="none">Normal</option>
          <option value="loading">Loading</option>
          <option value="error">Error</option>
        </select>
      </label>
    </aside>
  );
}
