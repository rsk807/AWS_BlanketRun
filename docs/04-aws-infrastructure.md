# 4. AWS infrastructure

[Docs index](README.md) · Previous: [Technical implementation](03-technical-implementation.md) ·
Next: [Impact and outcomes](05-impact-and-outcomes.md)

Everything is in ap-south-1 (Mumbai) and defined in OpenTofu under `infra/`.
CI applies it when a change merges to `main`; nobody applies by hand.

| File | Resources |
|---|---|
| `web.tf` | Amplify app, branch and custom domain |
| `cognito.tf` | User pool, app clients, hosted domain, one group per role |
| `api.tf` | HTTP API, stage, routes, authorizer, five Lambda functions, their roles, log groups and schedules |
| `api_domain.tf` | API custom domain, its ACM certificate and mapping |
| `dynamodb.tf` | The application table |
| `realtime.tf` | AppSync Events API, channel namespace, dead-letter queue |
| `alarms.tf` | CloudWatch alarms and the SNS alerts topic |
| `github_oidc.tf` | GitHub OIDC provider and CI roles |
| `state.tf`, `backend.tf` | Encrypted, versioned S3 bucket for OpenTofu state |

## Services

### AWS Amplify Hosting
Serves the prerendered app from its CDN on the custom domain, with a managed
certificate. Assets are content-hashed. The CI workflow builds the app and
deploys it after the merge.

### Amazon Cognito
The only user directory. Self-registration is off (`allow_admin_create_user_only`):
accounts are created by an admin invitation or an approved access request.
TOTP is available to all users and required for admins. The pool has
deletion protection. Access and ID tokens last 15 minutes.

### Amazon API Gateway (HTTP API)
Two route groups. `/auth/*` goes to `auth-api` and is throttled harder (5
requests a second, burst 10). `/v1/*` goes to `http-api` behind a Cognito
JWT authorizer. The stage allows 25 requests a second (burst 50). Access
logs go to CloudWatch without IP addresses.

### AWS Lambda
Node.js 22 on arm64.

| Function | Memory | Trigger |
|---|---|---|
| `http-api` | 512 MB | API Gateway `/v1` |
| `auth-api` | 512 MB | API Gateway `/auth` |
| `cold-wave-scheduled` | 512 MB | Scheduler, hourly at :05 (Asia/Kolkata) |
| `release-expired-holds` | 256 MB | Scheduler, every minute |
| `events-publisher` | 256 MB | DynamoDB stream |

Each function has its own IAM role, allowing only the table actions, Cognito
admin calls, SNS topic or AppSync channel it needs.

### Amazon DynamoDB
One on-demand table with a `gsi1` index, a stream (new and old images), TTL
for sessions, requests and history, point-in-time recovery (35 days) and
deletion protection.

### Amazon EventBridge Scheduler
Two schedules: the hourly demand run and the one-minute hold sweeper. Failed
asynchronous invocations are retried.

### AWS AppSync Events
One namespace, `village`, with a channel per kind of change. Browsers
subscribe with their Cognito token. Publishing needs IAM, and only
`events-publisher` has that permission.

### Amazon SQS
`events-dlq` keeps failed live-update batches for 14 days. An alarm fires as
soon as it isn't empty.

### Amazon SNS
The alerts topic receives every alarm and the cold-wave warning, and delivers
them by email to confirmed subscribers.

### Amazon CloudWatch
Log groups with 14-day retention, plus 10 alarms: function errors, API 5xx,
schedules not running, publisher lag and the dead-letter queue.

### AWS Certificate Manager
A DNS-validated certificate for the API's custom domain.

### AWS IAM
Per-function roles as above. CI uses GitHub OIDC roles: a read-only plan role
for pull requests, an apply role for `main`, and a deploy role for the web
app. No long-lived access keys are stored in GitHub.

### Amazon S3
The OpenTofu state bucket: versioned, encrypted, all public access blocked.

## Not used

No VPC, NAT gateway, RDS, EC2, CloudFront distribution of our own, WAF or
paid support plan. Email goes through Cognito's default sender, so there is
no SES.

Next: [Impact and outcomes](05-impact-and-outcomes.md)
