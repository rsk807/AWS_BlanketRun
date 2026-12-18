# Hosting for apps/web. The site is prerendered static files, so there's no
# Git connection or Amplify build: CI builds it and uploads a zip (manual deploy).
resource "aws_amplify_app" "web" {
  name        = "blanketrun-web"
  description = "Blanket Run web app (apps/web)"
  platform    = "WEB"

  # Amplify can't turn off its default amplifyapp.com address, so send it to the
  # custom domain instead. Rules run top to bottom, so this must stay first.
  # The address is written out because the app can't reference its own default_domain.
  # Amplify only accepts a bare domain as the source of a domain redirect: adding a
  # path such as /<*> stops the rule from matching at all.
  custom_rule {
    source = "https://main.dgmviu4uj7pwb.amplifyapp.com"
    target = "https://${var.app_domain}"
    status = "301"
  }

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
