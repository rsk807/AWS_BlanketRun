import { cognitoProvider } from "../auth/cognito";
import { parseCookies, routeAuth, type AuthDeps } from "../auth/routes";
import { dynamoSessionStore } from "../auth/sessions";
import { loadCognitoConfig, loadConfig } from "../config";
import { errorMessage, errorName, log } from "../log";
import { documentClient } from "../store/dynamo";
import { dynamoRequestRepo, dynamoUserRepo } from "../store/users";

import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";

const config = loadConfig();
const cognito = loadCognitoConfig();
const doc = documentClient();
const deps: AuthDeps = {
  idp: cognitoProvider(cognito),
  sessions: dynamoSessionStore(doc, config.tableName),
  users: dynamoUserRepo(doc, config.tableName),
  requests: dynamoRequestRepo(doc, config.tableName),
  doc,
  table: config.tableName,
  allowedOrigins: cognito.allowedOrigins,
  sessionDays: cognito.sessionDays,
  nowMs: () => Date.now(),
};

/**
 * The auth service (no JWT authorizer: these routes create sessions). CORS,
 * including credentials for the exact app origin, is configured on API Gateway.
 */
export async function handler(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyStructuredResultV2> {
  const headers = Object.fromEntries(Object.entries(event.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  let body: Record<string, unknown> = {};
  if (event.body) {
    if (event.body.length > 8_192) return { statusCode: 413, body: "" };
    try {
      const raw = event.isBase64Encoded ? Buffer.from(event.body, "base64").toString("utf8") : event.body;
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) body = parsed as Record<string, unknown>;
    } catch {
      return {
        statusCode: 400,
        headers: { "content-type": "application/json" },
        body: '{"kind":"error","code":"INVALID_INPUT"}',
      };
    }
  }
  try {
    const res = await routeAuth(deps, {
      method: event.requestContext.http.method,
      path: event.rawPath,
      headers,
      cookies: parseCookies(event.cookies),
      body,
      sourceIp: event.requestContext.http.sourceIp,
    });
    return {
      statusCode: res.status,
      headers: { "content-type": "application/json", "cache-control": "no-store" },
      cookies: res.cookies,
      body: res.body === null ? "" : JSON.stringify(res.body),
    };
  } catch (err) {
    // No request bodies (which hold passwords) are ever logged.
    log.error("auth.unhandled", { path: event.rawPath, error: errorName(err), message: errorMessage(err) });
    return {
      statusCode: 500,
      headers: { "content-type": "application/json", "cache-control": "no-store" },
      body: JSON.stringify({
        kind: "error",
        code: "UNAVAILABLE",
        message: "Sign-in is unavailable right now. Try again shortly.",
      }),
    };
  }
}
