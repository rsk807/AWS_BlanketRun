# Hosting for apps/web. The site is prerendered static files, so there's no
# Git connection or Amplify build: CI builds it and uploads a zip (manual deploy).
resource "aws_amplify_app" "web" {
  name        = "blanketrun-web"
  description = "Blanket Run web app (apps/web)"
  platform    = "WEB"

  # Unknown paths fall back to the app shell, which shows the router's 404 page.
  custom_rule {
    source = "/<*>"
    target = "/index.html"
    status = "404-200"
  }
}

resource "aws_amplify_branch" "main" {
  app_id      = aws_amplify_app.web.id
  branch_name = "main"
  stage       = "PRODUCTION"
}

# blanket-run.antiroot.tech. Amplify issues the certificate. DNS is on Cloudflare,
# so the records from the outputs below are added there by hand, as "DNS only".
resource "aws_amplify_domain_association" "web" {
  app_id                = aws_amplify_app.web.id
  domain_name           = "antiroot.tech"
  wait_for_verification = false

  certificate_settings {
    type = "AMPLIFY_MANAGED"
  }

  sub_domain {
    branch_name = aws_amplify_branch.main.branch_name
    prefix      = "blanket-run"
  }
}
