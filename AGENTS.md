# Agent instructions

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

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
