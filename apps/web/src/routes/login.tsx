import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Clock3, Eye, EyeOff, Info, KeyRound, Loader2, Lock, MailCheck, ShieldCheck } from "lucide-react";
import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react";

import { BrandIcon, BrandWordmark } from "@/components/brand/BrandIcon";
import { AUTH_ENABLED, authAdapter } from "@/lib/auth-mode";
import { passwordProblems } from "@/lib/password-policy";
import { SITE_NAME } from "@/lib/site";
import { cn } from "@/lib/utils";

import type { AuthResult, ChallengeName } from "@/lib/auth-adapter";

/**
 * Sign-in design preview. Authentication is off (see lib/auth-mode.ts): these
 * screens validate input in the browser and never send it anywhere. They
 * show the intended Cognito flows: sign in, a volunteer's access request
 * (there is no self sign-up), forgotten password, invitation
 * with a first password, MFA (code and first-time setup), a volunteer
 * awaiting approval, an expired session and a denied page.
 *
 * Every submit goes through the AuthAdapter from lib/auth-mode.ts; in this
 * build that is the preview adapter, which never makes a network request.
 */
export const Route = createFileRoute("/login")({
  head: () => ({
    meta: [
      { title: AUTH_ENABLED ? `Sign in | ${SITE_NAME}` : `Sign in (preview) | ${SITE_NAME}` },
      {
        name: "description",
        content: AUTH_ENABLED
          ? "Sign in to Blanket Run."
          : "Preview of the Blanket Run sign-in screen. Sign-in is not connected yet.",
      },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: LoginPage,
});

type Screen =
  | "signin"
  | "request"
  | "forgot"
  | "reset"
  | "invite"
  | "new-password"
  | "mfa"
  | "mfa-setup"
  | "pending"
  | "expired"
  | "denied";

const SCREENS: { id: Screen; label: string }[] = [
  { id: "signin", label: "Sign in" },
  { id: "request", label: "Request access" },
  { id: "forgot", label: "Forgot password" },
  { id: "reset", label: "Reset code" },
  { id: "invite", label: "Invitation" },
  { id: "new-password", label: "Set password" },
  { id: "mfa", label: "MFA code" },
  { id: "mfa-setup", label: "MFA setup" },
  { id: "pending", label: "Pending approval" },
  { id: "expired", label: "Session expired" },
  { id: "denied", label: "Access denied" },
];

/** What carries over between screens: the email, and a Cognito challenge in progress. */
interface Flow {
  email: string;
  session: string;
  challenge: ChallengeName | null;
  secretCode?: string;
}

const CHALLENGE_SCREEN: Record<ChallengeName, Screen> = {
  NEW_PASSWORD_REQUIRED: "new-password",
  SOFTWARE_TOKEN_MFA: "mfa",
  MFA_SETUP: "mfa-setup",
};

/**
 * `?reason=expired|denied` opens those screens (where an app would redirect to),
 * and `?screen=request` opens the access request linked from the app menu.
 */
function screenFromReason(search: string): Screen | null {
  const params = new URLSearchParams(search);
  const reason = params.get("reason");
  if (reason === "expired") return "expired";
  if (reason === "denied") return "denied";
  return params.get("screen") === "request" ? "request" : null;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function Field({
  label,
  error,
  hint,
  children,
}: {
  label: string;
  error?: string;
  hint?: string;
  children: (ids: { id: string; describedBy?: string; invalid: boolean }) => ReactNode;
}) {
  const id = useId();
  const errId = `${id}-err`;
  const hintId = `${id}-hint`;
  const describedBy = [error ? errId : null, hint ? hintId : null].filter(Boolean).join(" ") || undefined;
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-[14px] font-medium text-ink">
        {label}
      </label>
      {children({ id, describedBy, invalid: !!error })}
      {hint && !error && (
        <p id={hintId} className="mt-1 text-[13px] text-ink-3">
          {hint}
        </p>
      )}
      {error && (
        <p id={errId} className="mt-1 text-[13px] font-medium text-short">
          {error}
        </p>
      )}
    </div>
  );
}

const inputClass = (invalid: boolean) =>
  cn(
    "h-11 w-full rounded-md border bg-surface/90 px-3 text-[16px] text-ink placeholder:text-ink-3 focus-visible:outline-2",
    invalid ? "border-short" : "border-line-strong",
  );

function PasswordInput({
  id,
  describedBy,
  invalid,
  value,
  onChange,
  autoComplete,
}: {
  id: string;
  describedBy?: string;
  invalid: boolean;
  value: string;
  onChange: (v: string) => void;
  autoComplete: "current-password" | "new-password";
}) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input
        id={id}
        type={show ? "text" : "password"}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete={autoComplete}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        className={cn(inputClass(invalid), "pr-20")}
      />
      <button
        type="button"
        onClick={() => setShow((v) => !v)}
        aria-pressed={show}
        aria-label={show ? "Hide password" : "Show password"}
        className="tap absolute inset-y-0 right-1 my-auto inline-flex h-9 cursor-pointer items-center gap-1.5 rounded px-2 text-[13px] font-medium text-ink-2 hover:text-ink"
      >
        {show ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
        {show ? "Hide" : "Show"}
      </button>
    </div>
  );
}

function Submit({ busy, children }: { busy: boolean; children: ReactNode }) {
  return (
    <button
      type="submit"
      disabled={busy}
      aria-busy={busy || undefined}
      className="tap inline-flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-md bg-accent text-[16px] font-medium text-accent-ink transition-opacity hover:opacity-90 disabled:cursor-progress disabled:opacity-80"
    >
      {busy && <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />}
      {busy ? "Please wait…" : children}
    </button>
  );
}

function TextLink({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="tap cursor-pointer font-medium text-route hover:underline">
      {children}
    </button>
  );
}

/** Shown instead of sending anything while authentication is off. */
function PreviewResult({ text }: { text: string }) {
  return (
    <p role="status" className="flex items-start gap-2 rounded-md bg-route-soft px-3 py-2 text-[14px] text-ink-2">
      <Info className="mt-0.5 size-4 shrink-0 text-route" aria-hidden />
      {text}
    </p>
  );
}

function AuthPanel({
  screen,
  setScreen,
  forcedState,
  flow,
  setFlow,
  notice,
  setNotice,
}: {
  screen: Screen;
  setScreen: (s: Screen) => void;
  forcedState: "none" | "loading" | "error";
  flow: Flow;
  setFlow: (update: (f: Flow) => Flow) => void;
  notice: string | null;
  setNotice: (n: string | null) => void;
}) {
  const navigate = useNavigate();
  const auth = authAdapter();
  const [email, setEmail] = useState(flow.email);
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  const [code, setCode] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [result, setResult] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const busy = forcedState === "loading" || pending;
  const formError =
    forcedState === "error"
      ? screen === "mfa" || screen === "mfa-setup"
        ? "That code didn't work. Check your authenticator app and try again."
        : screen === "request"
          ? "Your request didn't go through. Check your connection and try again."
          : "Email or password is incorrect. Check them and try again."
      : failure;

  const go = (s: Screen) => {
    setErrors({});
    setResult(null);
    setFailure(null);
    setScreen(s);
  };

  /** Moves to the screen an adapter result calls for. */
  const handle = (r: AuthResult, previewNext?: Screen, onDone?: () => void) => {
    switch (r.kind) {
      case "preview":
        // Nothing was sent. Design-flow steps still move on so every screen can be reviewed.
        if (previewNext) go(previewNext);
        else setResult(r.message);
        return;
      case "error":
        setFailure(r.message);
        return;
      case "code-sent":
        if (onDone) onDone();
        else go("reset");
        return;
      case "challenge":
        setFlow((f) => ({ ...f, session: r.session, challenge: r.challenge, secretCode: r.secretCode }));
        go(CHALLENGE_SCREEN[r.challenge]);
        return;
      case "signed-in":
        if (r.user.status === "PENDING") go("pending");
        else void navigate({ to: "/" });
        return;
    }
  };

  type Problems = Partial<Record<string, string>>;
  const submit = async (
    e: FormEvent,
    check: () => Problems,
    action: () => Promise<AuthResult>,
    previewNext?: Screen,
    onDone?: () => void,
  ) => {
    e.preventDefault();
    if (busy) return;
    setNotice(null);
    const found = Object.fromEntries(Object.entries(check()).filter((entry): entry is [string, string] => !!entry[1]));
    setErrors(found);
    setResult(null);
    if (Object.keys(found).length > 0) {
      const first = Object.keys(found)[0];
      (e.currentTarget as HTMLFormElement).querySelector<HTMLElement>(`[data-field="${first}"] input`)?.focus();
      return;
    }
    setFailure(null);
    setFlow((f) => ({ ...f, email: email.trim() || f.email }));
    setPending(true);
    let r: AuthResult;
    try {
      r = await action();
    } catch {
      r = { kind: "error", message: "Something went wrong. Check your connection and try again." };
    }
    setPending(false);
    handle(r, previewNext, onDone);
  };
  const challenge = (name: ChallengeName, extra: { newPassword?: string; code?: string }) =>
    auth.respondToChallenge({ session: flow.session, challenge: name, email: flow.email || email.trim(), ...extra });

  const emailCheck = (): Problems =>
    EMAIL.test(email.trim()) ? {} : { email: "Enter an email address like name@example.org." };
  const newPasswordCheck = (): Problems => {
    const out: Problems = {};
    const problems = passwordProblems(password);
    if (problems.length) out.password = `Use ${problems.join(", ")}.`;
    else if (password !== password2) out.password2 = "The two passwords don't match.";
    return out;
  };

  const heading = (title: string, sub: string) => (
    <div className="mb-5">
      <h2 className="text-[20px] font-medium text-ink">{title}</h2>
      <p className="mt-1 text-[14px] leading-relaxed text-ink-2">{sub}</p>
    </div>
  );

  const emailField = (
    <div data-field="email">
      <Field label="Email" error={errors.email}>
        {({ id, describedBy, invalid }) => (
          <input
            id={id}
            type="email"
            inputMode="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={invalid || undefined}
            aria-describedby={describedBy}
            placeholder="you@organisation.org"
            className={inputClass(invalid)}
          />
        )}
      </Field>
    </div>
  );

  const newPasswordFields = (
    <>
      <div data-field="password">
        <Field
          label="New password"
          error={errors.password}
          hint="At least 8 characters, with a lowercase letter and a number."
        >
          {(ids) => <PasswordInput {...ids} value={password} onChange={setPassword} autoComplete="new-password" />}
        </Field>
      </div>
      <div data-field="password2">
        <Field label="Repeat new password" error={errors.password2}>
          {(ids) => <PasswordInput {...ids} value={password2} onChange={setPassword2} autoComplete="new-password" />}
        </Field>
      </div>
    </>
  );

  let body: ReactNode;
  switch (screen) {
    case "signin":
      body = (
        <form
          noValidate
          onSubmit={(e) =>
            void submit(
              e,
              () => ({ ...emailCheck(), ...(password ? {} : { password: "Enter your password." }) }),
              () => auth.signIn(email.trim(), password),
            )
          }
          className="space-y-4"
        >
          {heading("Sign in", "For coordinators, centre and shelter managers, and volunteers.")}
          {emailField}
          <div data-field="password">
            <Field label="Password" error={errors.password}>
              {(ids) => (
                <PasswordInput {...ids} value={password} onChange={setPassword} autoComplete="current-password" />
              )}
            </Field>
          </div>
          <Submit busy={busy}>Sign in</Submit>
          <div className="flex flex-wrap justify-between gap-2 text-[14px]">
            <TextLink onClick={() => go("forgot")}>Forgot password?</TextLink>
            <TextLink onClick={() => go("invite")}>Have an invitation?</TextLink>
          </div>
          <p className="border-t border-line pt-4 text-[14px] text-ink-2">
            New volunteer? <TextLink onClick={() => go("request")}>Request access</TextLink>
          </p>
        </form>
      );
      break;
    case "request":
      body = (
        <form
          noValidate
          onSubmit={(e) =>
            void submit(
              e,
              () => ({ ...(name.trim() ? {} : { name: "Enter your name." }), ...emailCheck() }),
              () => auth.requestAccess({ name: name.trim(), email: email.trim(), note: note.trim() }),
              "pending",
              () => go("pending"),
            )
          }
          className="space-y-4"
        >
          {heading(
            "Volunteer with Blanket Run",
            "Accounts are by invitation. Tell us who you are and a coordinator will email you an invitation once you're approved.",
          )}
          <div data-field="name">
            <Field label="Full name" error={errors.name}>
              {({ id, describedBy, invalid }) => (
                <input
                  id={id}
                  autoComplete="name"
                  maxLength={120}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  aria-invalid={invalid || undefined}
                  aria-describedby={describedBy}
                  className={inputClass(invalid)}
                />
              )}
            </Field>
          </div>
          {emailField}
          <div data-field="note">
            <Field label="How you can help (optional)" hint="For example, a van, weekend shifts or the area you know.">
              {({ id, describedBy }) => (
                <textarea
                  id={id}
                  rows={3}
                  maxLength={500}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  aria-describedby={describedBy}
                  className={cn(inputClass(false), "h-auto resize-none py-2.5 leading-snug")}
                />
              )}
            </Field>
          </div>
          <Submit busy={busy}>Send request</Submit>
          <p className="text-[14px] text-ink-2">
            Already have an account? <TextLink onClick={() => go("signin")}>Sign in</TextLink>
          </p>
        </form>
      );
      break;
    case "forgot":
      body = (
        <form
          noValidate
          onSubmit={(e) => void submit(e, emailCheck, () => auth.requestPasswordReset(email.trim()), "reset")}
          className="space-y-4"
        >
          {heading(
            "Reset your password",
            "We'll email you a code. For your privacy, we send the same message whether or not the address has an account.",
          )}
          {emailField}
          <Submit busy={busy}>Send reset code</Submit>
          <TextLink onClick={() => go("signin")}>Back to sign in</TextLink>
        </form>
      );
      break;
    case "reset":
      body = (
        <form
          noValidate
          onSubmit={(e) =>
            void submit(
              e,
              () => ({
                ...(/^\d{6}$/.test(code) ? {} : { code: "Enter the 6-digit code from the email." }),
                ...newPasswordCheck(),
              }),
              () => auth.confirmPasswordReset(flow.email || email.trim(), code, password),
              undefined,
              () => {
                setNotice("Password changed. Sign in with your new password.");
                go("signin");
              },
            )
          }
          className="space-y-4"
        >
          {heading(
            "Check your email",
            "If the address has an account, a 6-digit code is on its way. It expires in one hour.",
          )}
          <div data-field="code">
            <Field label="Code from the email" error={errors.code}>
              {({ id, describedBy, invalid }) => (
                <input
                  id={id}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                  aria-invalid={invalid || undefined}
                  aria-describedby={describedBy}
                  className={cn(inputClass(invalid), "mono tracking-[0.3em]")}
                />
              )}
            </Field>
          </div>
          {newPasswordFields}
          <Submit busy={busy}>Set new password</Submit>
          <TextLink onClick={() => go("signin")}>Back to sign in</TextLink>
        </form>
      );
      break;
    case "invite":
      body = (
        <form
          noValidate
          onSubmit={(e) =>
            void submit(
              e,
              () => ({
                ...emailCheck(),
                ...(password ? {} : { password: "Enter the temporary password from your invitation." }),
              }),
              () => auth.signIn(email.trim(), password),
              "new-password",
            )
          }
          className="space-y-4"
        >
          {heading(
            "Accept your invitation",
            "Use the email address and temporary password from your invitation. Next, you'll choose your own password.",
          )}
          {emailField}
          <div data-field="password">
            <Field label="Temporary password" error={errors.password}>
              {(ids) => (
                <PasswordInput {...ids} value={password} onChange={setPassword} autoComplete="current-password" />
              )}
            </Field>
          </div>
          <Submit busy={busy}>Continue</Submit>
          <TextLink onClick={() => go("signin")}>Back to sign in</TextLink>
        </form>
      );
      break;
    case "new-password":
      body = (
        <form
          noValidate
          onSubmit={(e) =>
            void submit(e, newPasswordCheck, () => challenge("NEW_PASSWORD_REQUIRED", { newPassword: password }))
          }
          className="space-y-4"
        >
          {heading(
            "Choose your password",
            "This replaces the temporary password. Your role and the shelter or centre you manage were set by whoever invited you.",
          )}
          {newPasswordFields}
          <Submit busy={busy}>Save and sign in</Submit>
        </form>
      );
      break;
    case "mfa":
      body = (
        <form
          noValidate
          onSubmit={(e) =>
            void submit(
              e,
              () => (/^\d{6}$/.test(code) ? {} : { code: "Enter the 6-digit code." }),
              () => challenge("SOFTWARE_TOKEN_MFA", { code }),
            )
          }
          className="space-y-4"
        >
          <ShieldCheck className="size-7 text-route" aria-hidden />
          {heading(
            "Two-step verification",
            "Administrators confirm every sign-in with a code from their authenticator app.",
          )}
          <div data-field="code">
            <Field label="6-digit code" error={errors.code}>
              {({ id, describedBy, invalid }) => (
                <input
                  id={id}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                  aria-invalid={invalid || undefined}
                  aria-describedby={describedBy}
                  className={cn(inputClass(invalid), "mono text-center text-[20px] tracking-[0.5em]")}
                />
              )}
            </Field>
          </div>
          <Submit busy={busy}>Verify</Submit>
          <TextLink onClick={() => go("signin")}>Use a different account</TextLink>
        </form>
      );
      break;
    case "mfa-setup":
      body = (
        <form
          noValidate
          onSubmit={(e) =>
            void submit(
              e,
              () => (/^\d{6}$/.test(code) ? {} : { code: "Enter the 6-digit code from your app." }),
              () => challenge("MFA_SETUP", { code }),
            )
          }
          className="space-y-4"
        >
          <KeyRound className="size-7 text-route" aria-hidden />
          {heading(
            "Set up two-step verification",
            "Administrators need an authenticator app. Add this key to the app, then enter the 6-digit code it shows.",
          )}
          <div className="rounded-md border border-line bg-sunken px-3 py-2.5">
            <p className="text-[13px] font-medium text-ink-3">Setup key</p>
            <p className="mono mt-0.5 break-all text-[14px] tracking-[0.08em] text-ink">
              {flow.secretCode ?? "Shown here when sign-in is connected"}
            </p>
          </div>
          <div data-field="code">
            <Field label="6-digit code" error={errors.code}>
              {({ id, describedBy, invalid }) => (
                <input
                  id={id}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                  aria-invalid={invalid || undefined}
                  aria-describedby={describedBy}
                  className={cn(inputClass(invalid), "mono text-center text-[20px] tracking-[0.5em]")}
                />
              )}
            </Field>
          </div>
          <Submit busy={busy}>Turn on and sign in</Submit>
          <TextLink onClick={() => go("signin")}>Use a different account</TextLink>
        </form>
      );
      break;
    case "expired":
      body = (
        <div className="space-y-4">
          <Clock3 className="size-7 text-route" aria-hidden />
          {heading(
            "Your session has ended",
            "For your security you were signed out after a period of inactivity. Sign in again to carry on where you left off.",
          )}
          <button
            type="button"
            onClick={() => go("signin")}
            className="tap inline-flex h-11 w-full cursor-pointer items-center justify-center rounded-md bg-accent text-[16px] font-medium text-accent-ink transition-opacity hover:opacity-90"
          >
            Sign in again
          </button>
        </div>
      );
      break;
    case "denied":
      body = (
        <div className="space-y-4">
          <Lock className="size-7 text-short" aria-hidden />
          {heading(
            "You don't have access to that page",
            "Your role doesn't include it. If you think it should, ask a coordinator to check your role and the shelter or centre you're assigned to.",
          )}
          <Link
            to="/"
            className="tap inline-flex h-11 w-full items-center justify-center rounded-md bg-accent text-[16px] font-medium text-accent-ink transition-opacity hover:opacity-90"
          >
            Back to the dashboard
          </Link>
          <TextLink
            onClick={() => {
              void auth.signOut().then(() => go("signin"));
            }}
          >
            Sign in with a different account
          </TextLink>
        </div>
      );
      break;
    case "pending":
      body = (
        <div className="space-y-4">
          <MailCheck className="size-7 text-route" aria-hidden />
          {heading(
            "Thanks, your request is in",
            "A coordinator reviews every volunteer request. You'll get an email invitation once you're approved; until then there's nothing to sign in to.",
          )}
          <p className="rounded-md bg-sunken px-3 py-2 text-[14px] text-ink-2">
            Usually within a day. Questions? Contact the coordinator who shared this link with you.
          </p>
          <TextLink onClick={() => go("signin")}>Back to sign in</TextLink>
        </div>
      );
      break;
  }

  return (
    <div
      data-tour="login-panel"
      className="w-full max-w-[420px] rounded-2xl border border-white/80 bg-white/88 p-6 shadow-[var(--shadow-pop)] backdrop-blur-md sm:p-7 dark:border-white/10 dark:bg-[#171a20]/78"
    >
      {formError && (
        <p
          role="alert"
          className="mb-4 rounded-md border border-[color-mix(in_oklab,var(--short)_35%,var(--line))] bg-short-soft px-3 py-2 text-[14px] font-medium text-short"
        >
          {formError}
        </p>
      )}
      {notice && (
        <p role="status" className="mb-4 rounded-md bg-ok-soft px-3 py-2 text-[14px] font-medium text-ok">
          {notice}
        </p>
      )}
      {body}
      {result && <div className="mt-4">{<PreviewResult text={result} />}</div>}
    </div>
  );
}

function LoginPage() {
  const [screen, setScreen] = useState<Screen>("signin");
  const [forced, setForced] = useState<"none" | "loading" | "error">("none");
  const [flow, setFlowState] = useState<Flow>({ email: "", session: "", challenge: null });
  const [notice, setNotice] = useState<string | null>(null);
  const setFlow = (update: (f: Flow) => Flow) => setFlowState(update);

  // Arriving from an expired session or a denied page.
  useEffect(() => {
    const fromReason = screenFromReason(window.location.search);
    if (fromReason) setScreen(fromReason);
  }, []);

  return (
    <div className="login-scene relative flex min-h-dvh flex-col overflow-hidden">
      <img
        src="/branding/login-village-1600.webp"
        srcSet="/branding/login-village-960.webp 960w, /branding/login-village-1600.webp 1600w"
        sizes="100vw"
        width={1600}
        height={1000}
        alt=""
        aria-hidden
        fetchPriority="high"
        decoding="async"
        className="absolute inset-0 h-full w-full object-cover object-[70%_center]"
      />
      <div className="login-veil absolute inset-0" aria-hidden />

      <header className="relative z-10 flex items-center justify-between gap-3 px-5 pt-5 sm:px-10 sm:pt-7">
        <Link to="/" className="flex items-center gap-2.5 text-ink">
          <BrandIcon className="size-8" />
          <BrandWordmark className="text-[16px]" />
        </Link>
        <Link
          to="/"
          className="tap inline-flex items-center gap-1.5 rounded-md bg-surface/80 px-3 py-2 text-[14px] font-medium text-ink backdrop-blur hover:bg-surface"
        >
          <ArrowLeft className="size-4" aria-hidden />
          <span className="max-sm:hidden">Back to the dashboard</span>
          <span className="sm:hidden">Dashboard</span>
        </Link>
      </header>

      <main className="relative z-10 mx-auto grid w-full max-w-[1240px] flex-1 items-center gap-10 px-5 pb-28 pt-8 sm:px-10 lg:grid-cols-[1.15fr_1fr] lg:gap-16">
        <div className="max-w-[640px]">
          <p className="text-[14px] font-medium text-ink-2">Blanket Run · Winter relief</p>
          <h1 className="display-hero mt-4 max-w-[13ch] text-[clamp(2.5rem,5.6vw,4.5rem)] text-ink">
            Get warmth where it&apos;s needed, before nightfall.
          </h1>
          <p className="mt-6 max-w-[30rem] text-[18px] leading-relaxed text-ink-2">
            Coordinate blankets, volunteers and shelter deliveries to help protect people through the cold.
          </p>
        </div>
        <div className="flex justify-center lg:justify-end">
          <AuthPanel
            key={screen}
            screen={screen}
            setScreen={setScreen}
            forcedState={forced}
            flow={flow}
            setFlow={setFlow}
            notice={notice}
            setNotice={setNotice}
          />
        </div>
      </main>

      {/* Reviewers can step through every screen and state; only when sign-in is off. */}
      {!AUTH_ENABLED && (
        <aside
          aria-label="Design preview controls"
          className="fixed inset-x-3 bottom-3 z-20 mx-auto flex max-w-[1240px] flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-line bg-surface/92 px-3 py-2 text-[13px] shadow-[var(--shadow-pop)] backdrop-blur"
        >
          <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-ink-2">
            <span className="size-1.5 rounded-full bg-ink-3" aria-hidden />
            Design preview · sign-in off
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
              onChange={(e) => setForced(e.target.value as typeof forced)}
              className="tap h-8 rounded-md border border-line-strong bg-surface px-2 text-[13px] text-ink"
            >
              <option value="none">Normal</option>
              <option value="loading">Loading</option>
              <option value="error">Error</option>
            </select>
          </label>
        </aside>
      )}
    </div>
  );
}
