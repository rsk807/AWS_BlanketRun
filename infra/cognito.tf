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

  # Invitation only: nobody can create their own account. Volunteers ask for
  # access through the API, and an admin's approval sends the invitation.
  admin_create_user_config {
    allow_admin_create_user_only = true

    invite_message_template {
      email_subject = "You're invited to Blanket Run"
      email_message = "You've been invited to coordinate winter relief with Blanket Run. Sign in at https://${var.app_domain}/login with the email {username} and this temporary password: {####} . You'll choose your own password when you first sign in. This invitation expires in 7 days."
      sms_message   = "Blanket Run: sign in as {username} with temporary password {####}"
    }
  }

  # Authenticator apps (TOTP). The API requires it for platform admins and
  # offers it to everyone else.
  mfa_configuration = "OPTIONAL"
  software_token_mfa_configuration {
    enabled = true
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
    admin             = "Runs the whole operation"
    centre_manager    = "Manages a donation collection centre"
    shelter_manager   = "Manages a shelter and its requirements"
    volunteer         = "Claims and delivers donations"
    operations_viewer = "Read-only access to dashboards and the map"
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

  # Short-lived bearer tokens: a suspended user can't open new live-update
  # subscriptions for longer than this. The browser renews a minute early.
  access_token_validity  = 15
  id_token_validity      = 15
  refresh_token_validity = 30
  token_validity_units {
    access_token  = "minutes"
    id_token      = "minutes"
    refresh_token = "days"
  }
}

# Confidential client for the auth service (apps/api, handlers/auth-api).
# Its secret never reaches the browser: the service signs in on the user's
# behalf and keeps the refresh token server-side. See docs/security/auth-design.md.
resource "aws_cognito_user_pool_client" "bff" {
  name         = "bff"
  user_pool_id = aws_cognito_user_pool.main.id

  generate_secret = true
  # No ALLOW_REFRESH_TOKEN_AUTH: Cognito refuses it when refresh-token rotation
  # is on. The auth service refreshes with GetTokensFromRefreshToken instead.
  explicit_auth_flows           = ["ALLOW_USER_PASSWORD_AUTH"]
  prevent_user_existence_errors = "ENABLED"
  enable_token_revocation       = true
  supported_identity_providers  = ["COGNITO"]

  # Each refresh returns a new refresh token and retires the old one.
  refresh_token_rotation {
    feature                    = "ENABLED"
    retry_grace_period_seconds = 10
  }

  # Time allowed to finish a sign-in step such as choosing a password or MFA.
  auth_session_validity = 10

  # Short-lived bearer tokens: a suspended user can't open new live-update
  # subscriptions for longer than this. The browser renews a minute early.
  access_token_validity  = 15
  id_token_validity      = 15
  refresh_token_validity = 30
  token_validity_units {
    access_token  = "minutes"
    id_token      = "minutes"
    refresh_token = "days"
  }
}
