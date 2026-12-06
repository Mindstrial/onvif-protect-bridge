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
    if (/^CAMERA_(AUDIO|VIDEO|METADATA|SOURCE|TIMESTAMP|FFMPEG)_/.test(key)) delete process.env[key];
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
    expect(videoOnly.video).toEqual({ encoding: "H264", width: 704, height: 576, frameRate: 25, bitrate: 2048, h264Profile: "Baseline" });
    expect(videoOnly.metadataProbe).toEqual({
      enabled: true, readinessTimeoutMs: 30000, timeoutMs: 8000, retryIntervalMs: 10000, refreshIntervalMs: 300000,
    });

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

  it("validates source mode, timestamp mode and the FFmpeg-only audio switch", () => {
    process.env.CAMERA_SOURCE_MODE = "invalid";
    expect(() => loadCameraFromEnv()).toThrow("must be native or ffmpeg");
    delete process.env.CAMERA_SOURCE_MODE;
    process.env.CAMERA_TIMESTAMP_MODE = "invalid";
    expect(() => loadCameraFromEnv()).toThrow("must be source or wallclock");
    process.env.CAMERA_TIMESTAMP_MODE = "wallclock";
    expect(() => loadCameraFromEnv()).toThrow("require CAMERA_SOURCE_MODE=ffmpeg");
    process.env.CAMERA_TIMESTAMP_MODE = "source";
    process.env.CAMERA_FFMPEG_AUDIO_ENABLED = "false";
    expect(() => loadCameraFromEnv()).toThrow("require CAMERA_SOURCE_MODE=ffmpeg");
    process.env.CAMERA_SOURCE_MODE = "ffmpeg";
    expect(loadCameraFromEnv().source).toEqual({ mode: "ffmpeg", timestampMode: "source", includeAudio: false });
    process.env.CAMERA_RTSP_URL = "http://secret-user:secret-password@example.local";
    expect(() => loadCameraFromEnv()).toThrow(/^FFmpeg mode requires an RTSP or RTSPS CAMERA_RTSP_URL$/);
  });

  it("rejects invalid overrides and probe timing", () => {
    process.env.CAMERA_VIDEO_FRAME_RATE = "20fps";
    expect(() => loadCameraFromEnv()).toThrow("Video frameRate");
    delete process.env.CAMERA_VIDEO_FRAME_RATE;
    process.env.CAMERA_METADATA_READINESS_TIMEOUT_MS = "0";
    expect(() => loadCameraFromEnv()).toThrow("Metadata readinessTimeoutMs");
    delete process.env.CAMERA_METADATA_READINESS_TIMEOUT_MS;
    process.env.CAMERA_METADATA_TIMEOUT_MS = "0";
    expect(() => loadCameraFromEnv()).toThrow("Metadata timeoutMs");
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
source:
  mode: ffmpeg
  timestampMode: wallclock
  includeAudio: true
video:
  encoding: H264
  width: 2560
  height: 1920
  frameRate: 20
  bitrate: 4096
  h264Profile: High
metadata:
  readinessTimeoutMs: 45000
  timeoutMs: 6000
  retryIntervalMs: 9000
  refreshIntervalMs: 200000
audio:
  enabled: true
  encoding: AAC
  sampleRate: 48000
  bitrate: 64
  channels: 2
`);
    process.env.CAMERA_AUDIO_BITRATE = "96";
    process.env.CAMERA_VIDEO_WIDTH = "1920";
    process.env.CAMERA_METADATA_TIMEOUT_MS = "7000";
    process.env.CAMERA_METADATA_ENABLED = "false";
    const camera = loadCamera(path);
    expect(camera.id).toBe("cam2");
    expect(camera.source).toEqual({ mode: "ffmpeg", timestampMode: "wallclock", includeAudio: true });
    expect(camera.audio).toEqual({ encoding: "AAC", sampleRate: 48000, bitrate: 96, channels: 2 });
    expect(camera.video).toEqual({ encoding: "H264", width: 1920, height: 1920, frameRate: 20, bitrate: 4096, h264Profile: "High" });
    expect(camera.metadataProbe).toEqual({
      enabled: false, readinessTimeoutMs: 45000, timeoutMs: 7000, retryIntervalMs: 9000, refreshIntervalMs: 200000,
    });

    process.env.CAMERA_METADATA_READINESS_TIMEOUT_MS = "60000";
    expect(loadCamera(path).metadataProbe.readinessTimeoutMs).toBe(60000);

    process.env.CAMERA_AUDIO_ENABLED = "false";
    expect(loadCamera(path).audio).toBeUndefined();
    process.env.CAMERA_TIMESTAMP_MODE = "source";
    process.env.CAMERA_FFMPEG_AUDIO_ENABLED = "false";
    expect(loadCamera(path).source).toEqual({ mode: "ffmpeg", timestampMode: "source", includeAudio: false });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
