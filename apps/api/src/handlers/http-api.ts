import { cognitoProvider } from "../auth/cognito";
import { isRevoked } from "../auth/revocation";
import { loadCognitoConfig, loadConfig } from "../config";
import { claimsFrom, resolveCaller } from "../http/auth";
import { route, type HttpDeps } from "../http/router";
import { errorMessage, errorName, log } from "../log";
import { documentClient, dynamoForecastStore, dynamoNeedRepo, dynamoShelterRepo } from "../store/dynamo";
import { dynamoRequestRepo, dynamoUserRepo } from "../store/users";

import type { APIGatewayProxyEventV2WithJWTAuthorizer, APIGatewayProxyResultV2 } from "aws-lambda";

const config = loadConfig();
const cognito = loadCognitoConfig();
const doc = documentClient();
const deps: HttpDeps = {
  doc,
  table: config.tableName,
  shelters: dynamoShelterRepo(doc, config.tableName),
  needs: dynamoNeedRepo(doc, config.tableName),
  forecasts: dynamoForecastStore(doc, config.tableName),
  users: dynamoUserRepo(doc, config.tableName),
  requests: dynamoRequestRepo(doc, config.tableName),
  idp: cognitoProvider(cognito),
  nowMs: () => Date.now(),
  realtime:
    process.env.EVENTS_HTTP_HOST && process.env.EVENTS_REALTIME_HOST
      ? { httpHost: process.env.EVENTS_HTTP_HOST, realtimeHost: process.env.EVENTS_REALTIME_HOST }
      : null,
};

const json = (status: number, body: unknown): APIGatewayProxyResultV2 => ({
  statusCode: status,
  headers: { "content-type": "application/json", "cache-control": "no-store" },
  body: JSON.stringify(body),
});

/**
 * API Gateway HTTP API (payload v2). The JWT authorizer has already checked
 * the access token's signature, issuer, audience and expiry. This handler then
 * loads the caller's role and scope from DynamoDB: nothing about who the
 * caller is or what they own is taken from the request.
 */
export async function handler(event: APIGatewayProxyEventV2WithJWTAuthorizer): Promise<APIGatewayProxyResultV2> {
  let body: Record<string, unknown> = {};
  if (event.body) {
    if (event.body.length > 16_384) return json(413, { error: "Request body too large." });
    try {
      const raw = event.isBase64Encoded ? Buffer.from(event.body, "base64").toString("utf8") : event.body;
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
      body = parsed as Record<string, unknown>;
    } catch {
      return json(400, { error: "Body must be a JSON object." });
    }
  }
  try {
    const who = await resolveCaller(deps.users, claimsFrom(event, cognito.clientId), (jti) =>
      isRevoked(doc, config.tableName, jti),
    );
    if (!who.ok) return json(who.status, { error: who.error });
    const result = await route(
      deps,
      who.caller,
      event.requestContext.http.method,
      event.rawPath,
      body,
      event.queryStringParameters ?? {},
    );
    return json(result.status, result.body);
  } catch (err) {
    // Never return internal errors or stack traces to the client.
    log.error("http.unhandled", { path: event.rawPath, error: errorName(err), message: errorMessage(err) });
    return json(500, { error: "Something went wrong. Try again." });
  }
}
