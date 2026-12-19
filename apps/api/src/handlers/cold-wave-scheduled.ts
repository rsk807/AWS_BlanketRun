import { PublishCommand, SNSClient } from "@aws-sdk/client-sns";

import { runColdWave } from "../cold-wave/run";
import { loadConfig } from "../config";
import { documentClient, dynamoForecastStore, dynamoNeedRepo, dynamoRunLock, dynamoShelterRepo } from "../store/dynamo";
import { loadPolicy } from "../store/policy";

import type { AlertSink } from "../store/types";

/**
 * EventBridge Scheduler target, invoked hourly. The scheduler may deliver an
 * event more than once; the run marker makes repeats no-ops. Pass
 * { "force": true } in the payload for a manual rerun.
 */
export async function handler(event: { force?: boolean } = {}) {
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

  return runColdWave(
    {
      policy: await loadPolicy(doc, config.tableName),
      shelters: dynamoShelterRepo(doc, config.tableName),
      needs: dynamoNeedRepo(doc, config.tableName),
      forecasts: dynamoForecastStore(doc, config.tableName),
      lock: dynamoRunLock(doc, config.tableName),
      alerts,
      fetch: (url, init) => fetch(url, init),
      timeoutMs: config.openMeteoTimeoutMs,
      reuseMinutes: config.forecastReuseMinutes,
    },
    Date.now(),
    { force: event.force === true },
  );
}
