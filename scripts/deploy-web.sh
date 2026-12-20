#!/usr/bin/env bash
# Uploads the built web app (apps/web/dist/client) to Amplify Hosting.
#
# Only production builds are published (sign-in on). Locally:
#   export VITE_AUTH_MODE=cognito VITE_API_BASE_URL=https://api.blanket-run.antiroot.tech
#   BLANKETRUN_REQUIRE_LIVE=1 bun run --filter @blanketrun/web build
#   AWS_PROFILE=BlanketRun scripts/deploy-web.sh
# In CI the deploy-web workflow does the same with OIDC credentials.
set -euo pipefail

APP_NAME="blanketrun-web"
BRANCH="main"
ACCOUNT_ID="466578118722"
REGION="ap-south-1"
SITE_DIR="apps/web/dist/client"

export AWS_REGION="$REGION"

account=$(aws sts get-caller-identity --query Account --output text)
if [ "$account" != "$ACCOUNT_ID" ]; then
  echo "Refusing to deploy: signed in to account $account, expected $ACCOUNT_ID." >&2
  exit 1
fi

if [ ! -f "$SITE_DIR/index.html" ]; then
  echo "No build found at $SITE_DIR. Build the web app first." >&2
  exit 1
fi

# Only production builds are published: sign-in on, calling the configured API.
if [ -z "${VITE_API_BASE_URL:-}" ] || ! grep -rqF "$VITE_API_BASE_URL" "$SITE_DIR/assets"; then
  echo "Refusing to deploy: set VITE_API_BASE_URL to the API this build was made for" >&2
  echo "(built with VITE_AUTH_MODE=cognito). Sample-mode builds are never published." >&2
  exit 1
fi

app_id=$(aws amplify list-apps --query "apps[?name=='$APP_NAME'].appId | [0]" --output text)
if [ -z "$app_id" ] || [ "$app_id" = "None" ]; then
  echo "Amplify app $APP_NAME not found. Has infra/web.tf been applied?" >&2
  exit 1
fi

zip_file="$(mktemp -d)/site.zip"
(cd "$SITE_DIR" && zip -qr "$zip_file" .)

read -r job_id upload_url < <(aws amplify create-deployment \
  --app-id "$app_id" --branch-name "$BRANCH" \
  --query '[jobId, zipUploadUrl]' --output text)

curl --fail --silent --show-error -X PUT -H "Content-Type: application/zip" \
  --upload-file "$zip_file" "$upload_url"

aws amplify start-deployment --app-id "$app_id" --branch-name "$BRANCH" --job-id "$job_id" >/dev/null
echo "Started Amplify deployment job $job_id"

for _ in $(seq 1 60); do
  status=$(aws amplify get-job --app-id "$app_id" --branch-name "$BRANCH" --job-id "$job_id" \
    --query 'job.summary.status' --output text)
  case "$status" in
    SUCCEED)
      echo "Deployed: https://$BRANCH.$app_id.amplifyapp.com"
      exit 0
      ;;
    FAILED | CANCELLED)
      echo "Deployment $job_id ended with status $status" >&2
      exit 1
      ;;
  esac
  sleep 5
done

echo "Timed out waiting for deployment $job_id" >&2
exit 1
