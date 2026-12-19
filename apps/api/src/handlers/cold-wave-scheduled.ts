import { PublishCommand, SNSClient } from "@aws-sdk/client-sns";

import { COLD_WAVE_LOCK, runColdWave } from "../cold-wave/run";
import { loadConfig } from "../config";
import { log } from "../log";
import { documentClient, dynamoForecastStore, dynamoNeedRepo, dynamoRunLog, dynamoShelterRepo } from "../store/dynamo";
import { withLock } from "../store/lease-lock";
import { loadPolicy } from "../store/policy";

import type { AlertSink } from "../store/types";
import type { Context } from "aws-lambda";

/** Stop starting new work this long before the Lambda timeout, so the run can record its outcome. */
const FINISH_RESERVE_MS = 20_000;

/**
 * EventBridge Scheduler target, invoked hourly (asynchronously, so Lambda
 * retries a failed invocation twice). The run holds the `cold-wave-demand`
 * lease: a second concurrent delivery finds it busy and exits without work.
 * An hour that already SUCCEEDED is a no-op; a PARTIAL or FAILED hour runs
 * again. Pass { "force": true } for a manual rerun of a succeeded hour.
 */
export async function handler(event: { force?: boolean } = {}, context?: Pick<Context, "getRemainingTimeInMillis">) {
  const config = loadConfig();
  const doc = documentClient();
  const sns = config.alertTopicArn ? new SNSClient({}) : null;
  const alerts: AlertSink | null = sns
    ? {
        publish: async (subject, message) => {
          await sns.send(new PublishCommand({ TopicArn: config.alertTopicArn!, Subject: subject, Message: message }));
        },
      }
    : null;
  const remaining = () => context?.getRemainingTimeInMillis() ?? Number.POSITIVE_INFINITY;

  const result = await withLock(
    doc,
    config.tableName,
    COLD_WAVE_LOCK,
    async (lease) =>
      runColdWave(
        {
          policy: await loadPolicy(doc, config.tableName),
          shelters: dynamoShelterRepo(doc, config.tableName),
          needs: dynamoNeedRepo(doc, config.tableName),
          forecasts: dynamoForecastStore(doc, config.tableName),
          runs: dynamoRunLog(doc, config.tableName),
          alerts,
          fetch: (url, init) => fetch(url, init),
          timeoutMs: config.openMeteoTimeoutMs,
          reuseMinutes: config.forecastReuseMinutes,
        },
        Date.now(),
        {
          force: event.force === true,
          control: {
            canContinue: () => lease.held() && remaining() > FINISH_RESERVE_MS,
            guard: () => lease.condition(),
          },
        },
      ),
    // 60 s lease renewed every 20 s; a crashed run frees the lock within a minute.
    { leaseMs: 60_000, retries: 0 },
  );
  if (!result.ok) {
    log.info("cold_wave.busy", { lock: COLD_WAVE_LOCK });
    return { skippedRun: true, reason: "another run holds the lease" };
  }
  return result.value;
}
