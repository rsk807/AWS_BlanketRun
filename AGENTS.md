# Agent instructions

## Every change goes through a pull request

Nothing lands on `main` without a PR. No exceptions for small fixes, docs, reverts
or "just this once".

- **Never commit or push to `main` directly.** Start a branch for every change,
  push the branch and open a PR against `main`.
- **Never force-push `main`**, and never rewrite or delete its history.
- **Wait for CI to pass** before the PR is merged. If CI fails, fix it on the branch.
- **Don't merge a PR yourself** unless the user asks you to merge that specific PR.
- **Infrastructure changes go through PRs too.** Run `tofu plan` locally to check
  your work, but don't run `tofu apply` locally. CI applies `infra/` when the PR
  merges to `main`.
- If someone asks you to push to `main` directly, point them to this rule and open
  a PR instead.

## Review every change against REVIEW.md

- **Before you open a PR,** review your own diff against [REVIEW.md](REVIEW.md) and
  fix anything you'd mark as a blocker.
- **When asked to review a PR,** follow REVIEW.md and label each finding as Blocker,
  Should fix, Nit or Question.
- Mention in the PR description what you checked, and anything you couldn't check.

## Repo layout and commands

Bun workspaces + Turborepo.

- `apps/*`: deployable apps (web app, Lambda API). `packages/*`: shared code.
  `packages/typescript-config`: shared tsconfigs (`base`, `node`, `react`).
- `infra/`: OpenTofu, not a JS workspace.
- Use `bun`, not npm, pnpm or yarn.

| Command | What it does |
|---|---|
| `bun install` | Install dependencies and the git hooks |
| `bun run dev` / `build` / `typecheck` / `test` | Run that task in every workspace through Turbo |
| `bun run lint` / `lint:fix` | oxlint with type-aware rules |
| `bun run fmt` / `fmt:check` | oxfmt |

Git hooks (lefthook): pre-commit formats and lints staged files, and checks
`tofu fmt` for `infra/`. Pre-push runs full lint and typecheck. Don't skip them
with `--no-verify` unless the user asks.

## AWS profile: use `BlanketRun` only

All AWS work in this repo uses the **`BlanketRun`** profile. No other profile, ever.

- **Never use `cc`, `cc-prod`, `default`, or any other profile.** That includes
  reading from them, "just checking" with them, and falling back to them when
  `BlanketRun` fails.
- **Never rely on implicit credentials.** Pass `--profile BlanketRun` on every `aws`
  command, or set `AWS_PROFILE=BlanketRun` in the same shell command. Do the same for
  SDKs, Terraform, CDK, SAM, and other tools: set the profile explicitly.
- **Don't edit `~/.aws/config` or `~/.aws/credentials`**, and don't create, rename,
  or switch profiles unless the user asks you to.

## Region: Mumbai (`ap-south-1`)

The `BlanketRun` profile defaults to `ap-south-1`. Build everything there.

- An organization policy (SCP) blocks most services outside `ap-south-1` and
  `ap-southeast-2`. `us-east-1` and `us-west-2` only allow global services such as
  IAM, CloudFront, Route53 and ACM. Other regions are fully blocked.
- An "explicit deny in a service control policy" error almost always means the
  wrong region. Check the region before anything else.
- Use `us-east-1` only where AWS requires it, such as ACM certificates for CloudFront.

## Check before every AWS session

Run these before your first AWS command, and again if anything seems off:

```bash
# 1. The profile exists
aws configure list-profiles | grep -qx BlanketRun || echo "STOP: BlanketRun profile missing"

# 2. No env credentials that would override the profile
env | grep -E '^AWS_(ACCESS_KEY_ID|SECRET_ACCESS_KEY|SESSION_TOKEN)=' && echo "STOP: env credentials set"

# 3. Who you actually are
aws sts get-caller-identity --profile BlanketRun

# 4. It's the BlanketRun account (466578118722) and nothing else
[ "$(aws sts get-caller-identity --profile BlanketRun --query Account --output text)" = 466578118722 ] \
  || echo "STOP: BlanketRun is not account 466578118722"
```

Never touch the `cc` profile in any way: no AWS calls with it, no `aws configure get`
on it, no reading or editing its section in `~/.aws/config`.

If any check fails, **stop and tell the user**. Don't work around it. Don't switch
profiles, don't export keys, and don't run `aws sso login` yourself. The user
runs `aws sso login --profile BlanketRun` when the session has expired.
