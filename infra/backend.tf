# State lives in the bucket from state.tf. Locally, init with:
#   tofu init -backend-config="profile=BlanketRun"
# CI signs in with OIDC and runs plain `tofu init`.
terraform {
  backend "s3" {
    bucket       = "blanketrun-tfstate-466578118722"
    key          = "foundation/terraform.tfstate"
    region       = "ap-south-1"
    encrypt      = true
    use_lockfile = true
  }
}
