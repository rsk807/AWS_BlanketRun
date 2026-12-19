import { describe, expect, test } from "bun:test";

import { claim, collect, findExpiredHolds, getReservation, release } from "../src/reservations/dynamo-reservations";
import { fakeDoc } from "./fake-dynamo";

const T = "blanketrun";
const NOW = Date.parse("2026-12-19T12:00:00.000Z");

function seed(available = 10) {
  const { fake, doc } = fakeDoc();
  fake.put({
    pk: "CENTRE#harbor",
    sk: "ITEM#THERMAL_BLANKET",
    available,
    held: 0,
    collected: 0,
    delivered: 0,
    version: 0,
  });
  fake.put({ pk: "SHELTER#pinecrest", sk: "PROFILE", shelterId: "pinecrest", inbound_BLANKET: 0 });
  return { fake, doc };
}

const req = (requestId: string, volunteerId: string, quantity: number) => ({
  requestId,
  centreId: "harbor",
  item: "THERMAL_BLANKET",
  quantity,
  shelterId: "pinecrest",
  volunteerId,
});

describe("concurrent claims", () => {
  test("twenty volunteers racing for the last ten blankets: stock is never oversold", async () => {
    const { fake, doc } = seed(10);
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) => claim(doc, T, req(`req-${i}`, `vol-${i}`, 3), NOW)),
    );
    const won = results.filter((r) => r.status === 201);
    const lost = results.filter((r) => r.status === 409);
    expect(won).toHaveLength(3); // 3 × 3 = 9 ≤ 10; a fourth would need 12
    expect(lost).toHaveLength(17);
    expect(lost.every((r) => "error" in r && r.error === "INSUFFICIENT_STOCK")).toBe(true);
    const line = fake.get("CENTRE#harbor", "ITEM#THERMAL_BLANKET")!;
    expect(line.available).toBe(1);
    expect(line.held).toBe(9);
    expect(fake.get("SHELTER#pinecrest", "PROFILE")!.inbound_BLANKET).toBe(9);
  });

  test("two claims for exactly the remaining stock: one wins, one gets 409", async () => {
    const { fake, doc } = seed(5);
    const [a, b] = await Promise.all([claim(doc, T, req("a", "v1", 5), NOW), claim(doc, T, req("b", "v2", 5), NOW)]);
    expect([a.status, b.status].toSorted((p, q) => p - q)).toEqual([201, 409]);
    expect(fake.get("CENTRE#harbor", "ITEM#THERMAL_BLANKET")!.available).toBe(0);
  });

  test("a retried request is idempotent; another volunteer cannot reuse the id", async () => {
    const { fake, doc } = seed(10);
    const first = await claim(doc, T, req("same", "v1", 4), NOW);
    const retry = await claim(doc, T, req("same", "v1", 4), NOW);
    const hijack = await claim(doc, T, req("same", "v2", 4), NOW);
    expect(first.status).toBe(201);
    expect(retry).toMatchObject({ status: 200, duplicate: true });
    expect(hijack).toMatchObject({ status: 409, error: "REQUEST_ID_IN_USE" });
    expect(fake.get("CENTRE#harbor", "ITEM#THERMAL_BLANKET")!.held).toBe(4); // reserved once
  });

  test("cancel and expiry racing on one hold return the stock exactly once", async () => {
    const { fake, doc } = seed(10);
    await claim(doc, T, req("h1", "v1", 6), NOW);
    const r = (await getReservation(doc, T, "h1"))!;
    const later = NOW + 16 * 60_000; // past the 15-minute hold
    const expired = await findExpiredHolds(doc, T, later);
    expect(expired.holds.map((x) => x.requestId)).toEqual(["h1"]);
    const outcomes = await Promise.all([
      release(doc, T, r, "CANCELLED", later),
      release(doc, T, r, "EXPIRED", later),
      release(doc, T, r, "EXPIRED", later),
    ]);
    expect(outcomes.filter(Boolean)).toHaveLength(1);
    const line = fake.get("CENTRE#harbor", "ITEM#THERMAL_BLANKET")!;
    expect(line).toMatchObject({ available: 10, held: 0 });
    expect(fake.get("SHELTER#pinecrest", "PROFILE")!.inbound_BLANKET).toBe(0);
    expect((await findExpiredHolds(doc, T, later)).holds).toHaveLength(0);
  });

  test("a hold cannot be collected after it expires, and cannot expire after collection", async () => {
    const { fake, doc } = seed(10);
    await claim(doc, T, req("c1", "v1", 2), NOW);
    const r = (await getReservation(doc, T, "c1"))!;
    expect(await collect(doc, T, r, NOW + 16 * 60_000)).toBe("not-held");
    expect(await collect(doc, T, r, NOW + 60_000)).toBe("ok");
    expect(await release(doc, T, r, "EXPIRED", NOW + 16 * 60_000)).toBe(false);
    expect(fake.get("CENTRE#harbor", "ITEM#THERMAL_BLANKET")).toMatchObject({ available: 8, held: 0, collected: 2 });
  });
});
