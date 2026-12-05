import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadCamera, loadCameraFromEnv } from "../src/config/CameraLoader";

const original = { ...process.env };

beforeEach(() => {
  process.env.CAMERA_ID = "cam1";
  process.env.CAMERA_NAME = "Patio";
  process.env.CAMERA_RTSP_URL = "rtsp://example.local:554/stream";
  delete process.env.CAMERA_UUID;
  for (const key of Object.keys(process.env)) {
    if (key.startsWith("CAMERA_AUDIO_")) delete process.env[key];
  }
});

afterEach(() => {
  process.env = { ...original };
});

describe("loadCameraFromEnv", () => {
  it("derives a stable uuid from CAMERA_ID across loads", () => {
    const a = loadCameraFromEnv();
    const b = loadCameraFromEnv();

    expect(a.deviceUuid).toBe(b.deviceUuid);
  });

  it("honours CAMERA_UUID when set", () => {
    process.env.CAMERA_UUID = "6ba7b810-9dad-11d1-80b4-00c04fd430c8";

    expect(loadCameraFromEnv().deviceUuid).toBe(
      "6ba7b810-9dad-11d1-80b4-00c04fd430c8"
    );
  });

  it("only advertises audio when enabled and supplies AAC defaults", () => {
    const videoOnly = loadCameraFromEnv();
    expect(videoOnly.audio).toBeUndefined();

    process.env.CAMERA_AUDIO_ENABLED = "true";
    const withAudio = loadCameraFromEnv();
    expect(withAudio.audio).toEqual({ encoding: "AAC", sampleRate: 16000, bitrate: 32, channels: 1 });
    expect(withAudio.deviceUuid).toBe(videoOnly.deviceUuid);
    expect(withAudio.profileToken).toBe(videoOnly.profileToken);
  });

  it("rejects malformed metadata when audio is enabled", () => {
    process.env.CAMERA_AUDIO_ENABLED = "true";
    process.env.CAMERA_AUDIO_SAMPLE_RATE = "16000Hz";
    expect(() => loadCameraFromEnv()).toThrow("Audio sample rate");

    process.env.CAMERA_AUDIO_ENABLED = "false";
    expect(loadCameraFromEnv().audio).toBeUndefined();
  });
});

it("loads YAML audio settings and gives environment settings precedence", () => {
  const dir = mkdtempSync(join(tmpdir(), "bridge-camera-"));
  const path = join(dir, "camera.yml");
  try {
    delete process.env.CAMERA_ID;
    delete process.env.CAMERA_NAME;
    delete process.env.CAMERA_RTSP_URL;
    writeFileSync(path, `id: cam2
name: Front Garden
rtspUrl: rtsp://example.local:554/stream
audio:
  enabled: true
  encoding: AAC
  sampleRate: 48000
  bitrate: 64
  channels: 2
`);
    process.env.CAMERA_AUDIO_BITRATE = "96";
    const camera = loadCamera(path);
    expect(camera.id).toBe("cam2");
    expect(camera.audio).toEqual({ encoding: "AAC", sampleRate: 48000, bitrate: 96, channels: 2 });

    process.env.CAMERA_AUDIO_ENABLED = "false";
    expect(loadCamera(path).audio).toBeUndefined();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
