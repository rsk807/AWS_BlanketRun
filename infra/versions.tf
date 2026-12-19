terraform {
  required_version = ">= 1.11"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
    # Zips the API bundles built by `bun run build` in apps/api.
    archive = {
      source  = "hashicorp/archive"
      version = "~> 2.7"
    }
  }
}
