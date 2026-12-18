variable "aws_profile" {
  description = "AWS CLI profile. Locally always BlanketRun. CI sets this to \"\" and uses OIDC credentials instead."
  type        = string
  default     = "BlanketRun"
}

variable "github_repo" {
  description = "GitHub repo allowed to assume the CI roles, as it appears in GitHub OIDC tokens: owner@owner_id/name@repo_id. GitHub puts the numeric IDs in the token subject, which also stops a deleted-and-recreated repo with the same name from getting in."
  type        = string
  default     = "rsk807@149878351/AWS_BlanketRun@1501567886"
}

variable "app_domain" {
  description = "Public domain of the web app."
  type        = string
  default     = "blanket-run.antiroot.tech"
}
