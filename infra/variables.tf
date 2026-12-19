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

variable "api_domain_phase" {
  description = "API custom domain rollout: \"off\" (nothing), \"certificate\" (request the ACM certificate), \"on\" (domain and mapping; the certificate must be ISSUED). See api_domain.tf."
  type        = string
  default     = "certificate"
  validation {
    condition     = contains(["off", "certificate", "on"], var.api_domain_phase)
    error_message = "api_domain_phase must be off, certificate or on."
  }
}

variable "api_extra_allowed_origins" {
  description = "Extra exact browser origins allowed to call the API (for example a preview deployment). The app domain is always allowed."
  type        = list(string)
  default     = []
}

variable "schedules_enabled" {
  description = "Whether the hourly cold-wave run and the every-minute hold sweeper are enabled."
  type        = bool
  default     = true
}

variable "log_retention_days" {
  description = "CloudWatch Logs retention for the API's functions and access logs."
  type        = number
  default     = 14
}

variable "ci_apply_least_privilege" {
  description = "When true, the CI apply role loses AdministratorAccess and keeps only ReadOnlyAccess plus the scoped write policy in github_oidc.tf. Turn on in its own PR, after an apply with the scoped policy attached has succeeded."
  type        = bool
  default     = false
}

variable "ci_apply_environment" {
  description = "GitHub Environment name (for example \"production\", with required reviewers) whose jobs may assume the apply role. Empty keeps main-branch-only trust. See docs/infra-backend.md, \"CI roles\"."
  type        = string
  default     = ""
}
