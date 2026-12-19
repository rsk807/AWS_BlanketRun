# Infrastructure for the backend

This PR extends `infra/` without replacing anything. It deploys `apps/api`
(see [backend.md](backend.md)).

> **Merging this PR provisions resources.** `infra.yml` runs `tofu apply` on
> push to `main`. Do not merge it until the plan from CI has been reviewed and
> approved.

## What was kept as is

- The state backend (`backend.tf`: S3 with lockfile), `state.tf`, `realtime.tf`
  and `web.tf` (Amplify app, branch, domain, 301 redirect rule and SPA
  rewrite) are unchanged.
- The DynamoDB table is unchanged. The API uses the existing pk/sk and gsi1.
- The existing `web` app client is unchanged. A new client is added beside it.
- The CI plan role is unchanged. The apply role **keeps AdministratorAccess**
  by default (see "CI apply role").

## Resource changes (expected plan)

There was no local plan. The AWS CLI and `~/.aws` profile are not set up on
the machine that wrote this, so the AGENTS.md checks stopped all AWS
commands. The authoritative plan is the `infra / plan` check on this PR.
From the configuration, expect:

**Create (37):**

| Resources | Count |
|---|---|
| `aws_cognito_user_group.role["operations_viewer"]` | 1 |
| `aws_cognito_user_pool_client.bff` (confidential, rotation on) | 1 |
| `aws_lambda_function.api[...]`: http-api, auth-api, cold-wave-scheduled, release-expired-holds (Node 22, arm64) | 4 |
| `aws_iam_role.api_fn[...]` + `aws_iam_role_policy.api_fn[...]` (one role per function) | 8 |
| `aws_cloudwatch_log_group.api_fn[...]` + `api_access` (14-day retention) | 5 |
| `aws_apigatewayv2_api`, `_authorizer`, 2 `_integration`, 5 `_route`, `_stage` | 10 |
| `aws_lambda_permission.apigw[...]` | 2 |
| `aws_iam_role.scheduler`, `aws_iam_role_policy.scheduler`, 2 `aws_scheduler_schedule` | 4 |
| `aws_iam_role_policy_attachment.gha_apply_readonly`, `aws_iam_role_policy.gha_apply_scoped` | 2 |

**Update in place:**

- `aws_cognito_user_pool.main`: invitation-only sign-up
  (`allow_admin_create_user_only`), a branded invitation email, and MFA
  `OPTIONAL` with authenticator apps. None of these replace the pool, which
  has deletion protection anyway.
- **Tags on every taggable resource**: the default tags gain
  `Environment = Hackathon` and `Owner = WinterHack`. This is a tag-only
  update and expected to be noisy.

**Moved, no change:** `aws_iam_role_policy_attachment.gha_apply_admin` →
`gha_apply_admin[0]` (a `moved` block).

**Destroy: none.** If the CI plan shows any destroy or replace, do not merge.

The custom-domain resources (`api_domain.tf`) are created only when
`api_domain_phase` is set, and it defaults to `"off"`.

## IAM

| Role | Can do |
|---|---|
| `blanketrun-fn-http-api` | Item-level DynamoDB actions on the table and its indexes (no Scan, no table admin); `AdminCreateUser`, `AdminAddUserToGroup`, `AdminRemoveUserFromGroup`, `AdminUserGlobalSignOut` on this pool; write its own log group |
| `blanketrun-fn-auth-api` | The same DynamoDB actions; no Cognito IAM (its sign-in calls are authorized by the client secret and the user's tokens); its own logs |
| `blanketrun-fn-cold-wave-scheduled` | Get, Put, Update, Query and ConditionCheck on the table (its writes are lease-fenced transactions); `sns:Publish` on the ops alerts topic; its own logs. It calls Open-Meteo over the internet with no key |
| `blanketrun-fn-release-expired-holds` | Item-level DynamoDB actions; its own logs |
| `blanketrun-fn-events-publisher` | Read the table's stream only (no table access); `appsync:EventPublish` on the `village` namespace; `sqs:SendMessage` to `blanketrun-events-dlq`; its own logs |
| `blanketrun-scheduler` | `lambda:InvokeFunction` on the two scheduled functions only, and only assumable by Scheduler from this account |

### CI apply role

`AdministratorAccess` stays attached while `ci_apply_least_privilege = false`
(the default). This PR **adds** `ReadOnlyAccess` and a scoped write policy
(`scoped-apply`) next to it. The scoped policy covers:

- the state bucket and the table;
- Cognito pools;
- `blanketrun-*` roles and functions, and their log groups;
- API Gateway, Scheduler, ACM, Amplify and AppSync in ap-south-1;
- the GitHub OIDC provider.

It explicitly denies creating IAM users or keys, and any Organizations or
account changes.

The backend-hardening PR extends `scoped-apply` to cover what it adds (SQS,
SNS, CloudWatch alarms and the stream mapping) and **denies attaching**
`AdministratorAccess`, `IAMFullAccess` or `PowerUserAccess` to any role, so
the apply role can't use its IAM rights to give itself admin back.

Removing admin is a **separate, later PR** that sets
`ci_apply_least_privilege = true`. IAM is checked on every call, so removing
admin in the same apply that adds its replacement could fail half-way. After
that PR, check that `deploy-web.yml` still deploys. Caveat: a role that
manages its own policies can always widen them. That is inherent to the apply
role managing IAM, and branch protection on `main` is the real control.

### CI roles

| Role | Trusted for | Can do |
|---|---|---|
| `blanketrun-gha-plan` | pull requests | `ReadOnlyAccess`, plus the state bucket for the lock file |
| `blanketrun-gha-apply` | `main` (and, when `ci_apply_environment` is set, that GitHub Environment) | See above |
| `blanketrun-gha-deploy-web` | `main` | `amplify:ListApps`, and `CreateDeployment`, `StartDeployment` and `GetJob` on the web app's `main` branch only |

All three use GitHub OIDC; there are no stored AWS keys. `deploy-web.yml`
switches to the deploy role once the repository variable
`DEPLOY_WEB_ROLE_ARN` is set (after the apply that creates the role); until
then it keeps using the apply role.

To require a person to approve every apply:

1. In GitHub, create an Environment (for example `production`) with required
   reviewers, limited to the `main` branch.
2. In a PR, set `ci_apply_environment = "production"`. The apply role then
   trusts both `main` and that Environment.
3. In a later PR, add `environment: production` to the `apply` job in
   `infra.yml`, and remove the plain branch subject from the trust.

`ReadOnlyAccess` on the plan role can read table items and the `bff` client
secret (from the Lambda configuration and the state). Anyone who can push a
branch can run a plan, so keep repository write access to trusted people.

## Security notes

- The `bff` client secret is in the encrypted state bucket and in two
  functions' environment variables. Anyone with
  `lambda:GetFunctionConfiguration` in the account can read it. Secrets
  Manager would cost about $0.40 a month; add it if more people get console
  access.
- HTTP APIs cannot use WAF. Throttling is configured instead: 25 requests a
  second (burst 50) by default, and 5 a second (burst 10) on `/auth/*`.
- Access logs record the route, status and latency only: no headers, bodies
  or tokens.
- Preflight `OPTIONS` requests are answered by API Gateway CORS, because routes
  use explicit methods rather than `ANY`. CORS allows only the app origin,
  with credentials.

## Cost (ap-south-1, hackathon traffic)

| Service | Expected | Why |
|---|---|---|
| Lambda | ~$0 | About 45,000 scheduled invocations a month (the sweeper runs every minute) plus API traffic, within the free tier of 1M requests and 400,000 GB-s |
| EventBridge Scheduler | ~$0 | 14M invocations a month free |
| API Gateway HTTP API | ~$0–1 | $1.00 per million requests, after the 12-month free tier (1M a month) where it applies |
| DynamoDB (on demand) | <$1 | Sweeper queries on a small index each minute, plus app traffic |
| CloudWatch Logs | <$1 | 14-day retention |
| Cognito Essentials | $0 | Free up to 10,000 monthly active users |
| ACM | $0 | Public certificates are free |

| CloudWatch alarms | ~$0.50 | Five standard alarms (three function error alarms, the dead-letter queue, publisher lag) |
| SNS, SQS | ~$0 | A few alert emails; the dead-letter queue is normally empty |
| AppSync Events | ~$0–1 | $1.00 per million publishes and per million connection-minutes beyond the free tier |

No NAT gateway, no VPC, no Secrets Manager. Prices change, so
check them on the AWS pricing pages before relying on these figures.

## Deployment order

1. Merge the UI PR, then the backend PR, then this PR, each after review. The
   apply runs on merge.
2. Check the outputs: `api_endpoint`, `cognito_bff_client_id`, `api_function_names`.
3. Create the first admin (runbook in [backend.md](backend.md)).
4. Set `api_domain_phase = "certificate"` in a PR, merge it, and add the
   validation record in Cloudflare (DNS only).
5. When the certificate is ISSUED, set `api_domain_phase = "on"` in a PR,
   merge it, and add the `api` CNAME in Cloudflare.
6. Set two GitHub repository **variables** (Settings → Secrets and variables
   → Actions → Variables; they are public build settings, not secrets):
   `VITE_AUTH_MODE=cognito` and
   `VITE_API_BASE_URL=https://api.blanket-run.antiroot.tech`. The
   `deploy-web` workflow passes them to the build (Amplify only hosts the
   uploaded files; it does not build), so re-run `deploy-web` or merge any web
   change to switch on real sign-in. Leave them unset until step 5 is done:
   the session cookie is `SameSite=Strict` and only works on the API's own
   subdomain, not the `execute-api` address.
7. Subscribe to alerts: in the SNS console (ap-south-1), open the
   `blanketrun-ops-alerts` topic (output `ops_alerts_topic_arn`), create an
   email subscription and confirm it from the email. Until then cold-wave
   alerts and alarms go nowhere.
8. Set the repository variable `DEPLOY_WEB_ROLE_ARN` to the
   `blanketrun-gha-deploy-web` ARN (output `gha_role_arns`), then re-run
   `deploy-web` to check it.
9. Later, in its own PR: `ci_apply_least_privilege = true`.

Manual steps outside Terraform: the Cloudflare DNS records, the first admin,
and (for more than about 50 emails a day) moving Cognito email to SES.

## CI

`infra.yml` now builds and smoke-tests `apps/api` before `tofu plan` and
`tofu apply`, because `api.tf` zips `apps/api/dist/lambda/*`. API and domain
code changes trigger plan and apply too, since the Lambda code is deployed by
tofu. The build is deterministic and the zip hash ignores file times, so an
unchanged API does not redeploy.
