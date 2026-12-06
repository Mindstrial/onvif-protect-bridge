import crypto from "crypto";

import {
  metadataProbeDefaults, positiveInt,
  type AudioMetadata, type MetadataProbeConfig, type MetadataReadiness, type StreamMetadata, type VideoMetadata,
} from "./StreamMetadata";

export interface CameraAudioConfig {
  enabled: boolean;
  encoding?: string;
  sampleRate?: number;
  bitrate?: number;
  channels?: number;
}

export interface CameraSourceConfig {
  mode: "native" | "ffmpeg";
  timestampMode: "source" | "wallclock";
  includeAudio: boolean;
}

export interface CameraConfig {
  id: string;
  name: string;
  port: number;
  rtspUrl: string;
  ip?: string;
  uuid?: string;
  audio?: CameraAudioConfig;
  source?: Partial<CameraSourceConfig>;
  video?: Partial<VideoMetadata>;
  metadata?: Partial<MetadataProbeConfig>;
}

function audioOverrides(config?: CameraAudioConfig): Partial<AudioMetadata> | undefined {
  if (!config?.enabled) return undefined;

  const encoding = config.encoding?.trim().toUpperCase();
  if (encoding !== undefined && encoding !== "AAC" && encoding !== "G711" && encoding !== "G726") {
    throw new Error("Audio encoding must be AAC, G711, or G726");
  }

  const { sampleRate, bitrate, channels } = config;
  if (sampleRate !== undefined && !positiveInt(sampleRate / 1000)) {
    throw new Error("Audio sample rate must be a positive whole number of kHz expressed in Hz");
  }
  if (bitrate !== undefined && !positiveInt(bitrate)) {
    throw new Error("Audio bitrate must be a positive 32-bit integer in kbps");
  }
  if (channels !== undefined && channels !== 1 && channels !== 2) {
    throw new Error("Audio channels must be 1 (mono) or 2 (stereo)");
  }
  return { encoding, sampleRate, bitrate, channels };
}

// Fixed namespace for this project. Never change it — the device UUIDs derived
// from it are the identity Protect uses to recognise an already-adopted camera.
const UUID_NAMESPACE = "a1f4c2e0-6b3d-4f8a-9c17-2d5e8b0a7f31";

/**
 * RFC 4122 v5 (SHA-1, name-based) UUID.
 *
 * Deterministic: the same name always yields the same UUID, so a camera keeps
 * its ONVIF identity across container restarts, redeploys and image updates.
 */
function uuidV5(name: string, namespace: string): string {
  const namespaceBytes = Buffer.from(namespace.replace(/-/g, ""), "hex");
  const hash = crypto
    .createHash("sha1")
    .update(namespaceBytes)
    .update(name, "utf8")
    .digest();

  const bytes = hash.subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50; // version 5
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC 4122 variant

  const hex = bytes.toString("hex");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32),
  ].join("-");
}

export class Camera {
  readonly id: string;
  readonly name: string;
  readonly port: number;
  readonly rtspUrl: string;
  readonly ip: string | undefined;
  readonly deviceUuid: string;
  readonly metadataProbe: Readonly<MetadataProbeConfig>;
  readonly source: Readonly<CameraSourceConfig>;
  private readonly audioConfig: Partial<AudioMetadata> | undefined;
  private readonly videoConfig: Partial<VideoMetadata>;
  private detected?: StreamMetadata;
  private metadataTimedOut = false;

  constructor(config: CameraConfig) {
    this.id = config.id;
    this.name = config.name;
    this.port = config.port;
    this.rtspUrl = config.rtspUrl;
    this.ip = config.ip;
    this.deviceUuid = config.uuid ?? uuidV5(config.id, UUID_NAMESPACE);
    this.source = {
      mode: config.source?.mode ?? "native",
      timestampMode: config.source?.timestampMode ?? "source",
      includeAudio: config.source?.includeAudio ?? true,
    };
    if (this.source.mode === "native" &&
        (this.source.timestampMode !== "source" || !this.source.includeAudio)) {
      throw new Error("Wallclock timestamps and stream audio exclusion require CAMERA_SOURCE_MODE=ffmpeg");
    }
    if (this.source.mode === "ffmpeg") {
      // Use one literal path in MediaMTX, FFmpeg and ONVIF.
      if (!/^[\w.-][\w./-]*$/.test(this.id) ||
          this.id.split("/").some((part) => !part || part === "." || part === "..") ||
          this.id === "all" || this.id === "all_others") {
        throw new Error("FFmpeg mode requires a literal MediaMTX CAMERA_ID path");
      }
      if (/[\x00-\x20\x7f]/.test(this.rtspUrl) ||
          !URL.canParse(this.rtspUrl) || !/^rtsps?:\/\//i.test(this.rtspUrl) ||
          !new URL(this.rtspUrl).hostname) {
        throw new Error("FFmpeg mode requires an RTSP or RTSPS CAMERA_RTSP_URL");
      }
    }
    const audio = audioOverrides(config.audio);
    this.audioConfig = this.source.includeAudio ? audio : undefined;
    this.videoConfig = { ...config.video };
    for (const key of ["width", "height", "frameRate", "bitrate"] as const) {
      const value = this.videoConfig[key];
      if (value !== undefined && !positiveInt(value)) {
        throw new Error(`Video ${key} must be a positive 32-bit integer`);
      }
    }
    this.metadataProbe = {
      enabled: config.metadata?.enabled ?? metadataProbeDefaults.enabled,
      readinessTimeoutMs: config.metadata?.readinessTimeoutMs ?? metadataProbeDefaults.readinessTimeoutMs,
      timeoutMs: config.metadata?.timeoutMs ?? metadataProbeDefaults.timeoutMs,
      retryIntervalMs: config.metadata?.retryIntervalMs ?? metadataProbeDefaults.retryIntervalMs,
      refreshIntervalMs: config.metadata?.refreshIntervalMs ?? metadataProbeDefaults.refreshIntervalMs,
    };
    for (const key of ["readinessTimeoutMs", "timeoutMs", "retryIntervalMs", "refreshIntervalMs"] as const) {
      if (!positiveInt(this.metadataProbe[key])) {
        throw new Error(`Metadata ${key} must be a positive 32-bit integer in milliseconds`);
      }
    }

    console.log(`Camera initialized: ${this.name} (${this.ip ?? "shared IP"}:${this.port}, UUID: ${this.deviceUuid})`);
  }

  updateStreamMetadata(metadata: StreamMetadata): void {
    this.detected = metadata;
  }

  markMetadataTimedOut(): void {
    this.metadataTimedOut = true;
  }

  get metadataReadiness(): MetadataReadiness {
    if (!this.metadataProbe.enabled) return "disabled";
    if (this.detected) return "ready";
    return this.metadataTimedOut ? "timed-out" : "pending";
  }

  get discoverable(): boolean {
    return this.metadataReadiness !== "pending";
  }

  get video(): Omit<VideoMetadata, "encoding"> & { encoding?: VideoMetadata["encoding"] } {
    const detected = this.detected?.video;
    return {
      encoding: detected?.unsupportedEncoding ? undefined : this.videoConfig.encoding ?? detected?.encoding ?? "H264",
      width: this.videoConfig.width ?? detected?.width ?? 704,
      height: this.videoConfig.height ?? detected?.height ?? 576,
      frameRate: this.videoConfig.frameRate ?? detected?.frameRate ?? 25,
      bitrate: this.videoConfig.bitrate ?? detected?.bitrate ?? 2048,
      h264Profile: this.videoConfig.h264Profile ?? detected?.h264Profile ??
        (detected?.unsupportedProfile ? undefined : "Baseline"),
    };
  }

  get audio(): Readonly<AudioMetadata> | undefined {
    const config = this.audioConfig;
    const detected = this.detected?.audio;
    if (!config || (this.detected && !detected) || detected?.unsupportedEncoding) return undefined;

    return {
      encoding: config.encoding ?? detected?.encoding ?? "AAC",
      sampleRate: config.sampleRate ?? detected?.sampleRate ?? 16000,
      bitrate: config.bitrate ?? detected?.bitrate ?? 32,
      channels: config.channels ?? detected?.channels ?? 1,
    };
  }

  get videoSourceToken() {
    return `vs_${this.id}`;
  }

  get profileToken() {
    return `profile_${this.id}`;
  }

  get audioSourceToken() {
    return `as_${this.id}`;
  }

  // Returns the MediaMTX restream URL that Protect connects to
  rtspUri(host: string, rtspPort: number) {
    return `rtsp://${host}:${rtspPort}/${this.id}`;
  }
}
