/** Defaults per S3-compatible service, used by the options page. */
export interface S3Preset {
  id: "aws" | "r2" | "b2" | "minio" | "custom";
  label: string;
  /** {region} and {account} are filled from the form. */
  endpoint: string;
  defaultRegion: string;
  pathStyle: boolean;
  /** Short hint shown next to the endpoint field. */
  hint: string;
}

export const S3_PRESETS: readonly S3Preset[] = [
  {
    id: "aws",
    label: "Amazon S3",
    endpoint: "https://s3.{region}.amazonaws.com",
    defaultRegion: "eu-central-1",
    pathStyle: false,
    hint: "Region must match the bucket's region.",
  },
  {
    id: "r2",
    label: "Cloudflare R2",
    endpoint: "https://{account}.r2.cloudflarestorage.com",
    defaultRegion: "auto",
    pathStyle: true,
    hint: "Use an R2 API token's S3 access key, not your Cloudflare API key. Region is always auto.",
  },
  {
    id: "b2",
    label: "Backblaze B2",
    endpoint: "https://s3.{region}.backblazeb2.com",
    defaultRegion: "eu-central-003",
    pathStyle: true,
    hint: "Region is the part of the bucket's S3 endpoint after s3., e.g. eu-central-003.",
  },
  {
    id: "minio",
    label: "MinIO / self-hosted",
    endpoint: "http://127.0.0.1:9000",
    defaultRegion: "us-east-1",
    pathStyle: true,
    hint: "Any S3-compatible server. Plain http is fine for localhost only.",
  },
  {
    id: "custom",
    label: "Other S3-compatible",
    endpoint: "https://",
    defaultRegion: "us-east-1",
    pathStyle: true,
    hint: "Wasabi, Hetzner, Scaleway, DigitalOcean Spaces and others work with their S3 endpoint.",
  },
];

export function presetEndpoint(preset: S3Preset, values: { region: string; account?: string }): string {
  return preset.endpoint.replace("{region}", values.region).replace("{account}", values.account ?? "");
}

/**
 * A CORS rule for the bucket. With the host permission granted, Chrome and
 * Firefox let extension pages and the background worker skip CORS, so most
 * setups never need this; it is for browsers or services that still enforce it.
 */
export function corsRule(extensionOrigin: string): object {
  return [
    {
      AllowedOrigins: [extensionOrigin],
      AllowedMethods: ["GET", "PUT", "HEAD", "DELETE"],
      AllowedHeaders: ["*"],
      ExposeHeaders: ["ETag"],
      MaxAgeSeconds: 3600,
    },
  ];
}
