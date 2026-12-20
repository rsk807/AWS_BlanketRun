import type { UserRecord, UserRepo } from "../store/users";
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from "aws-lambda";

/** Server-enforced roles. Each maps to one Cognito group in infra/cognito.tf. */
export type Role =
  | "PLATFORM_ADMIN"
  | "COLLECTION_CENTRE_MANAGER"
  | "SHELTER_MANAGER"
  | "VOLUNTEER"
  | "OPERATIONS_VIEWER";

export const ROLES: readonly Role[] = [
  "PLATFORM_ADMIN",
  "COLLECTION_CENTRE_MANAGER",
  "SHELTER_MANAGER",
  "VOLUNTEER",
  "OPERATIONS_VIEWER",
];

export const GROUP_FOR_ROLE: Record<Role, string> = {
  PLATFORM_ADMIN: "admin",
  COLLECTION_CENTRE_MANAGER: "centre_manager",
  SHELTER_MANAGER: "shelter_manager",
  VOLUNTEER: "volunteer",
  OPERATIONS_VIEWER: "operations_viewer",
};

export const isRole = (v: unknown): v is Role => typeof v === "string" && (ROLES as readonly string[]).includes(v);

export interface Caller {
  sub: string;
  email: string;
  role: Role;
  /** Shelters and centres this user may act on, from DynamoDB scope items (never from the token). */
  shelterIds: ReadonlySet<string>;
  centreIds: ReadonlySet<string>;
}

export interface TokenClaims {
  sub: string;
  groups: string[];
  /** Cognito's id for the sign-in this token came from; shared by refreshed tokens. */
  originJti?: string;
}

/**
 * Reads the verified claims from the API Gateway JWT authorizer. API Gateway
 * has already checked the token's signature, issuer, audience and expiry.
 * HTTP APIs flatten list claims to a string such as "[admin volunteer]", so
 * both shapes are accepted.
 */
/**
 * The caller's claims, or null. Only access tokens issued to the sign-in
 * service's own client are accepted: that service enforces admin TOTP and
 * owns logout, so a token from any other app client in the pool (signed in
 * directly against Cognito) must not reach the data API.
 */
export function claimsFrom(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  allowedClientId: string,
): TokenClaims | null {
  const claims = event.requestContext?.authorizer?.jwt?.claims;
  if (!claims || typeof claims.sub !== "string" || !claims.sub) return null;
  if (claims.token_use !== "access") return null;
  if (!allowedClientId || claims.client_id !== allowedClientId) return null;
  const raw = claims["cognito:groups"];
  const groups = Array.isArray(raw)
    ? raw.map(String)
    : typeof raw === "string"
      ? raw
          .replace(/^\[|\]$/g, "")
          .split(/[\s,]+/)
          .filter(Boolean)
      : [];
  const originJti = typeof claims.origin_jti === "string" && claims.origin_jti ? claims.origin_jti : undefined;
  return { sub: claims.sub, groups, originJti };
}

export type CallerResult = { ok: true; caller: Caller } | { ok: false; status: 401 | 403; error: string };

export function callerFromRecord(user: UserRecord): Caller {
  return {
    sub: user.sub,
    email: user.email,
    role: user.role,
    shelterIds: new Set(user.shelterIds),
    centreIds: new Set(user.centreIds),
  };
}

/**
 * The authoritative caller: the user's DynamoDB record decides role, status
 * and scope. The token's group must also match the stored role, so a role
 * change takes effect only after the user signs in again, and a token can
 * never grant more than the database says.
 */
export async function resolveCaller(
  users: UserRepo,
  claims: TokenClaims | null,
  isRevoked?: (originJti: string) => Promise<boolean>,
): Promise<CallerResult> {
  if (!claims) return { ok: false, status: 401, error: "Sign in required." };
  // A token from a signed-out session stays cryptographically valid until it
  // expires; the sign-out marker refuses it now.
  if (claims.originJti && isRevoked && (await isRevoked(claims.originJti))) {
    return { ok: false, status: 401, error: "Sign in required." };
  }
  const user = await users.get(claims.sub);
  if (!user) return { ok: false, status: 403, error: "Your account has not been set up yet." };
  if (user.status === "PENDING") return { ok: false, status: 403, error: "Your account is waiting for approval." };
  if (user.status !== "ACTIVE") return { ok: false, status: 403, error: "Your account is not active." };
  if (!claims.groups.includes(GROUP_FOR_ROLE[user.role])) {
    return { ok: false, status: 403, error: "Your access changed. Sign in again." };
  }
  return { ok: true, caller: callerFromRecord(user) };
}
