import crypto from "crypto";

type AudioEncoding = "AAC" | "G711" | "G726";

export interface CameraAudioConfig {
  enabled: boolean;
  encoding?: string;
  sampleRate?: number;
  bitrate?: number;
  channels?: number;
}

interface CameraAudio {
  encoding: AudioEncoding;
  sampleRate: number;
  bitrate: number;
  channels: number;
}

export interface CameraConfig {
  id: string;
  name: string;
  port: number;
  rtspUrl: string;
  ip?: string;
  uuid?: string;
  audio?: CameraAudioConfig;
}

function resolveAudio(config?: CameraAudioConfig): CameraAudio | undefined {
  if (!config?.enabled) return undefined;

  const encoding = (config.encoding ?? "AAC").trim().toUpperCase();
  if (encoding !== "AAC" && encoding !== "G711" && encoding !== "G726") {
    throw new Error("Audio encoding must be AAC, G711, or G726");
  }

  const { sampleRate = 16000, bitrate = 32, channels = 1 } = config;
  const sampleRateKhz = sampleRate / 1000;
  if (!Number.isInteger(sampleRateKhz) || sampleRateKhz < 1 || sampleRateKhz > 2147483647) {
    throw new Error("Audio sample rate must be a positive whole number of kHz expressed in Hz");
  }
  if (!Number.isInteger(bitrate) || bitrate < 1 || bitrate > 2147483647) {
    throw new Error("Audio bitrate must be a positive 32-bit integer in kbps");
  }
  if (channels !== 1 && channels !== 2) {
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
  readonly audio: Readonly<CameraAudio> | undefined;

  constructor(config: CameraConfig) {
    this.id = config.id;
    this.name = config.name;
    this.port = config.port;
    this.rtspUrl = config.rtspUrl;
    this.ip = config.ip;
    this.deviceUuid = config.uuid ?? uuidV5(config.id, UUID_NAMESPACE);
    this.audio = resolveAudio(config.audio);

    console.log(`Camera initialized: ${this.name} (${this.ip ?? "shared IP"}:${this.port}, UUID: ${this.deviceUuid})`);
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
