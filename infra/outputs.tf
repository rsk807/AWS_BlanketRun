output "tfstate_bucket" {
  value = aws_s3_bucket.tfstate.bucket
}

output "gha_role_arns" {
  value = { for k, r in aws_iam_role.gha : k => r.arn }
}

output "cognito_user_pool_id" {
  value = aws_cognito_user_pool.main.id
}

output "cognito_web_client_id" {
  value = aws_cognito_user_pool_client.web.id
}

output "cognito_domain" {
  value = "${aws_cognito_user_pool_domain.main.domain}.auth.ap-south-1.amazoncognito.com"
}

output "dynamodb_table" {
  value = aws_dynamodb_table.main.name
}

output "dynamodb_stream_arn" {
  value = aws_dynamodb_table.main.stream_arn
}

output "events_http_endpoint" {
  value = aws_appsync_api.events.dns["HTTP"]
}

output "events_realtime_endpoint" {
  value = aws_appsync_api.events.dns["REALTIME"]
}

output "web_app_id" {
  value = aws_amplify_app.web.id
}

output "web_default_url" {
  value = "https://${aws_amplify_branch.main.branch_name}.${aws_amplify_app.web.default_domain}"
}

# Add these in Cloudflare (DNS only, grey cloud).
output "web_dns_records" {
  value = {
    certificate_validation = aws_amplify_domain_association.web.certificate_verification_dns_record
    site                   = [for s in aws_amplify_domain_association.web.sub_domain : s.dns_record]
  }
}
