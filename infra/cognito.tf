resource "aws_cognito_user_pool" "main" {
  name           = "blanketrun"
  user_pool_tier = "ESSENTIALS" # free up to 10,000 monthly active users

  username_attributes      = ["email"]
  auto_verified_attributes = ["email"]
  deletion_protection      = "ACTIVE"

  # No SES: Cognito's built-in sender, which is limited to a small number of emails a day.
  email_configuration {
    email_sending_account = "COGNITO_DEFAULT"
  }

  password_policy {
    minimum_length    = 8
    require_lowercase = true
    require_numbers   = true
    require_symbols   = false
    require_uppercase = false
  }

  account_recovery_setting {
    recovery_mechanism {
      name     = "verified_email"
      priority = 1
    }
  }

  schema {
    name                = "name"
    attribute_data_type = "String"
    required            = false
    mutable             = true
    string_attribute_constraints {
      min_length = 1
      max_length = 256
    }
  }
}

# Roles from the project plan. They end up in the token's "cognito:groups" claim.
resource "aws_cognito_user_group" "role" {
  for_each = {
    admin           = "Runs the whole operation"
    centre_manager  = "Manages a donation collection centre"
    shelter_manager = "Manages a shelter and its requirements"
    volunteer       = "Claims and delivers donations"
  }
  user_pool_id = aws_cognito_user_pool.main.id
  name         = each.key
  description  = each.value
}

resource "aws_cognito_user_pool_domain" "main" {
  domain       = "blanketrun-${local.account_id}"
  user_pool_id = aws_cognito_user_pool.main.id
}

# Public client for the web app (no secret, OAuth code flow with PKCE).
resource "aws_cognito_user_pool_client" "web" {
  name         = "web"
  user_pool_id = aws_cognito_user_pool.main.id

  generate_secret                      = false
  explicit_auth_flows                  = ["ALLOW_USER_SRP_AUTH", "ALLOW_REFRESH_TOKEN_AUTH"]
  prevent_user_existence_errors        = "ENABLED"
  allowed_oauth_flows_user_pool_client = true
  allowed_oauth_flows                  = ["code"]
  allowed_oauth_scopes                 = ["openid", "email", "profile"]
  supported_identity_providers         = ["COGNITO"]

  callback_urls = [
    "https://${var.app_domain}/auth/callback",
    "http://localhost:3000/auth/callback",
  ]
  logout_urls = [
    "https://${var.app_domain}/",
    "http://localhost:3000/",
  ]

  access_token_validity  = 60
  id_token_validity      = 60
  refresh_token_validity = 30
  token_validity_units {
    access_token  = "minutes"
    id_token      = "minutes"
    refresh_token = "days"
  }
}
