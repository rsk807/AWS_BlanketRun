/**
 * Describes where the village data currently comes from. The demonstration
 * dataset (`initial-village.ts`) runs entirely in the browser: signed-out
 * visitors see it, and so does a build without sign-in. Signed in, the data
 * comes from the API (lib/use-data-source.ts). Screens read this descriptor
 * so they never present illustrative values as live operations.
 */
export interface DataSourceDescriptor {
  kind: "sample" | "live";
  label: string;
  detail: string;
}

export const DATA_SOURCE: DataSourceDescriptor = {
  kind: "sample",
  label: "Interactive demonstration",
  detail:
    "Illustrative centres, shelters, volunteers and deliveries that run in your browser. None of them are real people, places or deliveries. Sign in to work with live operations.",
};
