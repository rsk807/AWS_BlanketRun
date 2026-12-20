# Backend API: five Lambda functions from apps/api, an HTTP API in front of
# two of them, schedules for two more, and the live-update publisher on the
# table's stream (realtime.tf). Build the code first:
#   bun install && bun run --cwd apps/api build
# CI does this before plan and apply (.github/workflows/infra.yml).

locals {
  api_name = "blanketrun-api"

  # Allowed browser origins for the auth service and CORS. Exact matches only.
  app_origins = concat(["https://${var.app_domain}"], var.api_extra_allowed_origins)

  table_arns = [aws_dynamodb_table.main.arn, "${aws_dynamodb_table.main.arn}/index/*"]

  functions = {
    "http-api" = {
      description = "Data API (/v1), behind the Cognito JWT authorizer"
      timeout     = 10
      memory      = 512
      cognito     = true
      # Reads and writes, including transactions (authorized per item action).
      dynamodb = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem", "dynamodb:Query", "dynamodb:ConditionCheckItem"]
      # Inviting users, setting their group, signing out a suspended user, and
      # deleting an account it created moments earlier when the invitation's
      # records couldn't be written (no orphaned sign-ins).
      cognito_admin = ["cognito-idp:AdminCreateUser", "cognito-idp:AdminAddUserToGroup", "cognito-idp:AdminRemoveUserFromGroup", "cognito-idp:AdminUserGlobalSignOut", "cognito-idp:AdminDeleteUser"]
      # Tells browsers where to subscribe (GET /v1/config/realtime).
      realtime_env = true
      special      = []
    }
    "auth-api" = {
      description = "Auth service (/auth): sign-in, sessions, recovery"
      timeout     = 10
      memory      = 512
      cognito     = true
      dynamodb    = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem", "dynamodb:Query", "dynamodb:ConditionCheckItem"]
      # The sign-in calls it makes are client-authenticated (client secret,
      # session or access token), not IAM-authorized.
      cognito_admin = []
      realtime_env  = false
      special       = []
    }
    "cold-wave-scheduled" = {
      description = "Hourly forecast and demand suggestions"
      # The run holds a renewed lease and stops starting new work 20 s before
      # the timeout, so it can record PARTIAL instead of being cut off.
      timeout  = 300
      memory   = 512
      cognito  = false
      dynamodb = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:Query", "dynamodb:ConditionCheckItem"]
      # Cold-wave alerts go to the ops alerts topic (alarms.tf).
      cognito_admin = []
      realtime_env  = false
      special       = ["sns-alerts"]
    }
    "release-expired-holds" = {
      description   = "Every minute: return expired 15-minute holds to stock"
      timeout       = 50
      memory        = 256
      cognito       = false
      dynamodb      = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem", "dynamodb:Query", "dynamodb:ConditionCheckItem"]
      cognito_admin = []
      realtime_env  = false
      special       = []
    }
    "events-publisher" = {
      description = "Table stream to AppSync Events (live updates)"
      timeout     = 30
      memory      = 256
      cognito     = false
      # Reads only the stream, never the table.
      dynamodb      = []
      cognito_admin = []
      realtime_env  = true
      special       = ["stream", "appsync-publish", "events-dlq"]
    }
  }

  # How each function is retried when invoked asynchronously (the schedules).
  async_retries = {
    # A PARTIAL or FAILED hour throws, so Lambda runs it again (safe: idempotent).
    "cold-wave-scheduled" = 2
    # The next minute's sweep is the retry.
    "release-expired-holds" = 0
  }
}

data "archive_file" "api" {
  for_each    = local.functions
  type        = "zip"
  source_dir  = "${path.module}/../apps/api/dist/lambda/${each.key}"
  output_path = "${path.module}/.build/${each.key}.zip"
}

# ---------------------------------------------------------------- logs

resource "aws_cloudwatch_log_group" "api_fn" {
  for_each          = local.functions
  name              = "/aws/lambda/blanketrun-${each.key}"
  retention_in_days = var.log_retention_days
}

resource "aws_cloudwatch_log_group" "api_access" {
  name              = "/aws/apigateway/${local.api_name}"
  retention_in_days = var.log_retention_days
}

# ---------------------------------------------------------------- IAM, one role per function

data "aws_iam_policy_document" "lambda_trust" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "api_fn" {
  for_each           = local.functions
  name               = "blanketrun-fn-${each.key}"
  assume_role_policy = data.aws_iam_policy_document.lambda_trust.json
}

data "aws_iam_policy_document" "api_fn" {
  for_each = local.functions

  statement {
    sid       = "Logs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.api_fn[each.key].arn}:*"]
  }

  dynamic "statement" {
    for_each = length(each.value.dynamodb) > 0 ? [1] : []
    content {
      sid       = "Table"
      actions   = each.value.dynamodb
      resources = local.table_arns
    }
  }

  dynamic "statement" {
    for_each = contains(each.value.special, "stream") ? [1] : []
    content {
      sid       = "TableStream"
      actions   = ["dynamodb:DescribeStream", "dynamodb:GetRecords", "dynamodb:GetShardIterator", "dynamodb:ListStreams"]
      resources = [aws_dynamodb_table.main.stream_arn]
    }
  }

  dynamic "statement" {
    for_each = contains(each.value.special, "appsync-publish") ? [1] : []
    content {
      sid       = "PublishVillageEvents"
      actions   = ["appsync:EventPublish"]
      resources = ["${aws_appsync_api.events.api_arn}/channelNamespace/${aws_appsync_channel_namespace.village.name}"]
    }
  }

  dynamic "statement" {
    for_each = contains(each.value.special, "events-dlq") ? [1] : []
    content {
      sid       = "EventsDeadLetters"
      actions   = ["sqs:SendMessage"]
      resources = [aws_sqs_queue.events_dlq.arn]
    }
  }

  dynamic "statement" {
    for_each = contains(each.value.special, "sns-alerts") ? [1] : []
    content {
      sid       = "OpsAlerts"
      actions   = ["sns:Publish"]
      resources = [aws_sns_topic.ops_alerts.arn]
    }
  }

  dynamic "statement" {
    for_each = length(each.value.cognito_admin) > 0 ? [1] : []
    content {
      sid       = "CognitoAdmin"
      actions   = each.value.cognito_admin
      resources = [aws_cognito_user_pool.main.arn]
    }
  }
}

resource "aws_iam_role_policy" "api_fn" {
  for_each = local.functions
  name     = "least-privilege"
  role     = aws_iam_role.api_fn[each.key].id
  policy   = data.aws_iam_policy_document.api_fn[each.key].json
}

# ---------------------------------------------------------------- functions

resource "aws_lambda_function" "api" {
  for_each      = local.functions
  function_name = "blanketrun-${each.key}"
  description   = each.value.description
  role          = aws_iam_role.api_fn[each.key].arn

  runtime       = "nodejs22.x"
  architectures = ["arm64"]
  handler       = "index.handler"
  timeout       = each.value.timeout
  memory_size   = each.value.memory

  filename         = data.archive_file.api[each.key].output_path
  source_code_hash = data.archive_file.api[each.key].output_base64sha256

  logging_config {
    log_format = "Text" # the handlers already write one JSON object per line
    log_group  = aws_cloudwatch_log_group.api_fn[each.key].name
  }

  environment {
    variables = merge(
      {
        TABLE_NAME = aws_dynamodb_table.main.name
      },
      each.value.cognito ? {
        COGNITO_USER_POOL_ID = aws_cognito_user_pool.main.id
        COGNITO_CLIENT_ID    = aws_cognito_user_pool_client.bff.id
        # Stored in the encrypted state bucket and the function configuration.
        # Readable by anyone with lambda:GetFunctionConfiguration in this
        # account; move to Secrets Manager if that set of people grows.
        COGNITO_CLIENT_SECRET = aws_cognito_user_pool_client.bff.client_secret
        ALLOWED_ORIGINS       = join(",", local.app_origins)
        SESSION_DAYS          = "7"
      } : {},
      each.value.realtime_env ? {
        EVENTS_HTTP_HOST     = aws_appsync_api.events.dns["HTTP"]
        EVENTS_REALTIME_HOST = aws_appsync_api.events.dns["REALTIME"]
      } : {},
      contains(each.value.special, "sns-alerts") ? {
        ALERT_TOPIC_ARN = aws_sns_topic.ops_alerts.arn
      } : {}
    )
  }

  depends_on = [aws_iam_role_policy.api_fn]
}

# ---------------------------------------------------------------- HTTP API

resource "aws_apigatewayv2_api" "main" {
  name          = local.api_name
  protocol_type = "HTTP"
  description   = "Blanket Run data API (/v1) and auth service (/auth)"

  # Browsers may call only from the app's exact origin, with the session cookie.
  cors_configuration {
    allow_origins     = local.app_origins
    allow_methods     = ["GET", "POST", "PUT", "PATCH", "OPTIONS"]
    allow_headers     = ["authorization", "content-type", "x-br-csrf"]
    allow_credentials = true
    max_age           = 600
  }
}

resource "aws_apigatewayv2_authorizer" "cognito" {
  api_id           = aws_apigatewayv2_api.main.id
  name             = "cognito"
  authorizer_type  = "JWT"
  identity_sources = ["$request.header.Authorization"]

  # Access tokens carry client_id rather than aud; API Gateway checks either.
  jwt_configuration {
    issuer   = "https://cognito-idp.ap-south-1.amazonaws.com/${aws_cognito_user_pool.main.id}"
    audience = [aws_cognito_user_pool_client.bff.id, aws_cognito_user_pool_client.web.id]
  }
}

resource "aws_apigatewayv2_integration" "fn" {
  for_each               = toset(["http-api", "auth-api"])
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.api[each.key].invoke_arn
  payload_format_version = "2.0"
  timeout_milliseconds   = 10000
}

# Explicit methods (no ANY), so CORS preflight OPTIONS requests are answered by
# API Gateway and never reach the authorizer.
resource "aws_apigatewayv2_route" "v1" {
  for_each           = toset(["GET", "POST", "PUT", "PATCH"])
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "${each.key} /v1/{proxy+}"
  target             = "integrations/${aws_apigatewayv2_integration.fn["http-api"].id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

# Public by design: these routes create sessions. The handler enforces
# POST + JSON + X-BR-CSRF + an exact Origin.
resource "aws_apigatewayv2_route" "auth" {
  api_id    = aws_apigatewayv2_api.main.id
  route_key = "POST /auth/{proxy+}"
  target    = "integrations/${aws_apigatewayv2_integration.fn["auth-api"].id}"
}

resource "aws_apigatewayv2_stage" "default" {
  api_id      = aws_apigatewayv2_api.main.id
  name        = "$default"
  auto_deploy = true

  default_route_settings {
    throttling_burst_limit = 50
    throttling_rate_limit  = 25
  }

  # Sign-in, recovery and access requests: tighter, to slow guessing and spam.
  route_settings {
    route_key              = aws_apigatewayv2_route.auth.route_key
    throttling_burst_limit = 10
    throttling_rate_limit  = 5
  }

  # No request bodies, headers or tokens are logged.
  access_log_settings {
    destination_arn = aws_cloudwatch_log_group.api_access.arn
    format = jsonencode({
      requestId   = "$context.requestId"
      time        = "$context.requestTime"
      method      = "$context.httpMethod"
      route       = "$context.routeKey"
      status      = "$context.status"
      latencyMs   = "$context.responseLatency"
      authError   = "$context.authorizer.error"
      integration = "$context.integrationErrorMessage"
    })
  }
}

resource "aws_lambda_function_event_invoke_config" "scheduled" {
  for_each                     = local.async_retries
  function_name                = aws_lambda_function.api[each.key].function_name
  maximum_retry_attempts       = each.value
  maximum_event_age_in_seconds = 3600
}

resource "aws_lambda_permission" "apigw" {
  for_each      = toset(["http-api", "auth-api"])
  statement_id  = "AllowHttpApi"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.api[each.key].function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}

# ---------------------------------------------------------------- schedules (EventBridge Scheduler)

data "aws_iam_policy_document" "scheduler_trust" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["scheduler.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [local.account_id]
    }
  }
}

resource "aws_iam_role" "scheduler" {
  name               = "blanketrun-scheduler"
  assume_role_policy = data.aws_iam_policy_document.scheduler_trust.json
}

resource "aws_iam_role_policy" "scheduler" {
  name = "invoke-scheduled-functions"
  role = aws_iam_role.scheduler.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect = "Allow"
      Action = "lambda:InvokeFunction"
      Resource = [
        aws_lambda_function.api["cold-wave-scheduled"].arn,
        aws_lambda_function.api["release-expired-holds"].arn,
      ]
    }]
  })
}

# Hourly, five minutes past, India time. The run holds the cold-wave-demand
# lease; a repeat delivery after a SUCCEEDED hour is a no-op, and a PARTIAL or
# FAILED hour is retried.
resource "aws_scheduler_schedule" "cold_wave" {
  name                         = "blanketrun-cold-wave-hourly"
  description                  = "Forecast and demand suggestions for every shelter"
  schedule_expression          = "cron(5 * * * ? *)"
  schedule_expression_timezone = "Asia/Kolkata"
  state                        = var.schedules_enabled ? "ENABLED" : "DISABLED"

  flexible_time_window {
    mode = "OFF"
  }

  target {
    arn      = aws_lambda_function.api["cold-wave-scheduled"].arn
    role_arn = aws_iam_role.scheduler.arn
    input    = jsonencode({})

    retry_policy {
      maximum_retry_attempts       = 2
      maximum_event_age_in_seconds = 1800
    }
  }
}

# Every minute, under the reservation-cleanup lease. Releases are conditional
# (status and quantity), so overlap or retries never return stock twice; a
# missed minute is caught by the next one.
resource "aws_scheduler_schedule" "release_holds" {
  name                = "blanketrun-release-expired-holds"
  description         = "Return expired 15-minute holds to stock"
  schedule_expression = "rate(1 minute)"
  state               = var.schedules_enabled ? "ENABLED" : "DISABLED"

  flexible_time_window {
    mode = "OFF"
  }

  target {
    arn      = aws_lambda_function.api["release-expired-holds"].arn
    role_arn = aws_iam_role.scheduler.arn
    input    = jsonencode({})

    retry_policy {
      maximum_retry_attempts       = 0
      maximum_event_age_in_seconds = 60
    }
  }
}
