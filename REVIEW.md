# Code review

How we review pull requests in Blanket Run. Every PR gets a review before it merges,
whether a person or an agent wrote it.

## Before you start

- Read the PR description. If it doesn't say what changed and why, ask for that first.
- Check CI. A red build gets fixed before anyone spends time reviewing.
- Keep PRs small enough to review in one sitting. If a PR mixes unrelated changes, ask
  for it to be split.

## What to look for

Work through these in order. The first ones matter most.

### 1. Does it work?

- Does the code do what the PR says it does?
- Are the edge cases handled: empty lists, missing fields, zero quantities, a user
  with no group, a request that arrives twice?
- Are errors handled, and does the user see a useful message instead of a crash?
- Is there a test for the new behaviour, or a clear reason there isn't one?

### 2. Is the inventory still safe?

Overselling is the problem this project exists to solve, so treat it as the top risk.

- Every write that changes stock or claims a reservation uses a DynamoDB condition
  (`ConditionExpression`) or a transaction (`TransactWriteItems`). A read followed by
  a plain write is a bug, even if it "works" in testing.
- Retries are safe: running the same request twice doesn't reserve stock twice.
- Expired and cancelled reservations give their stock back exactly once.

### 3. Is it secure?

- Every API route checks the caller's Cognito token and group before doing anything.
  A volunteer can't do what only a centre manager or admin should.
- Users can only read or change their own data, or data their role allows.
- No secrets, keys or tokens in code, config, logs or commits.
- User input is validated at the API boundary before it reaches DynamoDB.

### 4. Is the infrastructure right?

For changes under `infra/`:

- Read the `tofu plan` output in CI. Anything being **destroyed or replaced** needs an
  explanation in the PR.
- Resources go in `ap-south-1`, use the `BlanketRun` setup, and follow `AGENTS.md`.
- IAM permissions are as narrow as practical. No new `*` actions or resources without
  a reason.
- Think about cost. We have a small budget, so anything that runs constantly (servers,
  NAT gateways, provisioned capacity) needs a good reason.

### 5. Is it easy to understand?

- Names say what things are. Functions do one job.
- No dead code, commented-out code or leftover debug logging.
- Comments explain *why*, not *what*.
- Formatting and lint pass (`bun run fmt:check`, `bun run lint`).

### 6. Frontend and 3D

- The village still runs smoothly. Watch for work done on every frame that could be
  done once, and for geometry or textures that are never disposed.
- Loading and error states exist, not only the happy path.
- It works on a phone-sized screen.

## Leaving feedback

Label each comment so the author knows what's required:

- **Blocker:** must be fixed before merging (bugs, security holes, oversell risk,
  broken infra).
- **Should fix:** a real problem, but it could go in a follow-up PR if the author says so.
- **Nit:** small style or naming point. Optional.
- **Question:** you're not sure. Ask instead of assuming.

Be specific: point to the line, say what's wrong and suggest a fix. Review the code,
not the person.

## Approving

Approve when there are no blockers left and CI is green. You don't need to agree with
every choice, only to be confident the change is correct, safe and maintainable.
