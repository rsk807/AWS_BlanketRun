import { GetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import { DEFAULT_DEMAND_POLICY, validatePolicy, type DemandPolicy } from "@blanketrun/domain";

import type { Doc } from "./dynamo";

/**
 * The demand policy (temperature bands, per-person quantities, urgency and
 * cold-wave thresholds) is one item a platform admin can change. The hourly
 * run and on-demand recalculation both read it here.
 */
export const POLICY_KEY = { pk: "CONFIG#demand-policy", sk: "CURRENT" };

/** The stored policy if it is valid, else the default (a bad item never stops the engine). */
export async function loadPolicy(doc: Doc, table: string): Promise<DemandPolicy> {
  const res = await doc.send(new GetCommand({ TableName: table, Key: POLICY_KEY }));
  const stored = res.Item?.policy as DemandPolicy | undefined;
  return stored && validatePolicy(stored).length === 0 ? stored : DEFAULT_DEMAND_POLICY;
}

export async function savePolicy(doc: Doc, table: string, policy: DemandPolicy, by: string, at: string) {
  await doc.send(new PutCommand({ TableName: table, Item: { ...POLICY_KEY, policy, updatedBy: by, updatedAt: at } }));
}
