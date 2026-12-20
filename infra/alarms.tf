# Operations alerts: cold-wave campaigns from the hourly run, and alarms when a
# scheduled job or the live-update publisher fails. Subscribe an address once
# (docs/infra-backend.md, "Alerts"); SNS sends a confirmation email first.
#
# Cost: ten standard alarms, within CloudWatch's free tier of ten (about
# USD 0.10 each a month beyond it); SNS email is free at this volume.
resource "aws_sns_topic" "ops_alerts" {
  name = "blanketrun-ops-alerts"
}

data "aws_iam_policy_document" "ops_alerts" {
  statement {
    sid       = "CloudWatchAlarms"
    actions   = ["sns:Publish"]
    resources = [aws_sns_topic.ops_alerts.arn]
    principals {
      type        = "Service"
      identifiers = ["cloudwatch.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [local.account_id]
    }
  }
}

resource "aws_sns_topic_policy" "ops_alerts" {
  arn    = aws_sns_topic.ops_alerts.arn
  policy = data.aws_iam_policy_document.ops_alerts.json
}

locals {
  # A failed invocation means incomplete work: the cold-wave run throws when an
  # hour is PARTIAL or FAILED, the sweeper when a release failed.
  # An uncaught error in the API functions is a bug or an outage behind a 500.
  alarmed_functions = toset(["cold-wave-scheduled", "release-expired-holds", "events-publisher", "http-api", "auth-api"])

  # Scheduled jobs that stop running raise no errors, so their silence is the
  # alarm: no invocation in the window (missing data counts as breaching).
  heartbeats = {
    "release-expired-holds" = { period = 300, periods = 2, what = "Expired holds aren't being released, so stock stays reserved." }
    "cold-wave-scheduled"   = { period = 3600, periods = 2, what = "No demand suggestions or cold-wave alerts are being produced." }
  }
}

resource "aws_cloudwatch_metric_alarm" "function_errors" {
  for_each            = local.alarmed_functions
  alarm_name          = "blanketrun-${each.key}-errors"
  alarm_description   = "blanketrun-${each.key} failed. Check its log group for the run record and failures."
  namespace           = "AWS/Lambda"
  metric_name         = "Errors"
  dimensions          = { FunctionName = aws_lambda_function.api[each.key].function_name }
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.ops_alerts.arn]
  ok_actions          = [aws_sns_topic.ops_alerts.arn]
}

resource "aws_cloudwatch_metric_alarm" "events_dlq" {
  alarm_name          = "blanketrun-events-dlq-not-empty"
  alarm_description   = "Live-update events could not be published after retries. See the queue and the publisher's log."
  namespace           = "AWS/SQS"
  metric_name         = "ApproximateNumberOfMessagesVisible"
  dimensions          = { QueueName = aws_sqs_queue.events_dlq.name }
  statistic           = "Maximum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.ops_alerts.arn]
}

resource "aws_cloudwatch_metric_alarm" "events_lag" {
  alarm_name          = "blanketrun-events-publisher-lagging"
  alarm_description   = "Live updates are more than 5 minutes behind the table."
  namespace           = "AWS/Lambda"
  metric_name         = "IteratorAge"
  dimensions          = { FunctionName = aws_lambda_function.api["events-publisher"].function_name }
  statistic           = "Maximum"
  period              = 300
  evaluation_periods  = 2
  threshold           = 300000
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.ops_alerts.arn]
}

resource "aws_cloudwatch_metric_alarm" "job_not_running" {
  for_each            = local.heartbeats
  alarm_name          = "blanketrun-${each.key}-not-running"
  alarm_description   = "blanketrun-${each.key} hasn't run for ${each.value.period * each.value.periods / 60} minutes. ${each.value.what} Check its EventBridge schedule."
  namespace           = "AWS/Lambda"
  metric_name         = "Invocations"
  dimensions          = { FunctionName = aws_lambda_function.api[each.key].function_name }
  statistic           = "Sum"
  period              = each.value.period
  evaluation_periods  = each.value.periods
  threshold           = 1
  comparison_operator = "LessThanThreshold"
  treat_missing_data  = "breaching"
  alarm_actions       = [aws_sns_topic.ops_alerts.arn]
  ok_actions          = [aws_sns_topic.ops_alerts.arn]
}

# Server errors the API returned, including handled ones (a function error is
# only counted above when it escapes). A few 503s are expected when Cognito or
# DynamoDB has a moment, so it fires on a run of them.
resource "aws_cloudwatch_metric_alarm" "api_5xx" {
  alarm_name          = "blanketrun-api-5xx"
  alarm_description   = "The API returned more than 5 server errors in 5 minutes. Check the http-api and auth-api logs and the API access log."
  namespace           = "AWS/ApiGateway"
  metric_name         = "5xx"
  dimensions          = { ApiId = aws_apigatewayv2_api.main.id, Stage = "$default" }
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 5
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.ops_alerts.arn]
  ok_actions          = [aws_sns_topic.ops_alerts.arn]
}

