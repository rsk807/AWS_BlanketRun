# Infrastructure findings for the next infra PR

Notes from reviewing `infra/` on `main` (OpenTofu, contributed by `yashraj-n`).
**Update:** the backend infrastructure PR acts on these findings. It switches
off self-registration, adds MFA, scopes the apply role behind a toggle and adds
the API. See [infra-backend.md](infra-backend.md) for what changes and the
expected plan. The original notes follow.

> Merging a PR that touches `infra/` runs `tofu apply` automatically
> (`.github/workflows/infra.yml`). Merging is provisioning. Run `tofu plan`
> locally with the `BlanketRun` profile, review the plan in the PR, and don't
> merge until the owner has approved it.

## 1. Switch off public self-registration on the Cognito pool

`aws_cognito_user_pool.main` has no `admin_create_user_config`, so
`allow_admin_create_user_only` defaults to `false`. Anyone with the public app
client id (it ships in the web bundle once sign-in exists) can call `SignUp`
and create a user. Today that user has no group and no access, but it allows
unwanted accounts and email sends, and it contradicts the rule that privileged
users are invited only.

Proposed change, an in-place update:

```hcl
admin_create_user_config {
  allow_admin_create_user_only = true
  invite_message_template { ... }   # branded invitation, see 3
}
```

## 2. Scope down the CI apply role

`blanketrun-gha-apply` has `AdministratorAccess`. Replace it with a policy
limited to the services this stack manages (Cognito, DynamoDB, AppSync,
Amplify, IAM for its own roles with a permissions boundary, S3 and DynamoDB
for the state, and later API Gateway, Lambda, Scheduler, SES, CloudWatch), and
restrict the OIDC trust to `refs/heads/main` of this repository (check the
current `sub` condition). Change this carefully: a too-narrow policy breaks the
next apply. Run a plan with the new role first.

## 3. Review email sending for invitations and password resets

The pool uses `email_sending_account = "COGNITO_DEFAULT"`, which has a low
daily sending limit and a generic sender. Invitations, password resets and
email MFA need SES:

- verify `antiroot.tech` (or a subdomain) in SES in `ap-south-1`, with DKIM
  records added in Cloudflare the same way as the Amplify records;
- request SES production access (the sandbox only sends to verified
  addresses);
- set `email_configuration { email_sending_account = "DEVELOPER", source_arn = ..., from_email_address = ... }`;
- brand the invitation and reset messages.

Check SES pricing and availability in `ap-south-1` before committing.

## 4. Keep the current Amplify redirect

`infra/web.tf` on `main` has the `*.amplifyapp.com` → custom domain 301
redirect and the `/<*>` → `/index.html` 404-200 rewrite. A stale local copy of
`web.tf` (on an old feature branch) does not have the redirect. **Don't copy
that file over `main`'s.** Any change to `web.tf` (for example adding security
headers through `custom_headers`) must start from `main`.

## 5. Check what exists before adding resources

Before adding API Gateway, Lambda, Scheduler, SES or alarms:

- run `tofu plan` from a clean `main` checkout to confirm no drift;
- list the existing resources with the `BlanketRun` profile in `ap-south-1`
  (the checks in `AGENTS.md` first) so nothing is duplicated. Reuse the
  `blanketrun` user pool, its groups, the `blanketrun` table and the
  `blanketrun-events` AppSync API;
- don't rename the Cognito groups or the table: renaming destroys and
  recreates them.

## Also worth discussing

- `default_tags` has only `Project` and `ManagedBy`. Add `Environment` and
  `Owner`? That's a tag-only diff on every resource.
- No security headers on Amplify yet (CSP, HSTS, `X-Content-Type-Options`,
  `Referrer-Policy`, `Permissions-Policy`), and no long-lived cache for
  `/assets/*`.
- The app client's localhost callback uses port 3000. Check it matches the
  Vite dev server before using hosted login locally.
