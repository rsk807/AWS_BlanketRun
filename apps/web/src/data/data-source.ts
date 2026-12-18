/**
 * Describes where the village data currently comes from.
 *
 * Phase 1 ships with a static sample dataset (`initial-village.ts`). No AWS
 * backend (API Gateway, Lambda, DynamoDB) is connected yet. UI surfaces read
 * this descriptor so they never present sample values as live data. When the
 * backend is integrated, replace this with the real source and its sync state.
 */
export interface DataSourceDescriptor {
  kind: "sample" | "live";
  label: string;
  detail: string;
}

export const DATA_SOURCE: DataSourceDescriptor = {
  kind: "sample",
  label: "Sample data",
  detail: "Preview dataset. AWS backend not connected yet.",
};
