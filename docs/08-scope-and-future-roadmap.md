# 8. Scope and future roadmap

[Docs index](README.md) · Previous: [Deployment and cost](07-deployment-and-cost.md)

## In scope today

- Donation intake with a quality check, per-centre stock
- Weather-driven demand suggestions and manager approval
- Volunteer claims with 15-minute holds, collection and PIN-confirmed delivery
- Vans with cargo slots, and taking them in and out of service
- Five roles with server-enforced permissions, invitations and access
  requests, and a 400-day audit log
- Live dashboards, a geographic map and a 3D village
- Cold-wave email alerts for the operations team
- A public demonstration for visitors without an account

## Deliberately out of scope

- **Live vehicle tracking.** Vans have no GPS. The map shows planned routes
  only, and never draws a position it doesn't know.
- **Donor-facing features** such as public donation pages or receipts.
- **Native mobile apps.** The web app works on phones.

## Known gaps

| Gap | Effect | Planned response |
|---|---|---|
| Lambda concurrency limit of 10 | Bursts from many tabs can be throttled briefly | Increase requested from AWS (pending) |
| Push events trigger full re-reads | Cost and load grow with writes × open tabs | Apply push payloads directly; re-read one record |
| Cognito's default email sender (50 a day) | Limits invitations and password resets | Move to Amazon SES before wider use |
| No CAPTCHA on access requests | Relies on throttling and per-network limits | Add a challenge if abuse appears |
| Denied requests aren't audited | Only successful changes are in the audit log | Log refusals for admin review |
| No admin tools for MFA reset or account deletion | Needs an engineer | Add admin endpoints |
| Cold-wave runs after midnight target the night in progress | Product decision pending | Decide the cut-over rule with the operators |
| Restore drill not yet run | Recovery time unverified | Run the drill in [launch.md](launch.md#11-backup-and-recovery) |

## Roadmap

1. **Pilot readiness:** separate the seeded demonstration accounts from real
   operations ([security and operations](06-security-and-operations.md#demonstration-accounts-in-production-demo-seed)),
   switch email to SES and run the restore drill.
2. **Scale:** apply push events directly, and raise Lambda concurrency once
   AWS approves.
3. **Volunteer notifications:** SMS or push for urgent runs, with consent.
4. **Pilot metrics:** delivered units per shelter, alert-to-delivery time and
   uncovered need at nightfall
   ([impact and outcomes](05-impact-and-outcomes.md#how-impact-would-be-measured-in-a-pilot)).
5. **Multi-city:** per-city policies and admin scopes.

[Docs index](README.md)
