# Blanket Run documentation

Start with the project overview in the [main README](../README.md). These
documents go deeper, in reading order:

| # | Document | What it covers |
|---|---|---|
| 1 | [Project vision](01-project-vision.md) | The problem, who it is for, and design principles |
| 2 | [System architecture](02-system-architecture.md) | Components, data flow, live updates and the public demonstration |
| 3 | [Technical implementation](03-technical-implementation.md) | Data model, concurrency guarantees, demand engine, web app |
| 4 | [AWS infrastructure](04-aws-infrastructure.md) | Every AWS service in use, its configuration and why |
| 5 | [Impact and outcomes](05-impact-and-outcomes.md) | What has been built and verified, and what has not |
| 6 | [Security and operations](06-security-and-operations.md) | Authentication, authorization, privacy, monitoring, demonstration data |
| 7 | [Deployment and cost](07-deployment-and-cost.md) | CI/CD, deploying from scratch, cost estimates, capacity |
| 8 | [Scope and future roadmap](08-scope-and-future-roadmap.md) | What is in scope, known gaps, next steps |

## Reference material

Detailed engineering references that the documents above summarise:

- [launch.md](launch.md): operations runbook (status, first administrator,
  monitoring, quotas, backup drill, acceptance test results)
- [backend.md](backend.md): API routes, single-table design and guarantees
- [web.md](web.md): pages, live data, 3D village and accessibility
- [security/auth-design.md](security/auth-design.md): sign-in and session design
- [infra-backend.md](infra-backend.md): infrastructure changes and IAM design
- [infra-findings.md](infra-findings.md): the original infrastructure review
  (historical; its findings have been addressed)
