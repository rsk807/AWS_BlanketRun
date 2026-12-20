import {
  AdminAddUserToGroupCommand,
  AdminCreateUserCommand,
  AdminDeleteUserCommand,
  AdminGetUserCommand,
  ListUsersCommand,
  AdminSetUserPasswordCommand,
  CognitoIdentityProviderClient,
  DescribeUserPoolCommand,
} from "@aws-sdk/client-cognito-identity-provider";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { defaultProvider } from "@aws-sdk/credential-provider-node";
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  ScanCommand,
} from "@aws-sdk/lib-dynamodb";
/**
 * Live end-to-end check against the deployed Blanket Run stack (real Cognito,
 * API Gateway, Lambda, DynamoDB and AppSync Events). Nothing here is mocked.
 *
 *   AWS_PROFILE=BlanketRun E2E_API=https://<api> E2E_STATE=/path/state.json \
 *     bun apps/api/scripts/e2e-live.ts <mode>
 *
 * - preflight:    read-only (no sign-in): HTTPS, routing, authorizer, CORS,
 *                 the auth origin and CSRF guards.
 * - run:          writes. Creates e2e- people and places, drives every workflow.
 * - verify:       read-only (DynamoDB reads, no sign-in): hold expiry, and the
 *                 hourly demand suggestion once the cold-wave job has run.
 * - decide:       writes (shelter manager sign-in, two demand decisions).
 *                 Accepts tonight's blankets, then checks a stale-revision 409.
 * - pages:        writes only sign-ins (sessions, audit). Walks every paged
 *                 list with small pages and checks cursor scope.
 * - later:        writes (sign-ins, a demand decision). Demand decisions through
 *                 the API, including a stale-revision refusal.
 * - cleanup-plan: read-only. Lists and saves the exact users and keys cleanup
 *                 may delete, and what it keeps.
 * - cleanup:      writes. Deletes exactly that saved plan (if under 15 minutes
 *                 old), re-checking each item, then reads AWS back. Keeps the
 *                 audit log, job history and cached forecasts.
 *
 * Every record and user it creates is prefixed e2e-, invitations go to
 * plus-addresses of E2E_MAILBOX (or per role, E2E_MAILBOXES), and it refuses to run outside account
 * 466578118722. The state file holds the throwaway e2e passwords and TOTP
 * secret until cleanup: keep it out of the repo.
 */
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

import { e2eAddress, parseMailboxes, redact } from "./e2e-mailboxes";

const ACCOUNT = "466578118722";
const REGION = "ap-south-1";
const PROFILE = "BlanketRun";
const POOL = process.env.E2E_POOL_ID ?? "ap-south-1_tCO8qvMoV";
const TABLE = process.env.E2E_TABLE ?? "blanketrun";
const ORIGIN = process.env.E2E_ORIGIN ?? "https://blanket-run.antiroot.tech";
const API = (process.env.E2E_API ?? "").replace(/\/+$/, "");
const STATE = process.env.E2E_STATE ?? "";
const MAILBOX = process.env.E2E_MAILBOX ?? "";

if (process.env.AWS_ACCESS_KEY_ID) throw new Error("STOP: env credentials set; use the BlanketRun profile only.");
if (!API || !STATE) throw new Error("Set E2E_API and E2E_STATE (and E2E_MAILBOX / E2E_MAILBOXES for run).");
const MAILBOXES = process.argv[2] === "run" ? parseMailboxes(process.env.E2E_MAILBOXES, MAILBOX) : {};

// Env credentials are refused above, so this resolves the named profile only.
const credentials = defaultProvider({ profile: PROFILE });
const idp = new CognitoIdentityProviderClient({ region: REGION, credentials });
const doc = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION, credentials }));

/* ------------------------------------------------------------------ report */

type Check = { name: string; ok: boolean; detail?: string };
const checks: Check[] = [];
const out = (line: string) => void process.stdout.write(`${line}\n`);
function check(name: string, ok: boolean, detail?: unknown) {
  const shown = detail === undefined ? undefined : redact(detail).slice(0, 300);
  checks.push({ name, ok, detail: shown });
  out(`${ok ? "PASS" : "FAIL"}  ${name}${ok || shown === undefined ? "" : `  ${shown}`}`);
}

/* ------------------------------------------------------------------- state */

interface Person {
  email: string;
  password: string;
  sub?: string;
  totp?: string;
}
interface State {
  runId: string;
  /** Per-run ids, so no run ever reuses another's records or accounts. */
  ids: { centre: string; shelter: string; van: string; centre2: string; shelter2: string };
  startedAt: string;
  people: Record<string, Person>;
  expiryHold?: { requestId: string; claimedAt: number; availableBefore: number };
  plan?: CleanupPlan;
  checks?: Check[];
}
const load = (): State => {
  const s = JSON.parse(readFileSync(STATE, "utf8")) as State;
  if (!s.ids) throw new Error("This state file is from an older run format; it can't be resumed.");
  runTag = s.runId;
  return s;
};
const save = (s: State) => writeFileSync(STATE, JSON.stringify(s, null, 2), { mode: 0o600 });

/** A fresh plus-address per run and role, e.g. you+e2e-1a2b3c4d-admin@example.com. */
let runTag = "";
const mail = (tag: string) => {
  const box = MAILBOXES[tag];
  if (!box) throw new Error(`No mailbox for "${tag}"`);
  return e2eAddress(box, runTag, tag);
};
const password = () => `E2e-${randomBytes(12).toString("base64url")}9!`;

/* -------------------------------------------------------------------- TOTP */

function base32(s: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const c of s.replace(/=+$/, "").toUpperCase()) bits += alphabet.indexOf(c).toString(2).padStart(5, "0");
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}
function totp(secret: string, at = Date.now()): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const h = createHmac("sha1", base32(secret)).update(counter).digest();
  const o = h[h.length - 1]! & 0xf;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

/* --------------------------------------------------------------------- API */

type Res = { status: number; body: Record<string, unknown> };

async function auth(path: string, body: Record<string, unknown>): Promise<Res> {
  const r = await fetch(`${API}/auth/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN, "x-br-csrf": "1" },
    body: JSON.stringify(body),
  });
  return { status: r.status, body: ((await r.json().catch(() => ({}))) ?? {}) as Record<string, unknown> };
}

async function call(token: string | null, method: string, path: string, body?: unknown): Promise<Res> {
  const r = await fetch(`${API}${path}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, body: ((await r.json().catch(() => ({}))) ?? {}) as Record<string, unknown> };
}

/** Sign in through the real auth API, enrolling or answering TOTP for admins. */
async function signIn(p: Person): Promise<string> {
  let r = await auth("login", { email: p.email, password: p.password });
  if (r.body.kind === "challenge" && r.body.challenge === "MFA_SETUP") {
    p.totp = String(r.body.secretCode);
    r = await auth("challenge", { challenge: "MFA_SETUP", session: r.body.session, code: totp(p.totp) });
  } else if (r.body.kind === "challenge" && r.body.challenge === "SOFTWARE_TOKEN_MFA") {
    if (!p.totp) throw new Error(`${p.email}: TOTP secret missing`);
    r = await auth("challenge", { challenge: "SOFTWARE_TOKEN_MFA", session: r.body.session, code: totp(p.totp) });
  }
  if (r.body.kind !== "signed-in")
    throw new Error(`sign-in failed for ${p.email}: ${r.status} ${JSON.stringify(r.body)}`);
  return String(r.body.accessToken);
}

/* ----------------------------------------------------------------- helpers */

/** Refuse to touch anything unless the profile resolves to the BlanketRun account. */
async function accountOk() {
  const pool = await idp.send(new DescribeUserPoolCommand({ UserPoolId: POOL }));
  if (!pool.UserPool?.Arn?.includes(`:${ACCOUNT}:userpool/`)) {
    throw new Error(`STOP: the pool resolved through this profile is not in ${ACCOUNT}`);
  }
}

async function setPassword(email: string, pw: string) {
  await idp.send(new AdminSetUserPasswordCommand({ UserPoolId: POOL, Username: email, Password: pw, Permanent: true }));
}

const stockOf = async (token: string, centreId: string, item: string) => {
  const r = await call(token, "GET", "/v1/centres");
  const c = (
    r.body.centres as {
      centreId: string;
      stock: { item: string; available: number; held: number; delivered: number }[];
    }[]
  ).find((x) => x.centreId === centreId);
  return c?.stock.find((s) => s.item === item) ?? { item, available: 0, held: 0, delivered: 0 };
};

/* ---------------------------------------------------------------- realtime */

function listen(body: Record<string, unknown>, token: string) {
  const cfg = body as { httpHost: string; realtimeHost: string; channel: string };
  const { httpHost, realtimeHost } = cfg;
  const header = Buffer.from(JSON.stringify({ host: httpHost, Authorization: token })).toString("base64url");
  const events: string[] = [];
  const raw: string[] = [];
  let subscribed = false;
  let error: string | null = null;
  const ws = new WebSocket(`wss://${realtimeHost}/event/realtime`, ["aws-appsync-event-ws", `header-${header}`]);
  const ready = new Promise<void>((resolve) => {
    const id = randomUUID();
    ws.addEventListener("open", () => ws.send(JSON.stringify({ type: "connection_init" })));
    ws.addEventListener("message", (m) => {
      const msg = JSON.parse(String(m.data)) as Record<string, unknown>;
      if (msg.type === "connection_ack") {
        ws.send(
          JSON.stringify({
            type: "subscribe",
            id,
            channel: cfg.channel,
            authorization: { host: httpHost, Authorization: token },
          }),
        );
      } else if (msg.type === "subscribe_success") {
        subscribed = true;
        resolve();
      } else if (msg.type === "data") {
        for (const e of [msg.event].flat()) {
          raw.push(String(e));
          try {
            events.push(String((JSON.parse(String(e)) as { type?: string }).type));
          } catch {
            events.push("unparsed");
          }
        }
      } else if (String(msg.type).endsWith("error")) {
        error = JSON.stringify(msg).slice(0, 300);
        resolve();
      }
    });
    ws.addEventListener("error", () => {
      error = "socket error";
      resolve();
    });
    setTimeout(resolve, 15_000);
  });
  return { ready, events, raw, close: () => ws.close(), status: () => ({ subscribed, error }) };
}

/* -------------------------------------------------------------------- run */

async function run() {
  if (existsSync(STATE)) throw new Error(`${STATE} exists: use a new E2E_STATE path for a fresh run.`);
  const runId = randomUUID().slice(0, 8);
  runTag = runId;
  const s: State = {
    runId,
    ids: {
      centre: `e2e-centre-${runId}`,
      shelter: `e2e-shelter-${runId}`,
      van: `e2e-van-${runId}`,
      centre2: `e2e-centre2-${runId}`,
      shelter2: `e2e-shelter2-${runId}`,
    },
    startedAt: new Date().toISOString(),
    people: {},
  };
  const { centre, shelter, van, centre2, shelter2 } = s.ids;
  const people = s.people;
  save(s);

  // 1. Bootstrap an e2e admin the same way the first admin was (no email sent).
  people.admin = { email: mail("admin"), password: password() };
  save(s);
  const created = await idp.send(
    new AdminCreateUserCommand({
      UserPoolId: POOL,
      Username: people.admin.email,
      MessageAction: "SUPPRESS",
      UserAttributes: [
        { Name: "email", Value: people.admin.email },
        { Name: "email_verified", Value: "true" },
        { Name: "name", Value: "e2e Admin" },
      ],
    }),
  );
  people.admin.sub = created.User?.Attributes?.find((x) => x.Name === "sub")?.Value;
  save(s);
  await setPassword(people.admin.email, people.admin.password);
  await idp.send(
    new AdminAddUserToGroupCommand({ UserPoolId: POOL, Username: people.admin.email, GroupName: "admin" }),
  );
  await doc.send(
    new PutCommand({
      TableName: TABLE,
      Item: {
        pk: `USER#${people.admin.sub}`,
        sk: "PROFILE",
        sub: people.admin.sub,
        email: people.admin.email,
        name: "e2e Admin",
        role: "PLATFORM_ADMIN",
        status: "INVITED",
        createdAt: new Date().toISOString(),
        invitedBy: "e2e-harness",
        gsi1pk: "USERS",
        gsi1sk: `PLATFORM_ADMIN#${people.admin.email}`,
      },
      ConditionExpression: "attribute_not_exists(pk)",
    }),
  );

  // 2. Authentication.
  const firstStep = await auth("login", { email: people.admin.email, password: people.admin.password });
  check(
    "admin sign-in demands TOTP enrolment before any session",
    firstStep.body.challenge === "MFA_SETUP" && !firstStep.body.accessToken,
    firstStep.body.kind,
  );
  const wrongPw = await auth("login", { email: people.admin.email, password: "Wrong-password-1!" });
  check("wrong password is refused", wrongPw.status >= 400 && !wrongPw.body.accessToken, wrongPw.status);
  const badOrigin = await fetch(`${API}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://evil.example", "x-br-csrf": "1" },
    body: "{}",
  });
  check("auth API refuses other origins", badOrigin.status === 403, badOrigin.status);
  // Enrol through the challenge the first step opened.
  people.admin.totp = String(firstStep.body.secretCode);
  const enrolled = await auth("challenge", {
    challenge: "MFA_SETUP",
    session: firstStep.body.session,
    code: totp(people.admin.totp),
  });
  check(
    "admin enrols an authenticator and gets a session",
    enrolled.body.kind === "signed-in",
    enrolled.body.kind ?? enrolled.status,
  );
  save(s);
  const admin = String(enrolled.body.accessToken);
  const me = await call(admin, "GET", "/v1/me");
  check(
    "GET /v1/me shows the admin as ACTIVE after first sign-in",
    me.status === 200 && (me.body.user as { status?: string })?.status === "ACTIVE",
    me.body,
  );
  check("data API refuses requests without a token", (await call(null, "GET", "/v1/me")).status === 401);
  check("data API refuses a forged token", (await call("e30.e30.e30", "GET", "/v1/me")).status === 401);

  // 3. Places.
  const c1 = await call(admin, "POST", "/v1/centres", {
    centreId: centre,
    name: "e2e Centre",
    latitude: 28.6139,
    longitude: 77.209,
  });
  check("admin registers a collection centre", c1.status === 201, c1);
  const c2 = await call(admin, "POST", "/v1/centres", { centreId: centre, name: "dup" });
  check("registering the same centre id twice is refused", c2.status === 409, c2.status);
  const sh = await call(admin, "POST", "/v1/shelters", {
    shelterId: shelter,
    name: "e2e Shelter",
    district: "e2e",
    latitude: 28.6519,
    longitude: 77.2315,
    occupancy: 40,
    capacity: 60,
  });
  check("admin registers a shelter", sh.status === 201, sh);
  const cTwo = await call(admin, "POST", "/v1/centres", { centreId: centre2, name: "e2e Centre Two" });
  check("admin registers a second centre (for cross-resource checks)", cTwo.status === 201, cTwo);
  const sh2 = await call(admin, "POST", "/v1/shelters", {
    shelterId: shelter2,
    name: "e2e Shelter Two",
    latitude: 28.5355,
    longitude: 77.391,
    occupancy: 10,
  });
  check("admin registers a second shelter (for cross-resource checks)", sh2.status === 201, sh2);
  const v = await call(admin, "POST", "/v1/vehicles", {
    vehicleId: van,
    label: "e2e Van",
    capacitySlots: 10,
    homeCentreId: centre,
  });
  check("admin registers a van", v.status === 201, v);

  // 4. People: invitations (real Cognito emails to plus-addresses), approval, rejection.
  const invite = async (tag: string, name: string, role: string, scope: Record<string, string[]>) => {
    const p: Person = { email: mail(tag), password: password() };
    people[tag] = p;
    const r = await call(admin, "POST", "/v1/users", { email: p.email, name, role, ...scope });
    check(`admin invites a ${role}`, r.status === 201, r);
    p.sub = String(r.body.sub);
    save(s);
    await setPassword(p.email, p.password); // stands in for the emailed temporary password
    return p;
  };
  await invite("centre", "e2e Centre Manager", "COLLECTION_CENTRE_MANAGER", { centreIds: [centre] });
  await invite("shelter", "e2e Shelter Manager", "SHELTER_MANAGER", { shelterIds: [shelter] });
  await invite("viewer", "e2e Viewer", "OPERATIONS_VIEWER", {});

  const askFor = async (tag: string, name: string) => {
    const r = await auth("access-request", { name, email: mail(tag), note: `e2e ${s.runId}` });
    check(`public access request accepted (${tag})`, r.status === 202, r.status);
  };
  await askFor("vol1", "e2e Volunteer One");
  await askFor("vol2", "e2e Volunteer Two");
  await askFor("reject", "e2e Rejected");
  const pending = (await call(admin, "GET", "/v1/access-requests")).body.requests as { id: string; email: string }[];
  const reqFor = (tag: string) => pending.find((r) => r.email === mail(tag));
  check(
    "admin sees the three requests",
    ["vol1", "vol2", "reject"].every((t) => reqFor(t)),
    pending.length,
  );
  for (const tag of ["vol1", "vol2"]) {
    const r = await call(admin, "POST", `/v1/access-requests/${reqFor(tag)!.id}/approve`, {});
    check(`admin approves ${tag}: invited as a volunteer`, r.status === 201 && Boolean(r.body.sub), r);
    const p: Person = { email: mail(tag), password: password(), sub: String(r.body.sub) };
    people[tag] = p;
    save(s);
    await setPassword(p.email, p.password);
  }
  const again = await call(admin, "POST", `/v1/access-requests/${reqFor("vol1")!.id}/approve`, {});
  check("approving the same request twice is refused", again.status === 409, again.status);
  const rej = await call(admin, "POST", `/v1/access-requests/${reqFor("reject")!.id}/reject`, {});
  check("admin rejects a request", rej.status === 200, rej);
  const rejLogin = await auth("login", { email: mail("reject"), password: "Anything-123!" });
  check(
    "a rejected person has no account to sign in to",
    rejLogin.status >= 400 && !rejLogin.body.accessToken,
    rejLogin.status,
  );

  const centreMgr = await signIn(people.centre!);
  const shelterMgr = await signIn(people.shelter!);
  const viewer = await signIn(people.viewer!);
  const vol1 = await signIn(people.vol1!);
  const vol2 = await signIn(people.vol2!);
  check("every invited role signs in through the auth API", true);

  // 5. Live updates: subscribe as the volunteer before anything changes.
  const rtCfg = await call(vol1, "GET", "/v1/config/realtime");
  check("realtime config is served to signed-in users", rtCfg.status === 200, rtCfg);
  const rt = listen(rtCfg.body, vol1);
  await rt.ready;
  check("AppSync Events: volunteer's Cognito token subscribes to /village/*", rt.status().subscribed, rt.status());

  // 6. Role permissions (server-side).
  const deny = async (name: string, token: string, method: string, path: string, body?: unknown) => {
    const r = await call(token, method, path, body);
    check(`refused: ${name}`, r.status === 403, r.status);
  };
  await deny("volunteer registers a centre", vol1, "POST", "/v1/centres", { centreId: "e2e-x", name: "x" });
  await deny("volunteer reads the audit log", vol1, "GET", "/v1/audit");
  await deny("volunteer lists users", vol1, "GET", "/v1/users");
  await deny("viewer claims stock", viewer, "POST", "/v1/reservations", {
    requestId: "e2e-viewer",
    centreId: centre,
    item: "THERMAL_BLANKET",
    quantity: 1,
    shelterId: shelter,
  });
  await deny("viewer records a donation", viewer, "POST", `/v1/centres/${centre}/donations`, {
    intakeId: "e2e-v",
    item: "THERMAL_BLANKET",
    quantity: 1,
  });
  await deny("shelter manager records a donation", shelterMgr, "POST", `/v1/centres/${centre}/donations`, {
    intakeId: "e2e-s",
    item: "THERMAL_BLANKET",
    quantity: 1,
  });
  await deny("centre manager edits shelter counts", centreMgr, "PUT", `/v1/shelters/${shelter}/counts`, {
    occupancy: 1,
    stock: { BLANKET: 0, JACKET: 0 },
    expectedVersion: 1,
  });
  await deny("centre manager sets the handover PIN", centreMgr, "PUT", `/v1/shelters/${shelter}/pin`, { pin: "1111" });

  // 6b. Resource scope: a manager is refused on a centre or shelter they don't manage.
  await deny(
    "centre manager records a donation at another centre",
    centreMgr,
    "POST",
    `/v1/centres/${centre2}/donations`,
    {
      intakeId: `e2e-x-${s.runId}`,
      item: "THERMAL_BLANKET",
      quantity: 1,
    },
  );
  await deny("shelter manager sets another shelter's PIN", shelterMgr, "PUT", `/v1/shelters/${shelter2}/pin`, {
    pin: "2468",
  });
  await deny("shelter manager edits another shelter's counts", shelterMgr, "PUT", `/v1/shelters/${shelter2}/counts`, {
    occupancy: 1,
    stock: { BLANKET: 0, JACKET: 0 },
    expectedVersion: 1,
  });

  // 6c. More resource scope, refused and allowed side by side.
  await deny("centre manager reads another centre's intake", centreMgr, "GET", `/v1/centres/${centre2}/intake`);
  await deny(
    "centre manager checks an intake batch at another centre",
    centreMgr,
    "POST",
    `/v1/centres/${centre2}/intake/e2e-none/process`,
    { accepted: 1, rejected: 0 },
  );
  await deny(
    "shelter manager decides another shelter's demand",
    shelterMgr,
    "POST",
    `/v1/shelters/${shelter2}/needs/2026-12-20/decision`,
    { item: "BLANKET", kind: "accept", expectedRevision: 1 },
  );
  await deny("shelter manager edits another shelter's profile", shelterMgr, "PUT", `/v1/shelters/${shelter2}/profile`, {
    capacity: 10,
    expectedVersion: 1,
  });
  const ownIntake = await call(centreMgr, "GET", `/v1/centres/${centre}/intake`);
  check("allowed: centre manager reads their own centre's intake", ownIntake.status === 200, ownIntake.status);
  const ownPin = await call(shelterMgr, "PUT", `/v1/shelters/${shelter}/pin`, { pin: "5791" });
  check("allowed: shelter manager sets their own shelter's PIN", ownPin.status === 200, ownPin);
  const ownList = await call(centreMgr, "GET", `/v1/reservations`);
  check(
    "allowed: centre manager lists reservations (scoped list, checked again after the claims)",
    ownList.status === 200,
    ownList.status,
  );
  // Admins aren't scoped: the same reads succeed for them.
  const adminIntake = await call(admin, "GET", `/v1/centres/${centre2}/intake`);
  check("allowed: an admin reads any centre's intake", adminIntake.status === 200, adminIntake.status);

  // 7. Donations and intake.
  const intakeId = `e2e-in-${s.runId}`;
  const d1 = await call(centreMgr, "POST", `/v1/centres/${centre}/donations`, {
    intakeId,
    item: "THERMAL_BLANKET",
    quantity: 20,
    donorRef: "e2e donor",
  });
  check("centre manager records a donation", d1.status === 201, d1);
  const d2 = await call(centreMgr, "POST", `/v1/centres/${centre}/donations`, {
    intakeId,
    item: "THERMAL_BLANKET",
    quantity: 20,
    donorRef: "e2e donor",
  });
  check("retrying the same donation is not counted twice", d2.status === 200 && d2.body.duplicate === true, d2);
  const intake = await call(centreMgr, "GET", `/v1/centres/${centre}/intake`);
  check(
    "the donation waits in intake",
    (intake.body.intake as { intakeId: string }[]).some((i) => i.intakeId === intakeId),
    intake.status,
  );
  check(
    "nothing is available before the intake check",
    (await stockOf(admin, centre, "THERMAL_BLANKET")).available === 0,
  );
  const p1 = await call(centreMgr, "POST", `/v1/centres/${centre}/intake/${intakeId}/process`, {
    accepted: 18,
    rejected: 2,
    reasons: ["e2e: torn"],
    size: "ADULT",
  });
  check("intake check accepts 18 and rejects 2", p1.status === 200, p1);
  const sized = (
    (await call(centreMgr, "GET", `/v1/centres/${centre}/intake`)).body.intake as {
      intakeId: string;
      garmentSize?: string;
    }[]
  ).find((i) => i.intakeId === intakeId);
  check(
    "intake stores the garment size (needs PR #24 deployed)",
    sized?.garmentSize === "ADULT",
    sized?.garmentSize ?? "not stored",
  );
  const p2 = await call(centreMgr, "POST", `/v1/centres/${centre}/intake/${intakeId}/process`, {
    accepted: 18,
    rejected: 2,
  });
  check("an intake batch can only be checked once", p2.status === 409, p2.status);
  const afterIntake = await stockOf(admin, centre, "THERMAL_BLANKET");
  check("18 blankets are available at the centre", afterIntake.available === 18, afterIntake);

  // 8. Shelter: PIN and counts with optimistic concurrency.
  const pin = String(100000 + Math.floor(Math.random() * 899999));
  check(
    "shelter manager sets the handover PIN",
    (await call(shelterMgr, "PUT", `/v1/shelters/${shelter}/pin`, { pin })).status === 200,
  );
  const shelters = (await call(shelterMgr, "GET", "/v1/shelters")).body.shelters as {
    shelterId: string;
    version: number;
  }[];
  const version = shelters.find((x) => x.shelterId === shelter)?.version ?? 0;
  const counts = await call(shelterMgr, "PUT", `/v1/shelters/${shelter}/counts`, {
    occupancy: 45,
    stock: { BLANKET: 2, JACKET: 1 },
    expectedVersion: version,
  });
  check("shelter manager updates tonight's counts", counts.status === 200, counts);
  const stale = await call(shelterMgr, "PUT", `/v1/shelters/${shelter}/counts`, {
    occupancy: 50,
    stock: { BLANKET: 2, JACKET: 1 },
    expectedVersion: version,
  });
  check("a stale count update is refused (409), not overwritten", stale.status === 409, stale.status);

  // 9. Reservations: claim, idempotent retry, oversell, and a real race.
  const claim = (token: string, requestId: string, quantity: number, vehicleId?: string) =>
    call(token, "POST", "/v1/reservations", {
      requestId,
      centreId: centre,
      item: "THERMAL_BLANKET",
      quantity,
      shelterId: shelter,
      ...(vehicleId ? { vehicleId } : {}),
    });
  const r1 = `e2e-r1-${s.runId}`;
  const cl = await claim(vol1, r1, 5, van);
  check("volunteer claims 5 blankets on the e2e van", cl.status === 201, cl);
  const cl2 = await claim(vol1, r1, 5, van);
  check(
    "retrying the same claim returns the same hold (no double hold)",
    cl2.status === 200 && cl2.body.duplicate === true,
    cl2,
  );
  const steal = await claim(vol2, r1, 5);
  check("another volunteer can't reuse someone's request id", steal.status === 409, steal);
  const over = await claim(vol2, `e2e-over-${s.runId}`, 50);
  check("claiming more than is available is refused", over.status === 409, over);
  const [a, b] = await Promise.all([claim(vol1, `e2e-race-a-${s.runId}`, 8), claim(vol2, `e2e-race-b-${s.runId}`, 8)]);
  const winners = [a, b].filter((x) => x.status === 201).length;
  check(
    "two simultaneous claims for 8 of the last 13: exactly one wins",
    winners === 1 && [a, b].some((x) => x.status === 409),
    [a.status, b.status],
  );
  const winner = a.status === 201 ? `e2e-race-a-${s.runId}` : `e2e-race-b-${s.runId}`;
  const winnerToken = a.status === 201 ? vol1 : vol2;
  const held = await stockOf(admin, centre, "THERMAL_BLANKET");
  check("stock after claims: 5 available, 13 held", held.available === 5 && held.held === 13, held);

  // 10. Pickup and delivery.
  await deny("a volunteer confirms someone else's pickup", vol2, "POST", `/v1/reservations/${r1}/collect`);
  check("volunteer confirms pickup", (await call(vol1, "POST", `/v1/reservations/${r1}/collect`)).status === 200);
  check(
    "a pickup can't be confirmed twice",
    (await call(vol1, "POST", `/v1/reservations/${r1}/collect`)).status === 409,
  );
  const wrong = await call(vol1, "POST", `/v1/reservations/${r1}/deliver`, {
    pin: pin === "123456" ? "654321" : "123456",
  });
  check("handover with the wrong PIN is refused", wrong.status === 403, wrong);
  check(
    "handover with the shelter's PIN completes the delivery",
    (await call(vol1, "POST", `/v1/reservations/${r1}/deliver`, { pin })).status === 200,
  );
  check(
    "a delivery can't be completed twice",
    (await call(vol1, "POST", `/v1/reservations/${r1}/deliver`, { pin })).status === 409,
  );
  const delivered = await stockOf(admin, centre, "THERMAL_BLANKET");
  check("5 blankets recorded as delivered", delivered.delivered === 5 && delivered.held === 8, delivered);

  // 11. Cancel returns stock.
  check(
    "the race winner cancels their hold",
    (await call(winnerToken, "POST", `/v1/reservations/${winner}/cancel`)).status === 200,
  );
  check(
    "a cancelled hold can't be cancelled again",
    (await call(winnerToken, "POST", `/v1/reservations/${winner}/cancel`)).status === 409,
  );
  const back = await stockOf(admin, centre, "THERMAL_BLANKET");
  check("cancelled stock is available again (13)", back.available === 13 && back.held === 0, back);

  // 11b. PIN lockout is per caller: 5 wrong PINs lock vol2 out, vol1 still delivers.
  const lockReq = `e2e-lock-${s.runId}`;
  check(
    "vol2 claims and collects 1 blanket",
    (await claim(vol2, lockReq, 1)).status === 201 &&
      (await call(vol2, "POST", `/v1/reservations/${lockReq}/collect`)).status === 200,
  );
  const wrongPin = pin === "111111" ? "222222" : "111111";
  const tries: number[] = [];
  for (let i = 0; i < 5; i++)
    tries.push((await call(vol2, "POST", `/v1/reservations/${lockReq}/deliver`, { pin: wrongPin })).status);
  check(
    "wrong PINs 1–4 are refused (403) and the 5th locks the caller out (429)",
    tries.slice(0, 4).every((x) => x === 403) && tries[4] === 429,
    tries,
  );
  const lockedRight = await call(vol2, "POST", `/v1/reservations/${lockReq}/deliver`, { pin });
  check("while locked out, even the right PIN is refused (429)", lockedRight.status === 429, lockedRight.status);
  const other = `e2e-other-${s.runId}`;
  const otherOk =
    (await claim(vol1, other, 1)).status === 201 &&
    (await call(vol1, "POST", `/v1/reservations/${other}/collect`)).status === 200 &&
    (await call(vol1, "POST", `/v1/reservations/${other}/deliver`, { pin })).status === 200;
  check("another volunteer is not locked out and delivers with the right PIN", otherOk);

  // 11c. Vans: out of service blocks claims on it; stale updates are refused.
  const vans = (await call(admin, "GET", "/v1/vehicles")).body.vehicles as { vehicleId: string; version: number }[];
  const vanVersion = vans.find((x) => x.vehicleId === van)?.version ?? -1;
  const out1 = await call(admin, "PATCH", `/v1/vehicles/${van}`, {
    status: "OUT_OF_SERVICE",
    expectedVersion: vanVersion,
  });
  check("admin takes the van out of service", out1.status === 200, out1);
  const staleVan = await call(admin, "PATCH", `/v1/vehicles/${van}`, {
    status: "AVAILABLE",
    expectedVersion: vanVersion,
  });
  check("a stale van update is refused (409)", staleVan.status === 409, staleVan.status);
  const onDeadVan = await claim(vol1, `e2e-deadvan-${s.runId}`, 1, van);
  check("a claim on an out-of-service van is refused (409)", onDeadVan.status === 409, onDeadVan.body);
  await deny("volunteer changes a van's status", vol1, "PATCH", `/v1/vehicles/${van}`, {
    status: "AVAILABLE",
    expectedVersion: vanVersion + 1,
  });
  const back1 = await call(admin, "PATCH", `/v1/vehicles/${van}`, {
    status: "AVAILABLE",
    expectedVersion: vanVersion + 1,
  });
  check("admin returns the van to service", back1.status === 200, back1);

  // 12. A hold left to expire (checked by `verify`).
  const exp = `e2e-expire-${s.runId}`;
  const beforeExpiry = await stockOf(admin, centre, "THERMAL_BLANKET");
  check("volunteer holds 2 blankets and walks away", (await claim(vol2, exp, 2)).status === 201);
  s.expiryHold = { requestId: exp, claimedAt: Date.now(), availableBefore: beforeExpiry.available - 2 };

  // 13. Scoped reads.
  const mine = await call(vol1, "GET", "/v1/reservations/mine");
  check("volunteer sees their own reservations", mine.status === 200, mine.status);
  const vols = await call(centreMgr, "GET", "/v1/volunteers");
  const volList = (vols.body.volunteers ?? []) as Record<string, unknown>[];
  check(
    "volunteer roster shows display names, never emails",
    vols.status === 200 && volList.length >= 2 && !JSON.stringify(volList).includes("@"),
    { status: vols.status, n: volList.length },
  );
  type Active = { requestId: string; centreId: string; shelterId: string; volunteerId: string; status: string };
  const active = async (token: string) => {
    const r = await call(token, "GET", "/v1/reservations");
    return { status: r.status, list: (r.body.reservations ?? []) as Active[], raw: JSON.stringify(r.body) };
  };
  const aCentre = await active(centreMgr);
  check("GET /v1/reservations is deployed (needs PR #24)", aCentre.status === 200, aCentre.status);
  if (aCentre.status === 200) {
    const aShelter = await active(shelterMgr);
    const aVol1 = await active(vol1);
    const aVol2 = await active(vol2);
    const aViewer = await active(viewer);
    check(
      "centre manager sees only their centre's active reservations",
      aCentre.list.length >= 2 && aCentre.list.every((r) => r.centreId === centre),
      aCentre.list.length,
    );
    check(
      "shelter manager sees only their shelter's active reservations",
      aShelter.list.length >= 2 && aShelter.list.every((r) => r.shelterId === shelter),
      aShelter.list.length,
    );
    check(
      "a volunteer sees only their own active reservations",
      aVol1.list.every((r) => r.volunteerId === people.vol1!.sub) &&
        aVol2.list.length === 2 &&
        aVol2.list.every((r) => r.volunteerId === people.vol2!.sub),
      [aVol1.list.length, aVol2.list.length],
    );
    check(
      "only HELD and COLLECTED reservations are listed",
      aViewer.list.every((r) => r.status === "HELD" || r.status === "COLLECTED"),
      aViewer.list.map((r) => r.status),
    );
    check(
      "the active list never contains an email address",
      ![aCentre, aShelter, aVol1, aViewer].some((x) => x.raw.includes("@")),
    );
  }
  const audit = await call(admin, "GET", "/v1/audit");
  const actions = new Set(((audit.body.events ?? []) as { action: string }[]).map((e) => e.action));
  check(
    "audit log records the workflow",
    ["reservation.reserved", "reservation.collected", "reservation.delivered", "donation.record"].every((x) =>
      actions.has(x),
    ),
    [...actions],
  );

  // 14. Session lifecycle: cookie, refresh, logout (a separate viewer session).
  const raw = await fetch(`${API}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN, "x-br-csrf": "1" },
    body: JSON.stringify({ email: people.viewer!.email, password: people.viewer!.password }),
  });
  const setCookie = raw.headers.getSetCookie().find((c) => c.startsWith("__Host-br_session=")) ?? "";
  check(
    "session cookie is __Host-, HttpOnly, Secure, SameSite=Strict, Path=/",
    ["HttpOnly", "Secure", "SameSite=Strict", "Path=/"].every((x) => setCookie.includes(x)),
    setCookie.replace(/=[^;]+/, "=<redacted>"),
  );
  check(
    "the session id never appears in the response body",
    !JSON.stringify(await raw.json()).includes(setCookie.split(";")[0]!.split("=")[1]!),
  );
  const cookie = setCookie.split(";")[0]!;
  const withCookie = (path: string) =>
    fetch(`${API}/auth/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN, "x-br-csrf": "1", cookie },
      body: "{}",
    });
  const refreshed = await withCookie("refresh");
  const sessionToken =
    refreshed.status === 200 ? ((await refreshed.json()) as { accessToken?: string }).accessToken : undefined;
  check("refresh with the session cookie issues a new access token", Boolean(sessionToken), refreshed.status);
  const vansWith = (token: string | undefined) =>
    fetch(`${API}/v1/vehicles`, { headers: { authorization: `Bearer ${token ?? ""}` } }).then((r) => r.status);
  check("the refreshed access token works on the data API", (await vansWith(sessionToken)) === 200);
  check(
    "refresh without the CSRF header is refused",
    (await fetch(`${API}/auth/refresh`, { method: "POST", headers: { origin: ORIGIN, cookie }, body: "{}" })).status ===
      403,
  );
  check("logout succeeds (204)", (await withCookie("logout")).status === 204);
  check("after logout, the same cookie can't refresh", (await withCookie("refresh")).status === 401);
  check(
    "after logout, that session's access token is refused by the data API (needs PR #24)",
    (await vansWith(sessionToken)) === 401,
  );

  // 15. Suspension.
  const susp = await call(admin, "PATCH", `/v1/users/${people.viewer!.sub}`, { status: "SUSPENDED" });
  check("admin suspends the viewer", susp.status === 200, susp);
  check(
    "suspension reports the viewer's Cognito sessions ended (needs PR #24)",
    (susp.body as { sessionsEnded?: boolean } | undefined)?.sessionsEnded === true,
    susp.body,
  );
  const suspLogin = await auth("login", { email: people.viewer!.email, password: people.viewer!.password });
  check("a suspended account can't sign in", suspLogin.status === 403 && !suspLogin.body.accessToken, suspLogin.body);
  const suspData = await call(viewer, "GET", "/v1/shelters");
  check("a suspended account's existing token is refused by the data API", suspData.status === 403, suspData.status);

  const react = await call(admin, "PATCH", `/v1/users/${people.viewer!.sub}`, { status: "ACTIVE" });
  check("admin reactivates the viewer", react.status === 200, react);
  const reLogin = await auth("login", { email: people.viewer!.email, password: people.viewer!.password });
  check("a reactivated account can sign in again", reLogin.body.kind === "signed-in", reLogin.status);

  // 16. Live events arrived for what changed, and carry no personal data.
  await new Promise((r) => setTimeout(r, 5_000));
  check("AppSync Events delivered change events during the run", rt.events.length > 0, [...new Set(rt.events)]);
  const kinds = new Set(rt.events);
  check(
    "live events covered inventory, reservations, shelters and vans",
    ["inventory.updated", "reservation.updated", "shelter.updated", "vehicle.updated"].every((k) => kinds.has(k)),
    [...kinds],
  );
  const leaked = rt.raw.filter(
    (e) =>
      e.includes("@") ||
      Object.values(people).some((p) => (p.sub && e.includes(p.sub)) || e.includes(p.email)) ||
      /e2e (Admin|Volunteer|Centre Manager|Shelter Manager|Viewer)/.test(e),
  );
  check("live events carry no emails, names or user ids", leaked.length === 0, leaked.slice(0, 2));
  rt.close();

  // 17. Reconciliation straight from DynamoDB: every accepted blanket is accounted for.
  const item = (
    await doc.send(
      new GetCommand({
        TableName: TABLE,
        ConsistentRead: true,
        Key: { pk: `CENTRE#${centre}`, sk: "ITEM#THERMAL_BLANKET" },
      }),
    )
  ).Item as { available: number; held: number; collected: number; delivered: number } | undefined;
  const moves = await doc.send(
    new QueryCommand({
      TableName: TABLE,
      ConsistentRead: true,
      KeyConditionExpression: "pk = :p AND begins_with(sk, :m)",
      ExpressionAttributeValues: { ":p": `CENTRE#${centre}`, ":m": "MOVE#" },
    }),
  );
  const accepted = ((moves.Items ?? []) as { kind?: string; quantity?: number }[])
    .filter((m) => m.kind === "INTAKE_ACCEPTED")
    .reduce((n, m) => n + (m.quantity ?? 0), 0);
  const total = item ? item.available + item.held + item.collected + item.delivered : -1;
  check(
    "DynamoDB: available + held + collected + delivered = blankets accepted at intake (18)",
    accepted === 18 && total === 18,
    { item, accepted },
  );
  check(
    "DynamoDB: delivered 6 (5 + 1), collected 1 (the locked-out run), held 2 (the expiry hold)",
    item?.delivered === 6 && item.collected === 1 && item.held === 2,
    item,
  );

  s.checks = checks;
  save(s);
}

/* ------------------------------------------------------------------ later */

async function later() {
  const s = load();
  const admin = await signIn(s.people.admin!);
  save(s);
  const { centre, shelter } = s.ids;
  if (s.expiryHold) {
    const waited = (Date.now() - s.expiryHold.claimedAt) / 60_000;
    if (waited < 16) {
      out(`Only ${waited.toFixed(1)} minutes since the hold; run again after 16.`);
    } else {
      const stock = await stockOf(admin, centre, "THERMAL_BLANKET");
      check(
        "an abandoned hold expires and its stock comes back",
        stock.available === s.expiryHold.availableBefore + 2 && stock.held === 0,
        stock,
      );
      const vol2 = await signIn(s.people.vol2!);
      const r = await call(vol2, "POST", `/v1/reservations/${s.expiryHold.requestId}/collect`);
      check("an expired hold can't be collected", r.status === 409, r.status);
    }
  }
  const list = (await call(admin, "GET", "/v1/shelters")).body.shelters as {
    shelterId: string;
    forecast?: { periodKey?: string } | null;
  }[];
  const sh = list.find((x) => x.shelterId === shelter);
  const period = sh?.forecast?.periodKey;
  check("the hourly cold-wave run produced a forecast for the e2e shelter", Boolean(period), sh?.forecast ?? null);
  if (period) {
    const need = await call(admin, "GET", `/v1/shelters/${shelter}/needs/${period}`);
    check("a demand suggestion exists for tonight", need.status === 200, need);
    const shelterMgr = await signIn(s.people.shelter!);
    const n = need.body.need as { revision?: number } | undefined;
    if (n?.revision !== undefined) {
      const dec = await call(shelterMgr, "POST", `/v1/shelters/${shelter}/needs/${period}/decision`, {
        item: "BLANKET",
        kind: "accept",
        expectedRevision: n.revision,
      });
      check("shelter manager accepts tonight's blanket suggestion", dec.status === 200, dec);
      const stale = await call(shelterMgr, "POST", `/v1/shelters/${shelter}/needs/${period}/decision`, {
        item: "JACKET",
        kind: "accept",
        expectedRevision: n.revision,
      });
      check("a decision on a stale revision is refused", stale.status === 409, stale.status);
    }
  }
  s.checks = [...(s.checks ?? []), ...checks];
  save(s);
}

/* ---------------------------------------------------------------- cleanup */

type Key = { pk: string; sk: string };
interface CleanupPlan {
  at: number;
  users: { email: string; username: string; sub: string }[];
  keys: (Key & { why: string })[];
  auditKept: Key[];
  sharedKept: Key[];
}

/** Why a record counts as e2e, or null. Only e2e ids and the e2e users' subs/plus-addresses qualify. */
function e2eMarker(item: Record<string, unknown>, subs: string[]): string | null {
  const key = `${String(item.pk)} ${String(item.sk)}`;
  if (key.includes("e2e-")) return "key names an e2e- id";
  const sub = subs.find((x) => key.includes(x));
  if (sub) return `key names e2e user ${sub}`;
  const body = JSON.stringify(item);
  if (body.includes("+e2e-")) return "record holds an e2e plus-address";
  const owner = subs.find((x) => body.includes(x));
  if (owner) return `record belongs to e2e user ${owner}`;
  if (body.includes("e2e-")) return "record names an e2e- id";
  return null;
}

/**
 * Read-only. Lists, and saves to the state file, the exact Cognito users and
 * record keys cleanup may delete. Never in the plan: the audit log, job run
 * records and locks, and cached forecasts (keyed by coordinates, shared).
 */
async function cleanupPlan() {
  const s = load();
  const people = Object.entries(s.people);
  const subs = people.map(([, p]) => p.sub).filter((x): x is string => Boolean(x));
  const users: CleanupPlan["users"] = [];
  for (const [tag, p] of people) {
    if (!p.email.includes("+e2e-")) throw new Error(`STOP: ${tag} is not an e2e plus-address`);
    const u = await idp.send(new AdminGetUserCommand({ UserPoolId: POOL, Username: p.email }));
    const sub = u.UserAttributes?.find((a) => a.Name === "sub")?.Value ?? "";
    if (sub !== p.sub) throw new Error(`STOP: ${p.email} has sub ${sub}, the run recorded ${String(p.sub)}`);
    users.push({ email: p.email, username: u.Username ?? "", sub });
    out(`user  ${tag.padEnd(7)} ${p.email}  sub ${sub}  username ${u.Username ?? "?"}  ${u.UserStatus ?? "?"}`);
  }
  // Accounts made during manual or browser testing of this run (for example
  // an invitation sent from the admin screen) carry the run's plus-tag too.
  const known = new Set(users.map((u) => u.sub));
  const locals = [...new Set(people.map(([, p]) => p.email.split("+")[0]!))];
  for (const local of locals) {
    const prefix = `${local}+e2e-${s.runId}-`;
    let token: string | undefined;
    do {
      const page = await idp.send(
        new ListUsersCommand({ UserPoolId: POOL, Filter: `email ^= "${prefix}"`, PaginationToken: token }),
      );
      for (const u of page.Users ?? []) {
        const email = u.Attributes?.find((x) => x.Name === "email")?.Value ?? "";
        const sub = u.Attributes?.find((x) => x.Name === "sub")?.Value ?? "";
        if (!email.startsWith(prefix) || !sub || known.has(sub)) continue;
        known.add(sub);
        subs.push(sub);
        users.push({ email, username: u.Username ?? "", sub });
        out(
          `user  extra   ${email}  sub ${sub}  username ${u.Username ?? "?"}  ${u.UserStatus ?? "?"}  (made during testing)`,
        );
      }
      token = page.PaginationToken;
    } while (token);
  }
  const plan: CleanupPlan = { at: Date.now(), users, keys: [], auditKept: [], sharedKept: [] };
  let start: Record<string, unknown> | undefined;
  do {
    const page = await doc.send(new ScanCommand({ TableName: TABLE, ConsistentRead: true, ExclusiveStartKey: start }));
    for (const item of page.Items ?? []) {
      const why = e2eMarker(item, subs);
      if (!why) continue;
      const key = { pk: String(item.pk), sk: String(item.sk) };
      if (key.pk.startsWith("AUDIT#")) plan.auditKept.push(key);
      else if (/^(RUN|LOCK|FORECAST)#/.test(key.pk)) plan.sharedKept.push(key);
      else plan.keys.push({ ...key, why });
    }
    start = page.LastEvaluatedKey;
  } while (start);
  plan.keys.sort((a, b) => `${a.pk}|${a.sk}`.localeCompare(`${b.pk}|${b.sk}`));
  for (const k of plan.keys) out(`record ${k.pk} | ${k.sk}   (${k.why})`);
  out(`\n${users.length} Cognito users and ${plan.keys.length} records planned for deletion.`);
  out(
    `Kept: ${plan.auditKept.length} audit entries; ${plan.sharedKept.length} job/lock/forecast records mention e2e ids.`,
  );
  for (const k of plan.sharedKept) out(`  kept ${k.pk} | ${k.sk}`);
  s.plan = plan;
  save(s);
}

/** Writes. Deletes exactly the saved plan, re-checking each item is still e2e just before deleting it. */
async function cleanupApply() {
  const s = load();
  const plan = s.plan;
  if (!plan) throw new Error("Run cleanup-plan first.");
  if (Date.now() - plan.at > 15 * 60_000) throw new Error("The plan is over 15 minutes old: run cleanup-plan again.");
  const subs = plan.users.map((u) => u.sub);
  const failures: string[] = [];
  for (const u of plan.users) {
    try {
      const now = await idp.send(new AdminGetUserCommand({ UserPoolId: POOL, Username: u.email }));
      const sub = now.UserAttributes?.find((a) => a.Name === "sub")?.Value;
      if (sub !== u.sub) {
        failures.push(`user ${u.email}: sub changed, not deleted`);
        continue;
      }
      await idp.send(new AdminDeleteUserCommand({ UserPoolId: POOL, Username: u.email }));
      out(`deleted Cognito user ${u.email} (${u.sub})`);
    } catch (err) {
      failures.push(`user ${u.email}: ${(err as Error).name}`);
    }
  }
  let deleted = 0;
  for (const k of plan.keys) {
    const got = await doc.send(new GetCommand({ TableName: TABLE, ConsistentRead: true, Key: { pk: k.pk, sk: k.sk } }));
    if (!got.Item) {
      out(`already gone ${k.pk} | ${k.sk}`);
      continue;
    }
    if (!e2eMarker(got.Item, subs)) {
      failures.push(`${k.pk} | ${k.sk}: no longer an e2e record, not deleted`);
      continue;
    }
    await doc.send(new DeleteCommand({ TableName: TABLE, Key: { pk: k.pk, sk: k.sk } }));
    deleted++;
  }
  out(`deleted ${deleted} of ${plan.keys.length} planned records.`);
  for (const f of failures) out(`FAILURE ${f}`);

  // Read back.
  for (const u of plan.users) {
    const gone = await idp
      .send(new AdminGetUserCommand({ UserPoolId: POOL, Username: u.email }))
      .then(() => false)
      .catch((err: Error) => err.name === "UserNotFoundException");
    check(`Cognito user gone: ${u.email}`, gone);
  }
  let left = 0;
  for (const k of plan.keys) {
    const got = await doc.send(new GetCommand({ TableName: TABLE, ConsistentRead: true, Key: { pk: k.pk, sk: k.sk } }));
    if (got.Item) left++;
  }
  check("every planned record is gone", left === 0, left);
  let audit = 0;
  for (const k of plan.auditKept) {
    const got = await doc.send(new GetCommand({ TableName: TABLE, ConsistentRead: true, Key: k }));
    if (got.Item) audit++;
  }
  check(`all ${plan.auditKept.length} audit entries preserved`, audit === plan.auditKept.length, audit);
  check("no failures", failures.length === 0, failures);
}

/** The stored need record for a shelter and night, read straight from DynamoDB. */
/**
 * Writes only sign-ins (sessions and audit entries), approved separately.
 * Walks every paged list against the deployed API with small pages: each item
 * once, no page over the limit, no email in any cursor, and cursors that
 * can't leave the caller's scope. Its sessions stay until cleanup removes them.
 */
async function pages() {
  const s = load();
  const { centre, shelter2 } = s.ids;
  const tokens: Record<string, string> = {};
  for (const tag of ["admin", "centre", "shelter", "vol1"]) {
    const p = s.people[tag];
    if (!p?.sub) throw new Error(`No e2e ${tag} in the state file.`);
    tokens[tag] = await signIn(p);
    check(`${tag} signs in${tag === "admin" ? " with TOTP" : ""}`, Boolean(tokens[tag]));
  }
  save(s);
  const walk = async (who: string, path: string, key: string, limit: number) => {
    const seen: unknown[] = [];
    let cursor: string | null = null;
    let pagesRead = 0;
    let overLimit = false;
    let emailInCursor = false;
    do {
      const sep = path.includes("?") ? "&" : "?";
      const r = await call(
        tokens[who]!,
        "GET",
        `${path}${sep}limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
      );
      if (r.status !== 200) {
        check(`${who} pages ${path}`, false, r.status);
        return [];
      }
      const items = (r.body[key] as unknown[] | undefined) ?? [];
      if (items.length > limit) overLimit = true;
      seen.push(...items);
      cursor = typeof r.body.nextCursor === "string" ? r.body.nextCursor : null;
      if (cursor && Buffer.from(cursor, "base64url").toString("utf8").includes("@")) emailInCursor = true;
      pagesRead += 1;
    } while (cursor && pagesRead < 60);
    check(
      `${who} pages ${path} (limit ${limit}): ${seen.length} items over ${pagesRead} pages, none over the limit, no email in any cursor`,
      !overLimit && !emailInCursor && !cursor,
      { overLimit, emailInCursor, unfinished: Boolean(cursor) },
    );
    return seen as Record<string, unknown>[];
  };
  const uniq = (xs: unknown[]) => new Set(xs.map((x) => JSON.stringify(x))).size === xs.length;

  const users = await walk("admin", "/v1/users", "users", 2);
  const subs = users.map((u) => u.sub);
  check(
    "users: every e2e person appears exactly once",
    uniq(subs) &&
      ["admin", "centre", "shelter", "viewer", "vol1", "vol2"].every((t) => subs.includes(s.people[t]?.sub)),
  );
  const vols = await walk("admin", "/v1/volunteers", "volunteers", 1);
  const volIds = vols.map((v) => v.volunteerId);
  check(
    "volunteers: both e2e volunteers appear exactly once, without emails",
    uniq(volIds) &&
      [s.people.vol1?.sub, s.people.vol2?.sub].every((x) => volIds.includes(x)) &&
      !JSON.stringify(vols).includes("@"),
  );
  const all = await walk("admin", "/v1/reservations", "reservations", 1);
  const one = await call(tokens.admin!, "GET", "/v1/reservations?limit=100");
  check(
    "reservations: paging one at a time returns the same set as one big page",
    uniq(all.map((r) => r.requestId)) &&
      all.length === ((one.body.reservations as unknown[] | undefined)?.length ?? -1) &&
      !one.body.nextCursor,
    { paged: all.length, single: (one.body.reservations as unknown[] | undefined)?.length },
  );
  const day = new Date().toISOString().slice(0, 10);
  const audit = await walk("admin", `/v1/audit/${day}`, "events", 5);
  check(
    "audit: today's entries page without repeats",
    audit.length > 0 && uniq(audit.map((e) => `${String(e.pk)} ${String(e.sk)}`)),
  );
  const intake = await walk("centre", `/v1/centres/${centre}/intake`, "intake", 1);
  check("intake: the centre manager pages their own intake", intake.length >= 1 && uniq(intake.map((i) => i.intakeId)));
  await walk("centre", `/v1/centres/${centre}/movements`, "movements", 3);
  const mine = await walk("vol1", "/v1/reservations/mine", "reservations", 1);
  const heldAt = mine.map((r) => Number(r.heldAt));
  check(
    "a volunteer's own list pages newest first",
    mine.length >= 1 && heldAt.every((t, i) => i === 0 || t <= heldAt[i - 1]!),
    heldAt,
  );
  const forged = Buffer.from(JSON.stringify({ s: shelter2 })).toString("base64url");
  const scoped = await call(tokens.shelter!, "GET", `/v1/reservations?cursor=${forged}`);
  check("a shelter manager's cursor can't name another shelter (400)", scoped.status === 400, scoped.status);
  const otherDay = Buffer.from(JSON.stringify({ pk: "AUDIT#2000-01-01", sk: "x" })).toString("base64url");
  const crossAudit = await call(tokens.admin!, "GET", `/v1/audit/${day}?cursor=${otherDay}`);
  check("an audit cursor can't jump to another day (400)", crossAudit.status === 400, crossAudit.status);
  const tooBig = await call(tokens.admin!, "GET", "/v1/users?limit=1000");
  check("a page size over 100 is refused (400)", tooBig.status === 400, tooBig.status);
}

async function readNeed(shelterId: string, periodKey: string) {
  const res = await doc.send(
    new GetCommand({
      TableName: TABLE,
      ConsistentRead: true,
      Key: { pk: `SHELTER#${shelterId}`, sk: `NEED#${periodKey}` },
    }),
  );
  return (res.Item as { revision?: number; record?: NeedView } | undefined) ?? null;
}
type NeedView = {
  revision: number;
  items: Record<
    string,
    {
      required: number;
      existing: number;
      suggested: number;
      approved: number | null;
      status: string;
      suggestedAtDecision: number | null;
    }
  >;
  history: { action: string; actor: string; at: string; item?: string }[];
};

/**
 * Writes (approved separately): signs in as the e2e shelter manager only,
 * accepts tonight's blanket suggestion on the current revision, then sends a
 * jacket decision on the now-stale revision, which must get a 409. Every
 * result is checked against DynamoDB and the audit log.
 */
async function decide() {
  const s = load();
  const { shelter } = s.ids;
  const manager = s.people.shelter;
  if (!manager?.sub) throw new Error("No e2e shelter manager in the state file.");
  const profile = await doc.send(
    new GetCommand({ TableName: TABLE, ConsistentRead: true, Key: { pk: `SHELTER#${shelter}`, sk: "PROFILE" } }),
  );
  const period = (profile.Item as { forecast?: { periodKey?: string } } | undefined)?.forecast?.periodKey ?? "";
  const before = await readNeed(shelter, period);
  // Tonight's forecast decides the number; the arithmetic must hold whatever it is.
  const blanket = before?.record?.items.BLANKET;
  const expected = blanket ? Math.max(0, blanket.required - blanket.existing) : -1;
  check(
    // The hourly job may already have revised it as stock arrived; any revision
    // works, as long as only the system has touched it and it awaits review.
    "current suggestion awaits review (system revisions only), suggested = required - on hand",
    (before?.record?.revision ?? 0) >= 1 &&
      before?.record?.history.every((h) => h.actor === "system") === true &&
      blanket?.status === "PENDING_REVIEW" &&
      blanket.suggested === expected &&
      blanket.suggested > 0,
    blanket,
  );
  if (!before?.record || !blanket) return;
  const suggested = blanket.suggested;
  out(`  tonight: required ${blanket.required}, on hand ${blanket.existing}, suggested ${suggested}`);
  const startedAt = new Date().toISOString();

  const token = await signIn(manager);
  check("e2e shelter manager signs in", Boolean(token));
  const forecast = await call(token, "GET", `/v1/shelters/${shelter}/forecast`);
  check(
    "GET /v1/shelters/{id}/forecast serves the stored forecast (needs PR #24 deployed)",
    forecast.status === 200 && Boolean(forecast.body.forecast),
    forecast.status,
  );
  const viaApi = await call(token, "GET", `/v1/shelters/${shelter}/needs/${period}`);
  check(
    "API serves the same revision to the manager",
    viaApi.status === 200 && (viaApi.body.need as { revision?: number }).revision === before.record.revision,
    viaApi.status,
  );

  const accept = await call(token, "POST", `/v1/shelters/${shelter}/needs/${period}/decision`, {
    item: "BLANKET",
    kind: "accept",
    expectedRevision: before.record.revision,
  });
  check(
    `accepting ${suggested} blankets on revision ${before.record.revision} succeeds`,
    accept.status === 200,
    accept.status === 200 ? undefined : accept,
  );

  const afterAccept = await readNeed(shelter, period);
  const b = afterAccept?.record?.items.BLANKET;
  check(
    `DynamoDB: revision is now ${before.record.revision + 1}`,
    afterAccept?.record?.revision === before.record.revision + 1 && afterAccept.revision === before.record.revision + 1,
    afterAccept?.revision,
  );
  check(
    `DynamoDB: blankets ACCEPTED, approved ${suggested}, suggested-at-decision ${suggested}`,
    b?.status === "ACCEPTED" && b.approved === suggested && b.suggestedAtDecision === suggested,
    b,
  );
  check(
    "DynamoDB: jackets untouched (PENDING_REVIEW, nothing approved)",
    afterAccept?.record?.items.JACKET?.status === "PENDING_REVIEW" && afterAccept.record.items.JACKET.approved === null,
    afterAccept?.record?.items.JACKET,
  );
  // History is stored newest first.
  const last = afterAccept?.record?.history[0];
  check(
    "DynamoDB: history records the manager's decision",
    last?.actor === manager.sub && last.action === "ACCEPTED" && last.item === "BLANKET",
    last,
  );

  const stale = await call(token, "POST", `/v1/shelters/${shelter}/needs/${period}/decision`, {
    item: "JACKET",
    kind: "accept",
    expectedRevision: before.record.revision,
  });
  check(`a decision on stale revision ${before.record.revision} is refused with HTTP 409`, stale.status === 409, stale);
  const afterStale = await readNeed(shelter, period);
  check(
    "DynamoDB: the stale decision changed nothing",
    JSON.stringify(afterStale) === JSON.stringify(afterAccept),
    afterStale?.revision,
  );

  const day = startedAt.slice(0, 10);
  const audit = await doc.send(
    new QueryCommand({
      TableName: TABLE,
      ConsistentRead: true,
      KeyConditionExpression: "pk = :p AND sk >= :s",
      ExpressionAttributeValues: { ":p": `AUDIT#${day}`, ":s": startedAt },
    }),
  );
  const entries = (audit.Items ?? []) as {
    action: string;
    actor: string;
    target: string;
    detail?: Record<string, unknown>;
    sk: string;
  }[];
  const needs = entries.filter((e) => e.action.startsWith("need."));
  check(
    "audit: exactly one need.accept for the e2e shelter's blankets, by the manager",
    needs.length === 1 &&
      needs[0]?.action === "need.accept" &&
      needs[0].actor === manager.sub &&
      needs[0].target === `SHELTER#${shelter}` &&
      needs[0].detail?.item === "BLANKET",
    needs,
  );
  check(
    "audit: the accept records the quantity approved (needs PR #24)",
    typeof needs[0]?.detail?.approved === "number" && needs[0].detail.approved === needs[0].detail.suggested,
    needs[0]?.detail,
  );
  check(
    "audit: the manager's sign-in is recorded",
    entries.some((e) => e.action === "auth.sign_in" && e.actor === manager.sub),
    entries.map((e) => e.action),
  );
  out(`  audit entries written during this step: ${entries.map((e) => e.sk).join(", ")}`);
  save(s);
}

/** Read-only: hold expiry and the hourly demand result, straight from DynamoDB. No sign-in. */
async function verify() {
  const s = load();
  if (s.expiryHold) {
    const res = await doc.send(
      new GetCommand({
        TableName: TABLE,
        ConsistentRead: true,
        Key: { pk: `RES#${s.expiryHold.requestId}`, sk: "RES" },
      }),
    );
    const r = res.Item as { status?: string; expiresAt?: number; releasedAt?: number } | undefined;
    const due = s.expiryHold.claimedAt + 15 * 60_000;
    if (Date.now() < due + 120_000) out(`Hold not due for release until ${new Date(due + 120_000).toISOString()}.`);
    else {
      check("abandoned hold was released by the sweeper", r?.status === "RELEASED", r);
      check(
        "released within 2 minutes of expiry",
        typeof r?.releasedAt === "number" && typeof r.expiresAt === "number" && r.releasedAt - r.expiresAt < 120_000,
        r,
      );
      const stock = await doc.send(
        new GetCommand({
          TableName: TABLE,
          ConsistentRead: true,
          Key: { pk: `CENTRE#${s.ids.centre}`, sk: "ITEM#THERMAL_BLANKET" },
        }),
      );
      const st = stock.Item as { available?: number; held?: number } | undefined;
      check("its stock is available again", st?.available === s.expiryHold.availableBefore + 2 && st?.held === 0, st);
    }
  }
  const items = await doc.send(
    new QueryCommand({
      TableName: TABLE,
      ConsistentRead: true,
      KeyConditionExpression: "pk = :p",
      ExpressionAttributeValues: { ":p": `SHELTER#${s.ids.shelter}` },
    }),
  );
  const profile = (items.Items ?? []).find((i) => i.sk === "PROFILE") as
    | { forecast?: Record<string, unknown> }
    | undefined;
  const fc = profile?.forecast;
  if (!fc) {
    out("No cold-wave run has included the e2e shelter yet (it runs at :05 past each hour, IST).");
  } else {
    check("cold-wave run stored a forecast summary for the e2e shelter", fc.status === "OK", fc);
    const age = Date.now() - Date.parse(String(fc.retrievedAt));
    check("forecast is fresh (retrieved within the last 2 hours)", age >= 0 && age < 2 * 3600_000, fc.retrievedAt);
    const needs = (items.Items ?? []).filter((i) => String(i.sk).startsWith("NEED#"));
    const tonight = needs.find((n) => String(n.sk).includes(String(fc.periodKey)));
    check(
      "a demand suggestion exists for tonight",
      Boolean(tonight),
      needs.map((n) => n.sk),
    );
    if (tonight) {
      // The need item stores the domain record under `record`.
      const t = (tonight as { record?: Record<string, unknown> }).record as
        | {
            revision?: number;
            urgency?: string;
            items?: Record<string, { required: number; suggested: number; status: string }>;
          }
        | undefined;
      check(
        "tonight's suggestion is complete (both items, a revision)",
        Boolean(t?.items?.BLANKET && t?.items?.JACKET && t?.revision),
        t?.revision,
      );
      out(
        `  night ${String(fc.periodKey)}: min ${String(fc.minTemperatureC)}°C, urgency ${String(t?.urgency)}, revision ${String(t?.revision)}`,
      );
      for (const [item, v] of Object.entries(t?.items ?? {})) {
        out(
          `  ${item}: required ${v.required}, suggested ${v.suggested}${v.suggested === 0 ? " (zero demand)" : ""}, ${v.status}`,
        );
      }
    }
  }
}

/**
 * Read-only: HTTPS, routing, the JWT authorizer, CORS and the auth origin
 * guard. No sign-in, no records, safe to run at any time.
 */
async function preflight() {
  const url = new URL(API);
  check("API base is HTTPS", url.protocol === "https:", url.protocol);
  const me = await fetch(`${API}/v1/me`);
  check(
    "TLS handshake succeeds and /v1/* reaches the JWT authorizer (401 without a token)",
    me.status === 401,
    me.status,
  );
  const route = await fetch(`${API}/v1/reservations`);
  check(
    "an unknown-to-the-caller route is still behind the authorizer (401, not 404)",
    route.status === 401,
    route.status,
  );
  const pre = await fetch(`${API}/v1/me`, {
    method: "OPTIONS",
    headers: {
      origin: ORIGIN,
      "access-control-request-method": "GET",
      "access-control-request-headers": "authorization",
    },
  });
  check(
    "CORS preflight allows the app origin with credentials",
    pre.headers.get("access-control-allow-origin") === ORIGIN &&
      pre.headers.get("access-control-allow-credentials") === "true",
    {
      status: pre.status,
      origin: pre.headers.get("access-control-allow-origin"),
      credentials: pre.headers.get("access-control-allow-credentials"),
    },
  );
  const authPre = await fetch(`${API}/auth/login`, {
    method: "OPTIONS",
    headers: {
      origin: ORIGIN,
      "access-control-request-method": "POST",
      "access-control-request-headers": "content-type,x-br-csrf",
    },
  });
  check(
    "CORS preflight allows the CSRF header on /auth",
    (authPre.headers.get("access-control-allow-headers") ?? "").toLowerCase().includes("x-br-csrf"),
    authPre.headers.get("access-control-allow-headers"),
  );
  const evil = await fetch(`${API}/v1/me`, {
    method: "OPTIONS",
    headers: { origin: "https://evil.example", "access-control-request-method": "GET" },
  });
  check(
    "CORS does not allow other origins",
    evil.headers.get("access-control-allow-origin") !== "https://evil.example",
    evil.headers.get("access-control-allow-origin"),
  );
  const guard = await fetch(`${API}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://evil.example", "x-br-csrf": "1" },
    body: "{}",
  });
  check("auth API refuses other origins before doing anything (403)", guard.status === 403, guard.status);
  const csrf = await fetch(`${API}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN },
    body: "{}",
  });
  check("auth API refuses a request without the CSRF header (403)", csrf.status === 403, csrf.status);
}

/* -------------------------------------------------------------------- main */

const mode = process.argv[2];
await accountOk();
try {
  if (mode === "preflight") await preflight();
  else if (mode === "run") await run();
  else if (mode === "later") await later();
  else if (mode === "verify") await verify();
  else if (mode === "decide") await decide();
  else if (mode === "pages") await pages();
  else if (mode === "cleanup-plan") await cleanupPlan();
  else if (mode === "cleanup") await cleanupApply();
  else throw new Error("mode: preflight | run | verify | decide | pages | later | cleanup-plan | cleanup");
} finally {
  const failed = checks.filter((c) => !c.ok).length;
  if (checks.length) out(`\n${checks.length - failed} passed, ${failed} failed`);
  if (failed) process.exitCode = 1;
}
