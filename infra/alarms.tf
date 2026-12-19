# Operations alerts: cold-wave campaigns from the hourly run, and alarms when a
# scheduled job or the live-update publisher fails. Subscribe an address once
# (docs/infra-backend.md, "Alerts"); SNS sends a confirmation email first.
#
# Cost: five standard alarms are about USD 0.50 a month; SNS email is free at
# this volume.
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
  alarmed_functions = toset(["cold-wave-scheduled", "release-expired-holds", "events-publisher"])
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
