# 6. Security and operations

[Docs index](README.md) · Previous: [Impact and outcomes](05-impact-and-outcomes.md) ·
Next: [Deployment and cost](07-deployment-and-cost.md)

## Authentication

- Cognito is the only user directory. Self-registration is off: accounts
  come from an admin invitation or an approved access request.
- The sign-in screens are the app's own, backed by `auth-api`, a
  backend-for-frontend on the API's domain.
- **Sessions are server-side.** The browser holds an opaque session id in an
  httpOnly, secure cookie. The Cognito refresh token stays in DynamoDB. The
  access token (15 minutes) lives in memory only, never in localStorage or
  sessionStorage.
- Admins must use TOTP.
- Sign-out revokes the session on the server.

Design record: [security/auth-design.md](security/auth-design.md).

## Authorization

- API Gateway's JWT authorizer guards every `/v1` route.
- `http-api` reads the caller's role, status and assigned places from
  DynamoDB on every request, never from the token, and checks each action
  against them. A suspended account loses access on its next request.
- The web app hides what a role can't do, but hiding is never the guard.

| Role | Can change |
|---|---|
| Platform admin | Everything: accounts, places, vans, policy; reads the audit log |
| Collection centre manager | Donations, intake and vans at their own centres |
| Shelter manager | Occupancy, stock, PIN and tonight's need at their own shelters |
| Volunteer | Their own claims, collections and deliveries |
| Operations viewer | Nothing (read-only) |

## Browser and abuse protections

- `/auth` routes require a CSRF header and an allowed `Origin`. CORS allows
  only the site.
- API throttling: 25 requests a second (burst 50); `/auth` 5 a second.
- Per-network limits: 90 sign-in attempts per 15 minutes; 10 password resets
  an hour; access requests limited too.
- Handover PINs are stored as scrypt hashes, and repeated wrong PINs lock out
  the caller, then the shelter, for 15 minutes.

## Privacy

- Logs and audit entries carry ids and counts, never emails, PINs or tokens.
  The API access log stores no IP addresses.
- Push events carry only ids, counts and statuses.
- The audit view in the app drops anything that looks like an email, hash or
  secret before display.

## The public demonstration

- It runs only in the browser, with an illustrative dataset bundled in the
  app (`apps/web/src/data/initial-village.ts`). It makes no API calls, so it
  can't read or change live data.
- It appears only after the session check confirms the visitor is signed
  out. If the auth service can't be reached, the page shows a connection
  error; it never swaps live data for illustrative data.
- Signing in clears it before any live data loads.
- Authentication rules are unchanged: anonymous visitors still can't call any
  `/v1` route, and the admin page is never offered to them.

## Demonstration accounts in production (`demo-seed`)

Separately from the browser demonstration, production holds a seeded
demonstration dataset, created on 2026-12-20 and marked `invitedBy:
"demo-seed"` on its first account. A read-only inventory on 2026-12-20:

| Kind | Count | Notes |
|---|---|---|
| Cognito users `demo-*` | 10 | All confirmed and enabled: 1 admin, 2 centre managers, 2 shelter managers, 4 volunteers, 1 operations viewer |
| User profiles | 10 | The admin is marked `demo-seed`; the other 9 were invited by that admin |
| Place assignments | 8 | Managers' centres and shelters |
| Centres | 3 | With 7 stock items, 7 donation batches and 22 movements |
| Shelters | 5 | With 5 need records |
| Vans | 3 | |
| Reservations | 5 | All delivered, with their volunteer and van records |
| PIN guards | 10 | Lockout counters from the seeded handovers |
| Audit entries | 29 | Kept: the audit log is append-only |

Every centre, shelter and van in production today belongs to this dataset,
so signed-in dashboards currently show it as live data. No real operational
records exist yet, apart from the real administrator's account.

**Open decision.** The demo admin account holds the full platform-admin
role (Cognito `admin` group, TOTP enrolled). Anyone with its credentials can
change any record and suspend other accounts, including the real admin.
Before real use, the owner should disable or downgrade it, and either
remove the seeded places or keep them clearly separate from real ones. Those
are data changes, so they need approval and haven't been made.

## Monitoring and incident response

10 CloudWatch alarms (function errors, API 5xx, schedules not running,
publisher lag, dead-letter queue) send email through SNS. Each alarm, its
meaning and first step are listed in [launch.md, section 8](launch.md#8-monitoring-and-alerts).

## Backup and recovery

Point-in-time recovery keeps 35 days of history, and the table and user pool
both have deletion protection. A restore creates a new table. The restore
drill procedure is in [launch.md, section 11](launch.md#11-backup-and-recovery);
it hasn't been run yet.

## Secrets and repository hygiene

- No secrets in the repository or its history. A scan of all 138 commits
  found no access keys, private keys, tokens, state files or `.env` files.
- CI authenticates to AWS through GitHub OIDC; GitHub holds only variables
  (role ARN, API URL, auth mode), no secret keys.
- OpenTofu state is in a private, encrypted, versioned S3 bucket, never in
  git.
- Build-time configuration takes only public values (`VITE_AUTH_MODE`,
  `VITE_API_BASE_URL`).

Next: [Deployment and cost](07-deployment-and-cost.md)
