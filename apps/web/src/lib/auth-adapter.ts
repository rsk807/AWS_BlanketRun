/**
 * The boundary between the sign-in screens and whatever signs people in.
 *
 * The screens in routes/login.tsx only talk to an `AuthAdapter`. This build
 * ships `previewAuthAdapter`, which never makes a network request. The
 * Cognito implementation (an auth service on the API that keeps the refresh
 * token in an HttpOnly cookie and the access token in memory, see
 * docs/security/auth-design.md) plugs in here without changing the screens.
 */
export type Role =
  | "PLATFORM_ADMIN"
  | "COLLECTION_CENTRE_MANAGER"
  | "SHELTER_MANAGER"
  | "VOLUNTEER"
  | "OPERATIONS_VIEWER";

export interface AuthUser {
  sub: string;
  email: string;
  role: Role;
  status: "ACTIVE" | "PENDING" | "SUSPENDED";
  shelterIds: string[];
  centreIds: string[];
}

export type ChallengeName = "NEW_PASSWORD_REQUIRED" | "SOFTWARE_TOKEN_MFA" | "MFA_SETUP";

export type AuthResult =
  | { kind: "signed-in"; user: AuthUser }
  | { kind: "challenge"; challenge: ChallengeName; session: string; secretCode?: string }
  | { kind: "code-sent" }
  /** `code` is the auth service's reason, e.g. PENDING or SUSPENDED for an account that can't sign in yet. */
  | { kind: "error"; message: string; code?: string }
  | { kind: "preview"; message: string };

/**
 * Results the screens expect:
 * - signIn: `signed-in`, a `challenge` (invited users get NEW_PASSWORD_REQUIRED,
 *   admins get SOFTWARE_TOKEN_MFA or MFA_SETUP with `secretCode`), or `error`
 *   with a generic message ("Email or password is incorrect").
 * - respondToChallenge: `signed-in`, a further `challenge`, or `error`.
 * - requestPasswordReset: `code-sent`, whether or not the address has an
 *   account (no account enumeration).
 * - confirmPasswordReset: `code-sent` once the new password is set (the
 *   screen returns to sign in with a confirmation), or `error`.
 * - requestAccess: `code-sent` whether or not the email is known (a volunteer
 *   asks for an account; nothing is created until a coordinator approves), or
 *   `error` for input the service rejects.
 * - Network failures may throw; the screens show a generic retry message.
 */
export interface AuthAdapter {
  readonly mode: "preview" | "cognito";
  signIn(email: string, password: string): Promise<AuthResult>;
  respondToChallenge(input: {
    session: string;
    challenge: ChallengeName;
    email: string;
    newPassword?: string;
    code?: string;
  }): Promise<AuthResult>;
  requestPasswordReset(email: string): Promise<AuthResult>;
  confirmPasswordReset(email: string, code: string, newPassword: string): Promise<AuthResult>;
  requestAccess(input: { name: string; email: string; note: string }): Promise<AuthResult>;
  signOut(): Promise<void>;
}

export const PREVIEW_MESSAGE = "Accounts aren't open yet, so nothing was sent.";

const preview = async (): Promise<AuthResult> => ({ kind: "preview", message: PREVIEW_MESSAGE });

/** Sign-in is off: every call resolves locally and nothing leaves the browser. */
export const previewAuthAdapter: AuthAdapter = {
  mode: "preview",
  signIn: preview,
  respondToChallenge: preview,
  requestPasswordReset: preview,
  confirmPasswordReset: preview,
  requestAccess: preview,
  signOut: async () => {},
};
