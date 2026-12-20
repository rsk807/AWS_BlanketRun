import { useSyncExternalStore } from "react";

import { currentUser, onUserChange, refreshSession } from "./api-session";
import { AUTH_ENABLED } from "./auth-mode";

import type { AuthUser, Role } from "./auth-adapter";

/**
 * The signed-in user, for any component. While sign-in is off this is always
 * null. The session itself lives in lib/api-session.ts: the access token in
 * memory, the refresh token server-side behind an HttpOnly cookie.
 */
export function useAuthUser(): AuthUser | null {
  return useSyncExternalStore(
    (cb) => onUserChange(() => cb()),
    currentUser,
    () => null,
  );
}

let restoring: Promise<unknown> | null = null;

/** On first load, renews the session from the cookie (if there is one). Once per page. */
export function restoreSessionOnce() {
  if (!AUTH_ENABLED || restoring) return;
  restoring = refreshSession().catch(() => null);
}

/** Resolves once the first-load session check has answered (at once when sign-in is off). */
export function whenSessionSettled(): Promise<unknown> {
  return restoring ?? Promise.resolve();
}

export const ROLE_LABEL: Record<Role, string> = {
  PLATFORM_ADMIN: "Platform admin",
  COLLECTION_CENTRE_MANAGER: "Centre manager",
  SHELTER_MANAGER: "Shelter manager",
  VOLUNTEER: "Volunteer",
  OPERATIONS_VIEWER: "Operations viewer",
};

/**
 * Pages each role sees in the navigation. This only tidies the interface:
 * the API checks every request against the caller's role and assigned sites
 * (apps/api/src/http/permissions.ts), whatever the browser shows.
 */
const PAGES: Record<Role, readonly string[]> = {
  PLATFORM_ADMIN: [
    "/",
    "/map",
    "/inventory",
    "/shelters",
    "/volunteer",
    "/concurrency",
    "/activity",
    "/village",
    "/admin",
  ],
  COLLECTION_CENTRE_MANAGER: ["/", "/map", "/inventory", "/activity", "/village"],
  SHELTER_MANAGER: ["/", "/map", "/shelters", "/activity", "/village"],
  VOLUNTEER: ["/", "/map", "/volunteer", "/activity", "/village"],
  OPERATIONS_VIEWER: ["/", "/map", "/inventory", "/shelters", "/volunteer", "/activity", "/village"],
};

/** Whether a page belongs in the navigation for this user (everything, when signed out). */
export function pageAllowed(user: AuthUser | null, href: string): boolean {
  // Administration only makes sense signed in as an admin; it is never part of the preview.
  if (user === null) return href !== "/admin";
  return PAGES[user.role].includes(href);
}
