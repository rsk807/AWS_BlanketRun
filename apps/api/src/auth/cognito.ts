import {
  AdminAddUserToGroupCommand,
  AdminCreateUserCommand,
  AdminDeleteUserCommand,
  AdminRemoveUserFromGroupCommand,
  AdminUserGlobalSignOutCommand,
  AssociateSoftwareTokenCommand,
  CognitoIdentityProviderClient,
  ConfirmForgotPasswordCommand,
  ForgotPasswordCommand,
  GetTokensFromRefreshTokenCommand,
  GetUserCommand,
  InitiateAuthCommand,
  RespondToAuthChallengeCommand,
  RevokeTokenCommand,
  SetUserMFAPreferenceCommand,
  VerifySoftwareTokenCommand,
  type AuthenticationResultType,
} from "@aws-sdk/client-cognito-identity-provider";
import { createHmac } from "node:crypto";

/**
 * The only code that talks to Cognito. Everything else uses the
 * IdentityProvider interface, so routes can be tested without AWS.
 */
export type CognitoResult =
  | { kind: "tokens"; accessToken: string; idToken: string; refreshToken?: string; expiresIn: number }
  | { kind: "challenge"; name: string; session: string; username: string };

export type AuthErrorCode =
  | "INVALID_CREDENTIALS"
  | "RESET_REQUIRED"
  | "THROTTLED"
  | "CODE_MISMATCH"
  | "CODE_EXPIRED"
  | "WEAK_PASSWORD"
  | "INVALID_SESSION"
  | "USER_EXISTS"
  | "UNAVAILABLE";

export class AuthError extends Error {
  override name = "AuthError";
  constructor(readonly code: AuthErrorCode) {
    super(code);
  }
}

export interface IdentityProvider {
  passwordAuth(email: string, password: string): Promise<CognitoResult>;
  respond(name: string, session: string, username: string, answers: Record<string, string>): Promise<CognitoResult>;
  associateTotp(input: { session?: string; accessToken?: string }): Promise<{ secretCode: string; session?: string }>;
  verifyTotp(input: { session?: string; accessToken?: string; code: string }): Promise<{ session?: string }>;
  preferTotp(accessToken: string): Promise<void>;
  hasTotp(accessToken: string): Promise<boolean>;
  refresh(
    refreshToken: string,
  ): Promise<{ accessToken: string; idToken: string; expiresIn: number; refreshToken?: string }>;
  revoke(refreshToken: string): Promise<void>;
  forgotPassword(email: string): Promise<void>;
  confirmForgotPassword(email: string, code: string, newPassword: string): Promise<void>;
  /** Admin: creates the user with a temporary password emailed by Cognito; returns the sub. */
  invite(email: string, name: string): Promise<{ sub: string; username: string }>;
  addToGroup(username: string, group: string): Promise<void>;
  removeFromGroup(username: string, group: string): Promise<void>;
  globalSignOut(username: string): Promise<void>;
  /** Undoes an invitation whose database records couldn't be written. */
  deleteInvited(username: string): Promise<void>;
}

/** Claims from an ID token that came straight from Cognito over TLS (not from a client). */
export function idTokenClaims(idToken: string): { sub: string; email: string; username: string } {
  const payload = JSON.parse(Buffer.from(idToken.split(".")[1] ?? "", "base64url").toString("utf8")) as Record<
    string,
    unknown
  >;
  const text = (v: unknown) => (typeof v === "string" ? v : "");
  const sub = text(payload.sub);
  return { sub, email: text(payload.email), username: text(payload["cognito:username"]) || sub };
}

/**
 * Seconds until a Cognito JWT expires, read from its exp claim, so the
 * browser renews on time whatever the pool's token lifetime is.
 */
export function secondsLeft(jwt: string, nowMs: number): number {
  try {
    const payload = JSON.parse(Buffer.from(jwt.split(".")[1] ?? "", "base64url").toString("utf8")) as { exp?: unknown };
    if (typeof payload.exp === "number") return Math.max(0, Math.floor(payload.exp - nowMs / 1000));
  } catch {
    // Not a readable JWT: fall through to the shortest lifetime we configure.
  }
  return 900;
}

function mapError(err: unknown): never {
  switch ((err as Error)?.name) {
    case "NotAuthorizedException":
    case "UserNotFoundException":
    case "UserNotConfirmedException":
      throw new AuthError("INVALID_CREDENTIALS");
    case "PasswordResetRequiredException":
      throw new AuthError("RESET_REQUIRED");
    case "TooManyRequestsException":
    case "LimitExceededException":
    case "TooManyFailedAttemptsException":
      throw new AuthError("THROTTLED");
    case "CodeMismatchException":
    case "EnableSoftwareTokenMFAException":
      throw new AuthError("CODE_MISMATCH");
    case "ExpiredCodeException":
      throw new AuthError("CODE_EXPIRED");
    case "InvalidPasswordException":
      throw new AuthError("WEAK_PASSWORD");
    case "UsernameExistsException":
      throw new AuthError("USER_EXISTS");
    case "InvalidParameterException":
      throw new AuthError("INVALID_SESSION");
  }
  throw err;
}

function tokensFrom(r: AuthenticationResultType | undefined): CognitoResult {
  if (!r?.AccessToken || !r.IdToken) throw new AuthError("UNAVAILABLE");
  return {
    kind: "tokens",
    accessToken: r.AccessToken,
    idToken: r.IdToken,
    refreshToken: r.RefreshToken,
    expiresIn: r.ExpiresIn ?? 3600,
  };
}

export function cognitoProvider(cfg: { userPoolId: string; clientId: string; clientSecret: string }): IdentityProvider {
  const client = new CognitoIdentityProviderClient({});
  const secretHash = (username: string) =>
    createHmac("sha256", cfg.clientSecret)
      .update(username + cfg.clientId)
      .digest("base64");

  const call = async <T>(fn: () => Promise<T>) => {
    try {
      return await fn();
    } catch (err) {
      mapError(err);
    }
  };

  return {
    async passwordAuth(email, password) {
      const res = await call(() =>
        client.send(
          new InitiateAuthCommand({
            AuthFlow: "USER_PASSWORD_AUTH",
            ClientId: cfg.clientId,
            AuthParameters: { USERNAME: email, PASSWORD: password, SECRET_HASH: secretHash(email) },
          }),
        ),
      );
      if (res.ChallengeName) {
        return {
          kind: "challenge",
          name: res.ChallengeName,
          session: res.Session ?? "",
          username: res.ChallengeParameters?.USER_ID_FOR_SRP ?? res.ChallengeParameters?.USERNAME ?? email,
        };
      }
      return tokensFrom(res.AuthenticationResult);
    },
    async respond(name, session, username, answers) {
      const res = await call(() =>
        client.send(
          new RespondToAuthChallengeCommand({
            ClientId: cfg.clientId,
            ChallengeName: name as never,
            Session: session,
            ChallengeResponses: { USERNAME: username, SECRET_HASH: secretHash(username), ...answers },
          }),
        ),
      );
      if (res.ChallengeName) {
        return { kind: "challenge", name: res.ChallengeName, session: res.Session ?? "", username };
      }
      return tokensFrom(res.AuthenticationResult);
    },
    async associateTotp({ session, accessToken }) {
      const res = await call(() =>
        client.send(new AssociateSoftwareTokenCommand({ Session: session, AccessToken: accessToken })),
      );
      if (!res.SecretCode) throw new AuthError("UNAVAILABLE");
      return { secretCode: res.SecretCode, session: res.Session };
    },
    async verifyTotp({ session, accessToken, code }) {
      const res = await call(() =>
        client.send(
          new VerifySoftwareTokenCommand({
            Session: session,
            AccessToken: accessToken,
            UserCode: code,
            FriendlyDeviceName: "Blanket Run",
          }),
        ),
      );
      if (res.Status !== "SUCCESS") throw new AuthError("CODE_MISMATCH");
      return { session: res.Session };
    },
    async preferTotp(accessToken) {
      await call(() =>
        client.send(
          new SetUserMFAPreferenceCommand({
            AccessToken: accessToken,
            SoftwareTokenMfaSettings: { Enabled: true, PreferredMfa: true },
          }),
        ),
      );
    },
    async hasTotp(accessToken) {
      const res = await call(() => client.send(new GetUserCommand({ AccessToken: accessToken })));
      return (res.UserMFASettingList ?? []).includes("SOFTWARE_TOKEN_MFA");
    },
    async refresh(refreshToken) {
      const res = await call(() =>
        client.send(
          new GetTokensFromRefreshTokenCommand({
            ClientId: cfg.clientId,
            ClientSecret: cfg.clientSecret,
            RefreshToken: refreshToken,
          }),
        ),
      );
      const t = tokensFrom(res.AuthenticationResult) as Extract<CognitoResult, { kind: "tokens" }>;
      return { accessToken: t.accessToken, idToken: t.idToken, expiresIn: t.expiresIn, refreshToken: t.refreshToken };
    },
    async revoke(refreshToken) {
      await call(() =>
        client.send(
          new RevokeTokenCommand({ ClientId: cfg.clientId, ClientSecret: cfg.clientSecret, Token: refreshToken }),
        ),
      );
    },
    async forgotPassword(email) {
      await call(() =>
        client.send(
          new ForgotPasswordCommand({ ClientId: cfg.clientId, Username: email, SecretHash: secretHash(email) }),
        ),
      );
    },
    async confirmForgotPassword(email, code, newPassword) {
      await call(() =>
        client.send(
          new ConfirmForgotPasswordCommand({
            ClientId: cfg.clientId,
            Username: email,
            ConfirmationCode: code,
            Password: newPassword,
            SecretHash: secretHash(email),
          }),
        ),
      );
    },
    async invite(email, name) {
      const res = await call(() =>
        client.send(
          new AdminCreateUserCommand({
            UserPoolId: cfg.userPoolId,
            Username: email,
            UserAttributes: [
              { Name: "email", Value: email },
              { Name: "email_verified", Value: "true" },
              { Name: "name", Value: name },
            ],
            DesiredDeliveryMediums: ["EMAIL"],
          }),
        ),
      );
      const sub = res.User?.Attributes?.find((a) => a.Name === "sub")?.Value;
      if (!sub || !res.User?.Username) throw new AuthError("UNAVAILABLE");
      return { sub, username: res.User.Username };
    },
    async addToGroup(username, group) {
      await call(() =>
        client.send(
          new AdminAddUserToGroupCommand({ UserPoolId: cfg.userPoolId, Username: username, GroupName: group }),
        ),
      );
    },
    async removeFromGroup(username, group) {
      await call(() =>
        client.send(
          new AdminRemoveUserFromGroupCommand({ UserPoolId: cfg.userPoolId, Username: username, GroupName: group }),
        ),
      );
    },
    async globalSignOut(username) {
      await call(() =>
        client.send(new AdminUserGlobalSignOutCommand({ UserPoolId: cfg.userPoolId, Username: username })),
      );
    },
    async deleteInvited(username) {
      await call(() => client.send(new AdminDeleteUserCommand({ UserPoolId: cfg.userPoolId, Username: username })));
    },
  };
}
