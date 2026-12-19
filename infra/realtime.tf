# Live updates for the 3D village and dashboards:
# DynamoDB Streams -> blanketrun-events-publisher (api.tf) -> AppSync Events -> browsers.
# Browsers subscribe with their Cognito token; only AWS (the Lambda, via IAM) can publish.
# The stream carries committed writes only, so it doubles as the outbox: an
# event is never sent for a write that failed.
resource "aws_appsync_api" "events" {
  name = "blanketrun-events"

  event_config {
    auth_provider {
      auth_type = "AMAZON_COGNITO_USER_POOLS"
      cognito_config {
        user_pool_id = aws_cognito_user_pool.main.id
        aws_region   = "ap-south-1"
      }
    }
    auth_provider {
      auth_type = "AWS_IAM"
    }

    connection_auth_mode {
      auth_type = "AMAZON_COGNITO_USER_POOLS"
    }
    connection_auth_mode {
      auth_type = "AWS_IAM"
    }

    default_subscribe_auth_mode {
      auth_type = "AMAZON_COGNITO_USER_POOLS"
    }
    default_publish_auth_mode {
      auth_type = "AWS_IAM"
    }
  }
}

# Channels look like /village/inventory, /village/deliveries, ...
resource "aws_appsync_channel_namespace" "village" {
  name   = "village"
  api_id = aws_appsync_api.events.api_id
}

# Failed batches land here after the retries below, so no change is lost
# silently. An alarm (alarms.tf) fires when anything arrives.
resource "aws_sqs_queue" "events_dlq" {
  name                      = "blanketrun-events-dlq"
  message_retention_seconds = 1209600 # 14 days, the maximum
  sqs_managed_sse_enabled   = true
}

resource "aws_lambda_event_source_mapping" "events" {
  event_source_arn  = aws_dynamodb_table.main.stream_arn
  function_name     = aws_lambda_function.api["events-publisher"].arn
  starting_position = "LATEST"

  batch_size                         = 50
  maximum_batching_window_in_seconds = 1
  # The handler reports the first failed record; Lambda retries from there.
  function_response_types        = ["ReportBatchItemFailures"]
  bisect_batch_on_function_error = true
  maximum_retry_attempts         = 10
  maximum_record_age_in_seconds  = 3600

  destination_config {
    on_failure {
      destination_arn = aws_sqs_queue.events_dlq.arn
    }
  }
}
