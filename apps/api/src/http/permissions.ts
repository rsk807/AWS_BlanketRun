import type { Caller, Role } from "./auth";

/**
 * The permission matrix, in one place. Every route asks `can(...)` with the
 * resource ids it is about to touch; ids always come from the path or the
 * stored record, and a request that names two resources is checked for each.
 *
 *   action               ADMIN  CENTRE_MGR      SHELTER_MGR      VOLUNTEER  VIEWER
 *   read                 yes    yes             yes              yes        yes
 *   shelter.manage       yes    -               own shelter      -          -
 *   centre.manage        yes    own centre      -                -          -
 *   reservation.claim    yes    -               -                yes        -
 *   reservation.centre   yes    own centre      -                -          -
 *   route.confirm        yes    -               own shelter      -          -
 *   admin                yes    -               -                -          -
 */
export type Action =
  | "read"
  | "shelter.manage"
  | "centre.manage"
  | "reservation.claim"
  | "reservation.centre"
  | "route.confirm"
  | "admin";

const is = (caller: Caller, ...roles: Role[]) => roles.includes(caller.role);

export function can(caller: Caller, action: Action, scope: { shelterId?: string; centreId?: string } = {}): boolean {
  if (is(caller, "PLATFORM_ADMIN")) return true;
  switch (action) {
    case "read":
      return true;
    case "shelter.manage":
    case "route.confirm":
      return is(caller, "SHELTER_MANAGER") && !!scope.shelterId && caller.shelterIds.has(scope.shelterId);
    case "centre.manage":
    case "reservation.centre":
      return is(caller, "COLLECTION_CENTRE_MANAGER") && !!scope.centreId && caller.centreIds.has(scope.centreId);
    case "reservation.claim":
      return is(caller, "VOLUNTEER");
    case "admin":
      return false;
  }
}
