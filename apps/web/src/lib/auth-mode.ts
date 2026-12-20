import { apiBaseUrl } from "./api-session";
import { previewAuthAdapter, type AuthAdapter } from "./auth-adapter";
import { cognitoAuthAdapter } from "./cognito-auth-adapter";

/**
 * Sign-in is OFF unless the build sets both
 *   VITE_AUTH_MODE=cognito
 *   VITE_API_BASE_URL=https://api.blanket-run.antiroot.tech   (https origin, no path)
 * Without them, /login stays a design preview that sends nothing anywhere,
 * and every page stays open on labelled sample data. Neither variable is set
 * in this repository; turning sign-in on is a reviewed deployment change
 * (docs/infra-backend.md, "Deployment order").
 */
export const AUTH_ENABLED: boolean = import.meta.env.VITE_AUTH_MODE === "cognito" && apiBaseUrl() !== null;

/**
 * A build with sign-in on is a production build: it never shows the sample
 * dataset, not even to a signed-out visitor or after an error. Signed out,
 * the village is empty and asks for sign-in.
 */
export const SAMPLE_DATA_ALLOWED: boolean = !AUTH_ENABLED;

/** The adapter the sign-in screens use. */
export function authAdapter(): AuthAdapter {
  return AUTH_ENABLED ? cognitoAuthAdapter : previewAuthAdapter;
}
