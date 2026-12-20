import { AuthError, type CognitoResult, type IdentityProvider } from "../src/auth/cognito";
import { callerFromRecord, type Role } from "../src/http/auth";
import { dynamoForecastStore, dynamoNeedRepo, dynamoShelterRepo } from "../src/store/dynamo";
import { dynamoRequestRepo, dynamoUserRepo, type UserRecord } from "../src/store/users";
import { fakeDoc } from "./fake-dynamo";

import type { HttpDeps } from "../src/http/router";

export const T = "blanketrun";
export const NOW = Date.parse("2026-12-19T12:00:00.000Z");

export const idToken = (sub: string, username = sub, email = `${sub}@example.org`) =>
  `x.${Buffer.from(JSON.stringify({ sub, email, "cognito:username": username })).toString("base64url")}.y`;

/** In-memory stand-in for Cognito: records calls, never touches AWS. */
export class FakeIdp implements IdentityProvider {
  calls: string[] = [];
  passwords = new Map<string, { sub: string; password: string; challenge?: string; totp?: boolean }>();
  revoked = new Set<string>();
  rotate = false;
  invited: { email: string; sub: string }[] = [];
  groups = new Map<string, string[]>();
  private n = 0;

  /** refresh token -> the sign-in (origin_jti) it belongs to, as Cognito tracks it. */
  private origins = new Map<string, string>();
  private tokens(sub: string, origin?: string): Extract<CognitoResult, { kind: "tokens" }> {
    this.n += 1;
    const originJti = origin ?? `origin-${this.n}`;
    this.origins.set(`rt-${sub}-${this.n}`, originJti);
    // Shaped like a JWT (the part before the first dot keeps the old "at-sub-n" form).
    const payload = Buffer.from(
      JSON.stringify({ sub, origin_jti: originJti, exp: Math.floor(NOW / 1000) + 900 }),
    ).toString("base64url");
    return {
      kind: "tokens",
      accessToken: `at-${sub}-${this.n}.${payload}.sig`,
      idToken: idToken(sub),
      refreshToken: `rt-${sub}-${this.n}`,
      expiresIn: 900,
    };
  }
  async passwordAuth(email: string, password: string): Promise<CognitoResult> {
    this.calls.push(`auth:${email}`);
    const u = this.passwords.get(email);
    if (!u || u.password !== password) throw new AuthError("INVALID_CREDENTIALS");
    if (u.challenge) return { kind: "challenge", name: u.challenge, session: `cog-${u.sub}`, username: u.sub };
    return this.tokens(u.sub);
  }
  async respond(
    name: string,
    session: string,
    username: string,
    answers: Record<string, string>,
  ): Promise<CognitoResult> {
    this.calls.push(`respond:${name}`);
    if (session !== `cog-${username}`) throw new AuthError("INVALID_SESSION");
    if (name === "SOFTWARE_TOKEN_MFA" && answers.SOFTWARE_TOKEN_MFA_CODE !== "123456")
      throw new AuthError("CODE_MISMATCH");
    return this.tokens(username);
  }
  async associateTotp() {
    this.calls.push("associate");
    return { secretCode: "JBSWY3DPEHPK3PXP" };
  }
  async verifyTotp({ code }: { code: string }) {
    this.calls.push("verify");
    if (code !== "123456") throw new AuthError("CODE_MISMATCH");
    return {};
  }
  async preferTotp() {
    this.calls.push("prefer");
  }
  async hasTotp(accessToken: string) {
    const sub = accessToken.split("-")[1];
    return [...this.passwords.values()].some((u) => u.sub === sub && u.totp);
  }
  async refresh(refreshToken: string) {
    this.calls.push("refresh");
    if (this.revoked.has(refreshToken)) throw new AuthError("INVALID_CREDENTIALS");
    const sub = refreshToken.split("-")[1]!;
    const t = this.tokens(sub, this.origins.get(refreshToken));
    if (this.rotate) this.revoked.add(refreshToken);
    return {
      accessToken: t.accessToken,
      idToken: t.idToken,
      expiresIn: 3600,
      refreshToken: this.rotate ? t.refreshToken : undefined,
    };
  }
  async revoke(refreshToken: string) {
    this.calls.push("revoke");
    this.revoked.add(refreshToken);
  }
  async forgotPassword(email: string) {
    this.calls.push(`forgot:${email}`);
    if (!this.passwords.has(email)) throw new AuthError("INVALID_CREDENTIALS");
  }
  async confirmForgotPassword(_email: string, code: string) {
    if (code !== "123456") throw new AuthError("CODE_MISMATCH");
  }
  /** Set to make the next invitation fail (Cognito unavailable). */
  failInvite = false;
  deleted: string[] = [];
  async invite(email: string) {
    if (this.failInvite) throw new AuthError("UNAVAILABLE");
    if (this.invited.some((i) => i.email === email)) throw new AuthError("USER_EXISTS");
    const sub = `sub-${this.invited.length + 1}`;
    this.invited.push({ email, sub });
    return { sub, username: sub };
  }
  async addToGroup(username: string, group: string) {
    this.groups.set(username, [...(this.groups.get(username) ?? []), group]);
  }
  async removeFromGroup() {}
  async globalSignOut(username: string) {
    this.calls.push(`signout:${username}`);
  }
  async deleteInvited(username: string) {
    this.deleted.push(username);
    this.invited = this.invited.filter((i) => i.sub !== username);
  }
}

export function user(sub: string, role: Role, extra: Partial<UserRecord> = {}): UserRecord {
  return {
    sub,
    email: `${sub}@example.org`,
    name: sub,
    role,
    status: "ACTIVE",
    shelterIds: role === "SHELTER_MANAGER" ? ["pinecrest"] : [],
    centreIds: role === "COLLECTION_CENTRE_MANAGER" ? ["harbor"] : [],
    createdAt: "2026-12-01T00:00:00.000Z",
    invitedBy: null,
    ...extra,
  };
}

export const caller = (u: UserRecord) => callerFromRecord(u);

/** A table with one centre, two shelters and one user per role. */
export async function world() {
  const { fake, doc } = fakeDoc();
  const idp = new FakeIdp();
  const deps: HttpDeps = {
    doc,
    table: T,
    shelters: dynamoShelterRepo(doc, T),
    needs: dynamoNeedRepo(doc, T),
    forecasts: dynamoForecastStore(doc, T),
    users: dynamoUserRepo(doc, T),
    requests: dynamoRequestRepo(doc, T),
    idp,
    nowMs: () => NOW,
  };
  fake.put({
    pk: "CENTRE#harbor",
    sk: "PROFILE",
    centreId: "harbor",
    name: "Harbor",
    active: true,
    gsi1pk: "CENTRES",
    gsi1sk: "harbor",
  });
  fake.put({
    pk: "CENTRE#ridge",
    sk: "PROFILE",
    centreId: "ridge",
    name: "Ridge",
    active: true,
    gsi1pk: "CENTRES",
    gsi1sk: "ridge",
  });
  for (const id of ["pinecrest", "cedarvale"]) {
    await deps.shelters.create(
      { shelterId: id, name: id, district: "", latitude: 28.6, longitude: 77.2, occupancy: 10 },
      "t0",
    );
  }
  const people = {
    admin: user("admin", "PLATFORM_ADMIN"),
    centre: user("centre", "COLLECTION_CENTRE_MANAGER"),
    shelter: user("shelter", "SHELTER_MANAGER"),
    volunteer: user("volunteer", "VOLUNTEER"),
    viewer: user("viewer", "OPERATIONS_VIEWER"),
  };
  for (const u of Object.values(people)) await deps.users.create(u);
  return { fake, doc, deps, idp, people };
}
