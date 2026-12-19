import { errorMessage, errorName, log } from "../log";
import { CHANNEL, eventFromRecord } from "../realtime/events";
import { appSyncPublisher, type PublishFn } from "../realtime/publisher";

import type { DynamoDBBatchResponse, DynamoDBStreamEvent } from "aws-lambda";

/**
 * DynamoDB stream → AppSync Events.
 *
 * Records are published in stream order. On the first failure the handler
 * reports that record (and so everything after it) as failed: Lambda retries
 * from there (ReportBatchItemFailures), bisecting the batch, and after the
 * configured retries sends the batch's details to the dead-letter queue
 * (infra/realtime.tf). Nothing is silently dropped, and an event can repeat
 * after a retry, so clients treat events as idempotent "changed" hints.
 */
export async function processStream(event: DynamoDBStreamEvent, publish: PublishFn): Promise<DynamoDBBatchResponse> {
  let published = 0;
  for (const record of event.Records) {
    const ev = eventFromRecord(record);
    if (!ev) continue;
    try {
      await publish(CHANNEL[ev.type], [ev]);
      published++;
    } catch (err) {
      log.error("events.publish_failed", {
        type: ev.type,
        id: ev.id,
        sequence: record.dynamodb?.SequenceNumber,
        error: errorName(err),
        message: errorMessage(err),
      });
      return { batchItemFailures: [{ itemIdentifier: record.dynamodb?.SequenceNumber ?? "" }] };
    }
  }
  log.info("events.batch_published", { records: event.Records.length, published });
  return { batchItemFailures: [] };
}

let publisher: PublishFn | null = null;

export async function handler(event: DynamoDBStreamEvent): Promise<DynamoDBBatchResponse> {
  const host = process.env.EVENTS_HTTP_HOST?.trim();
  if (!host) throw new Error("EVENTS_HTTP_HOST is not set");
  publisher ??= appSyncPublisher(host, process.env.AWS_REGION ?? "ap-south-1");
  return processStream(event, publisher);
}
