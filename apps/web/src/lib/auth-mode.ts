/**
 * Authentication is OFF in this build. The sign-in screens at /login are a
 * design preview only: they validate input locally and never send it
 * anywhere, nothing redirects to them, and every page stays open on sample
 * data.
 *
 * Turning sign-in on is a separate, reviewed change: it needs the Cognito
 * auth service and API from the backend and infrastructure phases (see
 * docs/security/auth-design.md). Until then this stays a constant, not a
 * build-time switch, so it cannot be enabled by accident.
 */
export const AUTH_ENABLED = false as const;
