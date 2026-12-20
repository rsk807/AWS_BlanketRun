# 7. Deployment and cost

[Docs index](README.md) · Previous: [Security and operations](06-security-and-operations.md) ·
Next: [Scope and future roadmap](08-scope-and-future-roadmap.md)

## How changes ship

```mermaid
flowchart LR
  pr[Pull request] --> ci["CI: format, lint, typecheck,<br/>tests, build, tofu plan"]
  ci --> review[Review]
  review --> merge[Merge to main]
  merge --> infra["Infra workflow:<br/>tofu apply (serialised)"]
  merge --> web["Web workflow:<br/>build + Amplify deploy"]
```

- Every change goes through a pull request; nothing is pushed to `main`
  directly.
- CI runs formatting, lint, typecheck, all tests and the production build,
  and a read-only `tofu plan` for infrastructure changes.
- On merge, the infrastructure workflow applies `infra/` (one run at a time)
  and the web workflow builds the app with the production variables and
  deploys it to Amplify.
- CI reaches AWS through GitHub OIDC roles: plan-only for pull requests,
  apply and deploy for `main`. No long-lived keys are stored.

## Deploying your own copy

1. **Prerequisites:** an AWS account, OpenTofu, Bun, a domain you control,
   and a GitHub repository.
2. **State bucket:** create the state bucket defined in `infra/state.tf`,
   then point `infra/backend.tf` at your own bucket.
3. **Variables:** set your repository (`github_repo`), site domain
   (`app_domain`) and AWS profile (`aws_profile`) in `infra/variables.tf` or
   a `*.tfvars` file you don't commit. `infra/providers.tf` pins the
   allowed AWS account, and `infra/web.tf` the domain: change both to yours.
4. **Apply** with `tofu plan` and `tofu apply` from `infra/`. Add the DNS
   records the certificates and domains ask for. Alert email subscriptions
   are added to the SNS topic afterwards and confirmed by email.
5. **GitHub variables:** `DEPLOY_WEB_ROLE_ARN`, `VITE_API_BASE_URL` and
   `VITE_AUTH_MODE=cognito`. None of these is a secret.
6. **First administrator:** follow
   [launch.md, section 4](launch.md#4-the-first-administrator).

Local development needs none of this: `bun run dev` runs the app with the
demonstration dataset.

## Cost

**Actual spend so far** has been a few cents a month, covered by credits. A
monthly AWS Budget sends email alerts at 50%, 75% and 100% of its limit.

**Estimates** below use ap-south-1 list prices and the stated assumptions.
They are not bills. Check the AWS Pricing Calculator before relying on them.
Assumptions: 30% of active users keep a tab open 8 hours a day, and each makes
about 5 writes a day.

| | Demonstration (5 tabs, 4 h a day) | About 100 active users |
|---|---|---|
| API Gateway | $0 (free tier) | ~$5 |
| Lambda | $0 (free tier) | ~$5 |
| DynamoDB (on demand) | under $0.50 | ~$2 |
| AppSync Events | $0 | ~$1.50 |
| CloudWatch | $0 | ~$2 |
| Cognito | $0 | $0 (free up to 10,000 monthly active users) |
| Amplify Hosting | $0 | ~$1–2 |
| SNS, EventBridge Scheduler | $0 | $0 |
| **Estimated total** | **about $1 a month** | **about $18 a month** |

Free-tier allowances shown as $0 depend on the account; API Gateway's free
tier applies only in an account's first 12 months.

**Largest cost driver:** every write is pushed to every open tab, and each tab
re-reads its data (about 10 API calls). Cost therefore grows with writes ×
open tabs. The planned fix is to apply push payloads directly and re-read
only the changed record ([roadmap](08-scope-and-future-roadmap.md)).

## Capacity

- **Lambda concurrency: 10.** This is the account's current limit (the
  new-account default), shared by all five functions. An increase has been
  requested from AWS and is **pending; it has not been granted.**
- **API throttling:** 25 requests a second, burst 50.
- **Safeguards in the browser:** at most 2 API calls in flight per tab,
  push-triggered re-reads spread over up to 4 seconds, and automatic retries
  for throttled reads only.

This is enough for a demonstration and small teams, roughly up to 100 active
users. Several hundred would need the concurrency increase and the push
change above.

Detailed estimates for 500 and 1,000 users, and the reasoning behind them,
are in [launch.md, section 12](launch.md#12-cost).

Next: [Scope and future roadmap](08-scope-and-future-roadmap.md)
