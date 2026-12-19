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
}

/**
 * Reads the verified claims from the API Gateway JWT authorizer. API Gateway
 * has already checked the token's signature, issuer, audience and expiry.
 * HTTP APIs flatten list claims to a string such as "[admin volunteer]", so
 * both shapes are accepted.
 */
export function claimsFrom(event: APIGatewayProxyEventV2WithJWTAuthorizer): TokenClaims | null {
  const claims = event.requestContext?.authorizer?.jwt?.claims;
  if (!claims || typeof claims.sub !== "string" || !claims.sub) return null;
  if (claims.token_use !== undefined && claims.token_use !== "access") return null;
  const raw = claims["cognito:groups"];
  const groups = Array.isArray(raw)
    ? raw.map(String)
    : typeof raw === "string"
      ? raw
          .replace(/^\[|\]$/g, "")
          .split(/[\s,]+/)
          .filter(Boolean)
      : [];
  return { sub: claims.sub, groups };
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
export async function resolveCaller(users: UserRepo, claims: TokenClaims | null): Promise<CallerResult> {
  if (!claims) return { ok: false, status: 401, error: "Sign in required." };
  const user = await users.get(claims.sub);
  if (!user) return { ok: false, status: 403, error: "Your account has not been set up yet." };
  if (user.status === "PENDING") return { ok: false, status: 403, error: "Your account is waiting for approval." };
  if (user.status !== "ACTIVE") return { ok: false, status: 403, error: "Your account is not active." };
  if (!claims.groups.includes(GROUP_FOR_ROLE[user.role])) {
    return { ok: false, status: 403, error: "Your access changed. Sign in again." };
  }
  return { ok: true, caller: callerFromRecord(user) };
}
