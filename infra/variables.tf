variable "aws_profile" {
  description = "AWS CLI profile. Locally always BlanketRun. CI sets this to \"\" and uses OIDC credentials instead."
  type        = string
  default     = "BlanketRun"
}

variable "github_repo" {
  description = "GitHub repo (owner/name) allowed to assume the CI roles."
  type        = string
  default     = "rsk807/AWS_BlanketRun"
}

variable "app_domain" {
  description = "Public domain of the web app."
  type        = string
  default     = "blanket-run.antiroot.tech"
}
