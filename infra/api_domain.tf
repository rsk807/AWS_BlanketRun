# Custom domain for the API: api.<app_domain>.
#
# Sign-in needs it. The session cookie is SameSite=Strict, so the auth service
# must be same-site with the app (both under antiroot.tech). On the default
# execute-api hostname, browsers will not send the cookie.
#
# DNS is in Cloudflare and managed by hand, so this goes in two applies:
#   1. api_domain_phase = "certificate": requests the certificate; add the
#      `api_dns_records.certificate_validation` record in Cloudflare and wait
#      for the certificate to be ISSUED.
#   2. api_domain_phase = "on": creates the domain and mapping; add the
#      `api_dns_records.api` CNAME (DNS only, grey cloud).
# Default "off" creates nothing.

locals {
  api_domain      = "api.${var.app_domain}"
  api_cert_wanted = contains(["certificate", "on"], var.api_domain_phase)
  api_domain_on   = var.api_domain_phase == "on"
}

# Regional certificate (ap-south-1) for a regional API Gateway domain.
resource "aws_acm_certificate" "api" {
  count             = local.api_cert_wanted ? 1 : 0
  domain_name       = local.api_domain
  validation_method = "DNS"

  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_apigatewayv2_domain_name" "api" {
  count       = local.api_domain_on ? 1 : 0
  domain_name = local.api_domain

  domain_name_configuration {
    certificate_arn = aws_acm_certificate.api[0].arn
    endpoint_type   = "REGIONAL"
    security_policy = "TLS_1_2"
  }

  lifecycle {
    # API Gateway refuses a certificate that isn't ISSUED, and the apply would
    # fail half-way on main. Fail the plan instead, before anything changes.
    precondition {
      condition     = aws_acm_certificate.api[0].status == "ISSUED"
      error_message = "The API certificate is not ISSUED yet. Add the api_dns_records.certificate_validation CNAME in Cloudflare (DNS only) and wait for ACM to issue it."
    }
  }
}

resource "aws_apigatewayv2_api_mapping" "api" {
  count       = local.api_domain_on ? 1 : 0
  api_id      = aws_apigatewayv2_api.main.id
  domain_name = aws_apigatewayv2_domain_name.api[0].id
  stage       = aws_apigatewayv2_stage.default.id
}
