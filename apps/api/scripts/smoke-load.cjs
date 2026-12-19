// Loads each built Lambda bundle in plain Node (as the Lambda runtime would)
// and checks it exports a handler. Uses dummy configuration; makes no AWS calls.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

// Copy each index.js into an empty directory with no package.json, as in the
// Lambda zip, so Node treats it as CommonJS exactly as the runtime will.
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "br-lambda-smoke-"));
const load = (name) => {
  const dir = path.join(sandbox, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(path.join(__dirname, "..", "dist", "lambda", name, "index.js"), path.join(dir, "index.js"));
  return require(path.join(dir, "index.js"));
};

Object.assign(process.env, {
  AWS_REGION: "ap-south-1",
  TABLE_NAME: "smoke-test",
  COGNITO_USER_POOL_ID: "ap-south-1_smoke",
  COGNITO_CLIENT_ID: "smoke",
  COGNITO_CLIENT_SECRET: "smoke",
  ALLOWED_ORIGINS: "https://example.org",
});

let failed = 0;
for (const name of ["http-api", "auth-api", "cold-wave-scheduled", "release-expired-holds", "events-publisher"]) {
  try {
    const mod = load(name);
    if (typeof mod.handler !== "function") throw new Error("no handler export");
    process.stdout.write(`ok   ${name}\n`);
  } catch (err) {
    failed++;
    process.stdout.write(`FAIL ${name}: ${err.message}\n`);
  }
}
const dist = (n) => require(path.join(sandbox, n, "index.js"));

// Two requests that are refused before any AWS call.
void (async () => {
  const api = await dist("http-api").handler({
    rawPath: "/v1/me",
    requestContext: { http: { method: "GET" }, authorizer: { jwt: { claims: {} } } },
  });
  const auth = await dist("auth-api").handler({
    rawPath: "/auth/login",
    headers: { origin: "https://evil.example", "x-br-csrf": "1", "content-type": "application/json" },
    requestContext: { http: { method: "POST" } },
    body: "{}",
  });
  for (const [label, got, want] of [
    ["http-api without a token", api.statusCode, 401],
    ["auth-api from a foreign origin", auth.statusCode, 403],
  ]) {
    if (got === want) process.stdout.write(`ok   ${label} -> ${got}\n`);
    else {
      failed++;
      process.stdout.write(`FAIL ${label}: ${got}, expected ${want}\n`);
    }
  }
  process.exit(failed ? 1 : 0);
})().catch((err) => {
  process.stdout.write(`FAIL ${err.message}\n`);
  process.exit(1);
});
