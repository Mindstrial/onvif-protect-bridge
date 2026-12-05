export type VideoEncoding = "H264" | "MPEG4" | "JPEG";
export type H264Profile = "Baseline" | "Main" | "Extended" | "High";
export type AudioEncoding = "AAC" | "G711" | "G726";

export interface VideoMetadata {
  encoding: VideoEncoding;
  width: number;
  height: number;
  frameRate: number;
  bitrate: number;
  h264Profile?: H264Profile;
}

export interface AudioMetadata {
  encoding: AudioEncoding;
  sampleRate: number;
  bitrate: number;
  channels: number;
}

export interface StreamMetadata {
  video: Partial<VideoMetadata> & { unsupportedEncoding?: true; unsupportedProfile?: true };
  audio?: Partial<AudioMetadata> & { unsupportedEncoding?: true };
}

export interface MetadataProbeConfig {
  enabled: boolean;
  readinessTimeoutMs: number;
  timeoutMs: number;
  retryIntervalMs: number;
  refreshIntervalMs: number;
}

export const metadataProbeDefaults: Readonly<MetadataProbeConfig> = {
  enabled: true,
  readinessTimeoutMs: 30000,
  timeoutMs: 8000,
  retryIntervalMs: 10000,
  refreshIntervalMs: 300000,
};

export type MetadataReadiness = "pending" | "ready" | "timed-out" | "disabled";

export function positiveInt(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= 2147483647;
}
