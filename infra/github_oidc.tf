# GitHub Actions signs in to AWS with short-lived OIDC tokens. No stored keys.
resource "aws_iam_openid_connect_provider" "github" {
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
}

data "aws_iam_policy_document" "gha_trust" {
  for_each = {
    # Pull requests may only plan.
    plan = "repo:${var.github_repo}:pull_request"
    # Only the main branch may apply and deploy.
    apply = "repo:${var.github_repo}:ref:refs/heads/main"
  }

  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]
    principals {
      type        = "Federated"
      identifiers = [aws_iam_openid_connect_provider.github.arn]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:sub"
      values   = [each.value]
    }
  }
}

resource "aws_iam_role" "gha" {
  for_each             = data.aws_iam_policy_document.gha_trust
  name                 = "blanketrun-gha-${each.key}"
  assume_role_policy   = each.value.json
  max_session_duration = 3600
}

resource "aws_iam_role_policy_attachment" "gha_plan_readonly" {
  role       = aws_iam_role.gha["plan"].name
  policy_arn = "arn:aws:iam::aws:policy/ReadOnlyAccess"
}

# Plan needs to write the state lock file.
resource "aws_iam_role_policy" "gha_plan_state" {
  name = "tfstate-lock"
  role = aws_iam_role.gha["plan"].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
      Resource = "${aws_s3_bucket.tfstate.arn}/*"
    }]
  })
}

# The apply role keeps AdministratorAccess until var.ci_apply_least_privilege
# is turned on. IAM is evaluated on every call, so removing admin in the same
# apply that adds the scoped policy could cut off that apply half-way. The
# scoped policy is therefore attached first (now) and admin is removed in a
# later, separate PR.
resource "aws_iam_role_policy_attachment" "gha_apply_admin" {
  count      = var.ci_apply_least_privilege ? 0 : 1
  role       = aws_iam_role.gha["apply"].name
  policy_arn = "arn:aws:iam::aws:policy/AdministratorAccess"
}

moved {
  from = aws_iam_role_policy_attachment.gha_apply_admin
  to   = aws_iam_role_policy_attachment.gha_apply_admin[0]
}

# Refreshing state needs to read everything in it.
resource "aws_iam_role_policy_attachment" "gha_apply_readonly" {
  role       = aws_iam_role.gha["apply"].name
  policy_arn = "arn:aws:iam::aws:policy/ReadOnlyAccess"
}

# Writes for exactly the services and names this configuration and
# deploy-web.yml manage.
data "aws_iam_policy_document" "gha_apply_scoped" {
  statement {
    sid       = "StateBucket"
    actions   = ["s3:*"]
    resources = [aws_s3_bucket.tfstate.arn, "${aws_s3_bucket.tfstate.arn}/*"]
  }

  statement {
    sid       = "Table"
    actions   = ["dynamodb:*"]
    resources = [aws_dynamodb_table.main.arn, "${aws_dynamodb_table.main.arn}/*"]
  }

  statement {
    sid       = "Cognito"
    actions   = ["cognito-idp:*"]
    resources = ["arn:aws:cognito-idp:ap-south-1:${local.account_id}:userpool/*"]
  }

  statement {
    sid = "ProjectRoles"
    actions = [
      "iam:CreateRole", "iam:DeleteRole", "iam:UpdateRole", "iam:UpdateAssumeRolePolicy", "iam:TagRole", "iam:UntagRole",
      "iam:PutRolePolicy", "iam:DeleteRolePolicy", "iam:AttachRolePolicy", "iam:DetachRolePolicy", "iam:PassRole",
    ]
    resources = ["arn:aws:iam::${local.account_id}:role/blanketrun-*"]
  }

  statement {
    sid       = "GitHubOidcProvider"
    actions   = ["iam:*OpenIDConnectProvider*"]
    resources = [aws_iam_openid_connect_provider.github.arn]
  }

  statement {
    sid       = "Functions"
    actions   = ["lambda:*"]
    resources = ["arn:aws:lambda:ap-south-1:${local.account_id}:function:blanketrun-*"]
  }

  statement {
    sid     = "LogGroups"
    actions = ["logs:*"]
    resources = [
      "arn:aws:logs:ap-south-1:${local.account_id}:log-group:/aws/lambda/blanketrun-*",
      "arn:aws:logs:ap-south-1:${local.account_id}:log-group:/aws/apigateway/blanketrun-*",
    ]
  }

  # API Gateway access logging is set up through log deliveries, which have no
  # resource-level permissions.
  statement {
    sid = "ApiAccessLogDelivery"
    actions = [
      "logs:CreateLogDelivery", "logs:GetLogDelivery", "logs:UpdateLogDelivery", "logs:DeleteLogDelivery",
      "logs:ListLogDeliveries", "logs:PutResourcePolicy", "logs:DescribeResourcePolicies",
    ]
    resources = ["*"]
  }

  statement {
    sid       = "HttpApi"
    actions   = ["apigateway:*"]
    resources = ["arn:aws:apigateway:ap-south-1::/*"]
  }

  statement {
    sid       = "Schedules"
    actions   = ["scheduler:*"]
    resources = ["arn:aws:scheduler:ap-south-1:${local.account_id}:schedule/default/blanketrun-*"]
  }

  # Requesting a certificate has no resource to scope to; the region is limited.
  statement {
    sid       = "Certificates"
    actions   = ["acm:*"]
    resources = ["*"]
    condition {
      test     = "StringEquals"
      variable = "aws:RequestedRegion"
      values   = ["ap-south-1"]
    }
  }

  # web.tf, realtime.tf and deploy-web.yml (create-deployment, start-deployment).
  statement {
    sid       = "WebAndRealtime"
    actions   = ["amplify:*", "appsync:*"]
    resources = ["*"]
    condition {
      test     = "StringEquals"
      variable = "aws:RequestedRegion"
      values   = ["ap-south-1"]
    }
  }

  # Never people, keys or account settings, whatever else is attached.
  statement {
    sid    = "NoIdentitiesOrAccountChanges"
    effect = "Deny"
    actions = [
      "iam:CreateUser", "iam:CreateAccessKey", "iam:CreateLoginProfile", "iam:UpdateLoginProfile",
      "iam:AttachUserPolicy", "iam:PutUserPolicy", "iam:AddUserToGroup",
      "organizations:*", "account:*",
    ]
    resources = ["*"]
  }
}

resource "aws_iam_role_policy" "gha_apply_scoped" {
  name   = "scoped-apply"
  role   = aws_iam_role.gha["apply"].id
  policy = data.aws_iam_policy_document.gha_apply_scoped.json
}
