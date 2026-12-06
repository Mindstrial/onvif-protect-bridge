import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { Camera } from "../domain/Camera";
import type { VideoMetadata } from "../domain/StreamMetadata";

function mapping(value: unknown, key: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`${key} must be a YAML mapping`);
  }
  return value as Record<string, unknown>;
}

function yamlString(value: unknown, key: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`${key} must be a non-empty string`);
  }
  return value;
}

function yamlNumber(value: unknown, key: string): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "number") throw new Error(`${key} must be a number`);
  return value;
}

function cameraString(envKey: string, value: unknown, yamlKey: string): string {
  const result = process.env[envKey] ?? yamlString(value, yamlKey);
  if (!result) throw new Error(`Missing required camera setting: ${envKey} or ${yamlKey}`);
  return result;
}

function settingNumber(envKey: string, value: unknown, yamlKey: string): number | undefined {
  const env = process.env[envKey];
  return env === undefined ? yamlNumber(value, yamlKey) : Number(env);
}

function settingBoolean(envKey: string, value: unknown, yamlKey: string, fallback: boolean): boolean {
  const setting = process.env[envKey]?.trim().toLowerCase() ?? value;
  if (setting === undefined) return fallback;
  if (setting === true || setting === "true") return true;
  if (setting === false || setting === "false") return false;
  throw new Error(`${envKey} or ${yamlKey} must be true or false`);
}

function loadAudio(value: unknown) {
  const settings = value === undefined ? {} : mapping(value, "audio");
  if (!settingBoolean("CAMERA_AUDIO_ENABLED", settings.enabled, "audio.enabled", false)) return undefined;

  return {
    enabled: true,
    encoding: process.env.CAMERA_AUDIO_ENCODING ?? yamlString(settings.encoding, "audio.encoding"),
    sampleRate: settingNumber("CAMERA_AUDIO_SAMPLE_RATE", settings.sampleRate, "audio.sampleRate"),
    bitrate: settingNumber("CAMERA_AUDIO_BITRATE", settings.bitrate, "audio.bitrate"),
    channels: settingNumber("CAMERA_AUDIO_CHANNELS", settings.channels, "audio.channels"),
  };
}

function loadVideo(value: unknown): Partial<VideoMetadata> {
  const settings = value === undefined ? {} : mapping(value, "video");
  const encoding = (process.env.CAMERA_VIDEO_ENCODING ?? yamlString(settings.encoding, "video.encoding"))
    ?.trim().toUpperCase();
  if (encoding !== undefined && encoding !== "H264" && encoding !== "MPEG4" && encoding !== "JPEG") {
    throw new Error("Video encoding must be H264, MPEG4, or JPEG");
  }
  const profile = (process.env.CAMERA_VIDEO_H264_PROFILE ?? yamlString(settings.h264Profile, "video.h264Profile"))
    ?.trim().toLowerCase();
  const h264Profile = (["Baseline", "Main", "Extended", "High"] as const)
    .find((candidate) => candidate.toLowerCase() === profile);
  if (profile !== undefined && !h264Profile) {
    throw new Error("Video H264 profile must be Baseline, Main, Extended, or High");
  }
  return {
    encoding,
    h264Profile,
    width: settingNumber("CAMERA_VIDEO_WIDTH", settings.width, "video.width"),
    height: settingNumber("CAMERA_VIDEO_HEIGHT", settings.height, "video.height"),
    frameRate: settingNumber("CAMERA_VIDEO_FRAME_RATE", settings.frameRate, "video.frameRate"),
    bitrate: settingNumber("CAMERA_VIDEO_BITRATE", settings.bitrate, "video.bitrate"),
  };
}

function loadMetadata(value: unknown) {
  const settings = value === undefined ? {} : mapping(value, "metadata");
  return {
    enabled: settingBoolean("CAMERA_METADATA_ENABLED", settings.enabled, "metadata.enabled", true),
    readinessTimeoutMs: settingNumber("CAMERA_METADATA_READINESS_TIMEOUT_MS", settings.readinessTimeoutMs, "metadata.readinessTimeoutMs"),
    timeoutMs: settingNumber("CAMERA_METADATA_TIMEOUT_MS", settings.timeoutMs, "metadata.timeoutMs"),
    retryIntervalMs: settingNumber("CAMERA_METADATA_RETRY_INTERVAL_MS", settings.retryIntervalMs, "metadata.retryIntervalMs"),
    refreshIntervalMs: settingNumber("CAMERA_METADATA_REFRESH_INTERVAL_MS", settings.refreshIntervalMs, "metadata.refreshIntervalMs"),
  };
}

function loadSource(value: unknown) {
  const settings = value === undefined ? {} : mapping(value, "source");
  const mode = (process.env.CAMERA_SOURCE_MODE ?? yamlString(settings.mode, "source.mode") ?? "native")
    .trim().toLowerCase();
  if (mode !== "native" && mode !== "ffmpeg") {
    throw new Error("CAMERA_SOURCE_MODE or source.mode must be native or ffmpeg");
  }
  const timestampMode = (process.env.CAMERA_TIMESTAMP_MODE ??
    yamlString(settings.timestampMode, "source.timestampMode") ?? "source").trim().toLowerCase();
  if (timestampMode !== "source" && timestampMode !== "wallclock") {
    throw new Error("CAMERA_TIMESTAMP_MODE or source.timestampMode must be source or wallclock");
  }
  return {
    mode,
    timestampMode,
    includeAudio: settingBoolean("CAMERA_FFMPEG_AUDIO_ENABLED", settings.includeAudio, "source.includeAudio", true),
  } as const;
}

export function loadCamera(configPath?: string): Camera {
  const settings = configPath
    ? mapping(parse(readFileSync(configPath, "utf8")), configPath)
    : {};
  const port = process.env.CAMERA_PORT;
  return new Camera({
    id: cameraString("CAMERA_ID", settings.id, "id"),
    name: cameraString("CAMERA_NAME", settings.name, "name"),
    rtspUrl: cameraString("CAMERA_RTSP_URL", settings.rtspUrl, "rtspUrl"),
    port: port === undefined ? (yamlNumber(settings.port, "port") ?? 8080) : parseInt(port),
    uuid: process.env.CAMERA_UUID ?? yamlString(settings.uuid, "uuid"),
    ip: yamlString(settings.ip, "ip"),
    audio: loadAudio(settings.audio),
    source: loadSource(settings.source),
    video: loadVideo(settings.video),
    metadata: loadMetadata(settings.metadata),
  });
}

export function loadCameraFromEnv(): Camera {
  return loadCamera();
}
