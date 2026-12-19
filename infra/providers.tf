# Only ever the BlanketRun account, in Mumbai. See ../AGENTS.md.
locals {
  account_id = "466578118722"
  profile    = var.aws_profile == "" ? null : var.aws_profile
  tags = {
    Project     = "BlanketRun"
    ManagedBy   = "opentofu"
    Environment = "Hackathon"
    Owner       = "WinterHack"
  }
}

provider "aws" {
  profile             = local.profile
  region              = "ap-south-1"
  allowed_account_ids = [local.account_id]

  default_tags {
    tags = local.tags
  }
}

# For resources AWS requires in us-east-1, such as ACM certificates for CloudFront.
provider "aws" {
  alias               = "us_east_1"
  profile             = local.profile
  region              = "us-east-1"
  allowed_account_ids = [local.account_id]

  default_tags {
    tags = local.tags
  }
}
