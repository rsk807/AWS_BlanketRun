import { authPost, signOutSession, type AuthServiceReply } from "./api-session";

import type { AuthAdapter, AuthResult, ChallengeName } from "./auth-adapter";

/**
 * Real sign-in through the auth service (apps/api, /auth/*). Used only when
 * the build sets VITE_AUTH_MODE=cognito and VITE_API_BASE_URL (see
 * lib/auth-mode.ts). The browser never sees a refresh token: the service
 * keeps it server-side behind an HttpOnly session cookie, and the access token
 * stays in memory in lib/api-session.ts.
 */
const CHALLENGES: readonly ChallengeName[] = ["NEW_PASSWORD_REQUIRED", "SOFTWARE_TOKEN_MFA", "MFA_SETUP"];

export function toAuthResult(reply: AuthServiceReply): AuthResult {
  switch (reply.kind) {
    case "signed-in":
      return { kind: "signed-in", user: reply.user };
    case "challenge":
      return CHALLENGES.includes(reply.challenge as ChallengeName)
        ? {
            kind: "challenge",
            challenge: reply.challenge as ChallengeName,
            session: reply.session,
            secretCode: reply.secretCode,
          }
        : { kind: "error", message: "This sign-in step isn't supported. Contact a coordinator." };
    // The screens treat a confirmed reset like a sent code: back to sign in.
    case "code-sent":
    case "password-reset":
    case "request-received":
      return { kind: "code-sent" };
    case "error":
      return { kind: "error", message: reply.message, code: reply.code };
  }
}

export const cognitoAuthAdapter: AuthAdapter = {
  mode: "cognito",
  signIn: async (email, password) => toAuthResult(await authPost("/auth/login", { email, password })),
  respondToChallenge: async ({ session, challenge, newPassword, code }) =>
    toAuthResult(await authPost("/auth/challenge", { session, challenge, newPassword, code })),
  requestPasswordReset: async (email) => toAuthResult(await authPost("/auth/forgot", { email })),
  confirmPasswordReset: async (email, code, newPassword) =>
    toAuthResult(await authPost("/auth/confirm-forgot", { email, code, newPassword })),
  requestAccess: async ({ name, email, note }) =>
    toAuthResult(await authPost("/auth/access-request", { name, email, note })),
  signOut: signOutSession,
};
