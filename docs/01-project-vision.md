# 1. Project vision

[Docs index](README.md) · Next: [System architecture](02-system-architecture.md)

## The problem

Cold waves are predictable days in advance, yet relief still tends to react
after the temperature drops. Donated blankets and jackets reach collection
centres, but what each night shelter needs depends on how many people arrive
and how cold the night will be. The questions that decide whether someone
sleeps warm are hard to answer in one place:

- How much usable stock is there, and where?
- Which shelter will be short tonight, given the forecast?
- Who is already bringing what, so two volunteers don't go for the same box?
- Did the delivery actually arrive?

## Who it is for

| Person | What they need from Blanket Run |
|---|---|
| Shelter manager | Tonight's need, worked out from occupancy and forecast, and a clear view of what is on its way |
| Collection centre manager | A record of donations, a quality check before stock counts, and the vans that serve the centre |
| Volunteer | The most urgent run, a guaranteed hold on the stock they claim, and a simple handover |
| Platform admin | Control over who has access and where, and an audit trail |
| Operations viewer | A read-only picture of the whole operation |

## What success looks like

- Need is known before the cold night, not after it.
- Every unit of stock is counted once, held by at most one volunteer, and
  either delivered or released back.
- A delivery is confirmed by the shelter, not just reported by the driver.
- Anyone can understand the system in a few minutes, through the public
  demonstration, without an account.

## Design principles

1. **Correct counts first.** Stock is a scarce, physical resource. Every
   change is a conditional transaction, so concurrency can't create or lose
   stock.
2. **Suggestions, not orders.** The demand engine proposes; a shelter manager
   decides. Every decision is versioned and kept.
3. **Honest data.** Live data is never mixed with illustrative data. Stale
   forecasts are labelled, and vans without GPS are never drawn as if
   tracked.
4. **Least privilege.** Each role sees and changes only its own places, and
   the server enforces it.
5. **Serverless and frugal.** Nothing runs when nobody is using it.

Next: [System architecture](02-system-architecture.md)
