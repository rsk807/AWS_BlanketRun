import { marshall } from "@aws-sdk/util-dynamodb";
import { Hash } from "@smithy/hash-node";
import { SignatureV4 } from "@smithy/signature-v4";
import { describe, expect, test } from "bun:test";

import { processStream } from "../src/handlers/events-publisher";
import { eventFromRecord } from "../src/realtime/events";
import { appSyncPublisher } from "../src/realtime/publisher";

import type { DynamoDBRecord, DynamoDBStreamEvent } from "aws-lambda";

let seq = 0;
function rec(item: Record<string, unknown>, eventName: "INSERT" | "MODIFY" | "REMOVE" = "MODIFY"): DynamoDBRecord {
  const img = marshall(item, { removeUndefinedValues: true }) as never;
  return {
    eventName,
    dynamodb: {
      SequenceNumber: String(++seq),
      ApproximateCreationDateTime: 1_766_145_600,
      ...(eventName === "REMOVE" ? { OldImage: img } : { NewImage: img }),
    },
  };
}

const SENSITIVE = ["handoverPinHash", "donorRef", "email", "secret", "actor", "volunteerId", "Asha"];

describe("events from stream records", () => {
  test("a shelter change carries counts, never the PIN hash", () => {
    const ev = eventFromRecord(
      rec({
        pk: "SHELTER#pinecrest",
        sk: "PROFILE",
        version: 4,
        occupancy: 31,
        capacity: 60,
        stock_BLANKET: 12,
        stock_JACKET: 3,
        handoverPinHash: "scrypt$secret",
        forecast: { status: "OK", urgency: "CRITICAL" },
      }),
    );
    expect(ev).toMatchObject({
      type: "shelter.updated",
      id: "pinecrest",
      data: { version: 4, occupancy: 31, capacity: 60, stock: { BLANKET: 12, JACKET: 3 }, urgency: "CRITICAL" },
    });
    expect(JSON.stringify(ev)).not.toContain("secret");
  });

  test("reservations, stock, vans and demand map to their channels without people's ids", () => {
    const events = [
      rec({
        pk: "RES#r1",
        sk: "RES",
        status: "HELD",
        centreId: "harbor",
        shelterId: "pinecrest",
        item: "THERMAL_BLANKET",
        quantity: 3,
        volunteerId: "sub-123",
      }),
      rec({
        pk: "CENTRE#harbor",
        sk: "ITEM#THERMAL_BLANKET",
        available: 7,
        held: 3,
        collected: 0,
        delivered: 0,
        version: 9,
      }),
      rec({ pk: "VEHICLE#BR-01", sk: "PROFILE", status: "AVAILABLE", freeSlots: 30, capacitySlots: 40, version: 2 }),
      rec({ pk: "SHELTER#pinecrest", sk: "NEED#2026-12-19", revision: 3, record: { urgency: "HIGH" } }),
      rec({ pk: "USER#sub-123", sk: "PROFILE", role: "VOLUNTEER", name: "Asha Rao", email: "asha@example.org" }),
    ].map(eventFromRecord);
    expect(events.map((e) => e?.type)).toEqual([
      "reservation.updated",
      "inventory.updated",
      "vehicle.updated",
      "demand.updated",
      "volunteers.changed",
    ]);
    const text = JSON.stringify(events);
    for (const word of SENSITIVE) expect(text).not.toContain(word);
    expect(text).not.toContain("sub-123");
  });

  test("history, locks, sessions, intake and other internals are never published", () => {
    for (const item of [
      { pk: "AUDIT#2026-12-19", sk: "x", actor: "a" },
      { pk: "CENTRE#harbor", sk: "MOVE#x", actor: "a" },
      { pk: "CENTRE#harbor", sk: "INTAKE#i1", donorRef: "Mrs X" },
      { pk: "LOCK#cold-wave-demand", sk: "LOCK", owner: "o" },
      { pk: "RUN#cold-wave", sk: "2026-12-19T06" },
      { pk: "PINGUARD#pinecrest", sk: "ALL" },
      { pk: "USER#sub-1", sk: "PROFILE", role: "PLATFORM_ADMIN" },
      { pk: "REQUEST#r", sk: "REQUEST", email: "x@y.z" },
      { pk: "VOLRES#sub", sk: "RES#r1" },
    ]) {
      expect(eventFromRecord(rec(item))).toBeNull();
    }
  });
});

describe("stream processing", () => {
  const stream = (records: DynamoDBRecord[]): DynamoDBStreamEvent => ({ Records: records });

  test("publishes in order and skips records nobody follows", async () => {
    const sent: string[] = [];
    const out = await processStream(
      stream([
        rec({ pk: "RES#a", sk: "RES", status: "HELD" }),
        rec({ pk: "AUDIT#d", sk: "x" }),
        rec({ pk: "RES#b", sk: "RES", status: "HELD" }),
      ]),
      async (channel, events) => void sent.push(`${channel}:${events[0]!.id}`),
    );
    expect(out.batchItemFailures).toEqual([]);
    expect(sent).toEqual(["/village/reservations:a", "/village/reservations:b"]);
  });

  test("a failed publish reports that record so Lambda retries from it; later records are not skipped silently", async () => {
    const sent: string[] = [];
    const records = [rec({ pk: "RES#a", sk: "RES" }), rec({ pk: "RES#b", sk: "RES" }), rec({ pk: "RES#c", sk: "RES" })];
    const out = await processStream(stream(records), async (_c, events) => {
      if (events[0]!.id === "b") throw new Error("503");
      sent.push(events[0]!.id);
    });
    expect(sent).toEqual(["a"]);
    expect(out.batchItemFailures).toEqual([{ itemIdentifier: records[1]!.dynamodb!.SequenceNumber! }]);
  });
});

describe("AppSync Events publisher", () => {
  const signer = new SignatureV4({
    credentials: { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "secret-example" },
    region: "ap-south-1",
    service: "appsync",
    sha256: Hash.bind(null, "sha256"),
  });

  test("signs each request for appsync and sends at most 5 events per request", async () => {
    const calls: { url: string; headers: Record<string, string>; body: { channel: string; events: string[] } }[] = [];
    const fetchStub = (async (url: string, init: RequestInit) => {
      calls.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(init.body as string) });
      return new Response(JSON.stringify({ successful: [], failed: [] }), { status: 200 });
    }) as typeof fetch;
    const publish = appSyncPublisher("abc.appsync-api.ap-south-1.amazonaws.com", "ap-south-1", fetchStub, signer);
    const events = Array.from({ length: 7 }, (_, i) => ({
      type: "reservation.updated" as const,
      id: `r${i}`,
      at: "t",
      data: {},
    }));
    await publish("/village/reservations", events);
    expect(calls.map((c) => c.body.events.length)).toEqual([5, 2]);
    expect(calls[0]!.url).toBe("https://abc.appsync-api.ap-south-1.amazonaws.com/event");
    expect(calls[0]!.body.channel).toBe("/village/reservations");
    expect(calls[0]!.headers.authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/\d{8}\/ap-south-1\/appsync\/aws4_request, SignedHeaders=.*host.*, Signature=[0-9a-f]{64}$/,
    );
    expect(JSON.parse(calls[0]!.body.events[0]!)).toMatchObject({ id: "r0" });
  });

  test("HTTP errors and per-event rejections are failures, not silent successes", async () => {
    const status500 = (async () => new Response("no", { status: 500 })) as unknown as typeof fetch;
    const rejected = (async () =>
      new Response(JSON.stringify({ failed: [{ identifier: "x", code: 400 }] }), {
        status: 200,
      })) as unknown as typeof fetch;
    const ev = [{ type: "centre.updated" as const, id: "c", at: "t", data: {} }];
    const e1 = await appSyncPublisher(
      "h",
      "ap-south-1",
      status500,
      signer,
    )("/village/centres", ev).catch((e: Error) => e);
    expect(e1?.message).toContain("500");
    const e2 = await appSyncPublisher(
      "h",
      "ap-south-1",
      rejected,
      signer,
    )("/village/centres", ev).catch((e: Error) => e);
    expect(e2?.message).toContain("rejected 1");
  });
});
