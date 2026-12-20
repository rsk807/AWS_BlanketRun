# 5. Impact and outcomes

[Docs index](README.md) · Previous: [AWS infrastructure](04-aws-infrastructure.md) ·
Next: [Security and operations](06-security-and-operations.md)

Blanket Run has not yet been used in a real relief operation. This page
reports only what has been built and verified, and says plainly what has
not.

## What has been delivered

| Outcome | Evidence |
|---|---|
| The complete relief workflow runs in production: donation, intake check, demand suggestion, approval, claim, collection, PIN-confirmed delivery | Browser acceptance run on the live site, every step passing ([launch.md, section 9](launch.md#9-browser-acceptance-test-2026-12-20-production)) |
| Stock can't be oversold or double-released under concurrent use | Race tests: 20 volunteers for 10 blankets, exactly 3 claims of 3 succeed; hold release returns stock exactly once ([backend.md](backend.md#inventory-guarantees)) |
| Every role sees and changes only what it should | Permission tests per role and route; viewer refused on every write in the live acceptance run |
| Weather-driven demand runs unattended | Hourly scheduled runs recorded as `SUCCEEDED` in production |
| Live dashboards update within seconds | An admin's screen updated 4–9 seconds after a volunteer's claim in the acceptance run |
| Failures are visible | 10 CloudWatch alarms routed to email; a dead-letter queue for live updates |
| 328 automated tests | API 169, web 116, domain 43, all passing in CI |

## What the demonstration shows, and what it doesn't

The public demonstration uses an illustrative dataset: fictional shelters,
centres, volunteers, vans and weather. Its numbers (people in shelters,
blankets available, deliveries completed) **describe no real place or
person**, and nothing in it should be read as relief delivered.

## What has not been measured

- People helped, blankets delivered or shelters served in a real operation.
  None yet.
- Performance at hundreds of simultaneous users. Capacity is bounded today by
  the account's Lambda concurrency limit
  ([deployment and cost](07-deployment-and-cost.md#capacity)).
- Real-device mobile performance of the 3D village. It has been checked in
  desktop browsers and in a mobile-sized headless browser only.

## How impact would be measured in a pilot

The data model already records what a pilot would report on:

- units delivered per shelter per night (delivered reservations);
- time from a forecast cold-wave alert to delivery;
- uncovered need at nightfall (approved need minus delivered and inbound);
- holds that expired without collection (a signal of volunteer shortage).

Next: [Security and operations](06-security-and-operations.md)
