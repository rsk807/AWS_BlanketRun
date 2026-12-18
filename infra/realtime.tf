# Live updates for the 3D village:
# DynamoDB Streams -> Lambda (added with the API) -> AppSync Events -> browsers.
# Browsers subscribe with their Cognito token; only AWS (the Lambda, via IAM) can publish.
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
