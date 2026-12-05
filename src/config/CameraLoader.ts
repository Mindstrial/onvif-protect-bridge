import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { Camera } from "../domain/Camera";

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

function audioNumber(envKey: string, value: unknown, yamlKey: string): number | undefined {
  const env = process.env[envKey];
  return env === undefined ? yamlNumber(value, yamlKey) : Number(env);
}

function loadAudio(value: unknown) {
  const settings = value === undefined ? {} : mapping(value, "audio");
  const enabled = process.env.CAMERA_AUDIO_ENABLED?.trim().toLowerCase() ?? settings.enabled;
  if (enabled === undefined || enabled === false || enabled === "false") return undefined;
  if (enabled !== true && enabled !== "true") {
    throw new Error("CAMERA_AUDIO_ENABLED or audio.enabled must be true or false");
  }

  return {
    enabled: true,
    encoding: process.env.CAMERA_AUDIO_ENCODING ?? yamlString(settings.encoding, "audio.encoding"),
    sampleRate: audioNumber("CAMERA_AUDIO_SAMPLE_RATE", settings.sampleRate, "audio.sampleRate"),
    bitrate: audioNumber("CAMERA_AUDIO_BITRATE", settings.bitrate, "audio.bitrate"),
    channels: audioNumber("CAMERA_AUDIO_CHANNELS", settings.channels, "audio.channels"),
  };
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
  });
}

export function loadCameraFromEnv(): Camera {
  return loadCamera();
}
