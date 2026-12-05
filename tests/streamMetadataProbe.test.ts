import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Camera, type CameraConfig } from "../src/domain/Camera";
import { StreamMetadataProbe } from "../src/services/media/streamMetadataProbe";

const upstreamUrl = "rtsp://fixture-user:fixture-password@example.invalid/live?token=fixture-secret";
const fixture = `#!${process.execPath}
const fs = require("node:fs");
const path = require("node:path");
const dir = __dirname;
const args = process.argv.slice(2);
const { mode, width } = JSON.parse(fs.readFileSync(path.join(dir, "scenario.json"), "utf8"));
const hasUpstreamEnv = Boolean(process.env.CAMERA_RTSP_URL || process.env.MTX_PATHS_CAM1_SOURCE);
fs.appendFileSync(path.join(dir, "calls.jsonl"), JSON.stringify({ args, pid: process.pid, mode, hasUpstreamEnv }) + "\\n");
if (mode === "hang") {
  setInterval(() => {}, 1000);
} else if (mode === "unavailable") {
  console.error(${JSON.stringify(upstreamUrl)});
  process.exitCode = 1;
} else if (mode === "malformed") {
  console.log(${JSON.stringify(upstreamUrl)});
} else {
  console.log(JSON.stringify({ streams: [
    { index: 0, codec_type: "video", codec_name: "h264", width, height: 1920, profile: "High" },
    ...(mode === "ready-audio"
      ? [{ index: 1, codec_type: "audio", codec_name: "aac", sample_rate: "16000", channels: 1 }]
      : []),
  ] }));
}
`;

let dir: string;
let probe: StreamMetadataProbe | undefined;

function scenario(mode: string, width?: number) {
  writeFileSync(join(dir, "scenario.json"), JSON.stringify({ mode, width }));
}

function calls(): { args: string[]; pid: number; mode: string; hasUpstreamEnv: boolean }[] {
  try {
    return readFileSync(join(dir, "calls.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

function cameraWithProbe(metadata?: CameraConfig["metadata"], onDiscoverable?: () => void) {
  const camera = new Camera({
    id: "cam1", name: "Fixture", port: 8080, rtspUrl: upstreamUrl,
    audio: { enabled: true },
    metadata: { retryIntervalMs: 125, refreshIntervalMs: 250, ...metadata },
  });
  probe = new StreamMetadataProbe(camera, 9554, onDiscoverable);
  return { camera, probe };
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "bridge-probe-"));
  writeFileSync(join(dir, "ffprobe"), fixture, { mode: 0o700 });
  vi.stubEnv("PATH", [dir, process.env.PATH].join(delimiter));
});

afterEach(async () => {
  await probe?.stop();
  probe = undefined;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

it("retries delayed streams, keeps cached metadata through an outage, and refreshes on recovery", async () => {
  const onDiscoverable = vi.fn();
  const { camera, probe } = cameraWithProbe(undefined, onDiscoverable);
  scenario("unavailable");
  probe.start();
  expect(camera.metadataReadiness).toBe("pending");
  expect(camera.discoverable).toBe(false);
  expect(camera.video.width).toBe(704);
  expect(camera.audio?.encoding).toBe("AAC");
  await vi.waitFor(() => expect(calls()).toHaveLength(1));
  expect(onDiscoverable).not.toHaveBeenCalled();
  scenario("ready", 2560);
  await vi.waitFor(() => expect(camera.video.width).toBe(2560));
  expect(camera.metadataReadiness).toBe("ready");
  expect(camera.discoverable).toBe(true);
  expect(camera.audio).toBeUndefined();
  const count = calls().length;
  for (let i = 0; i < 50; i++) expect(camera.video.width).toBe(2560);
  expect(calls()).toHaveLength(count);

  scenario("unavailable");
  await vi.waitFor(() => expect(calls().at(-1)?.mode).toBe("unavailable"));
  expect(camera.video.width).toBe(2560);
  expect(camera.metadataReadiness).toBe("ready");
  expect(camera.discoverable).toBe(true);
  scenario("malformed");
  await vi.waitFor(() => expect(calls().at(-1)?.mode).toBe("malformed"));
  expect(camera.video.width).toBe(2560);
  scenario("ready", 1920);
  await vi.waitFor(() => expect(camera.video.width).toBe(1920));
  expect(onDiscoverable).toHaveBeenCalledOnce();
});

it("allows fallback discovery on timeout and resolves metadata when the stream arrives later", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const onDiscoverable = vi.fn();
  const { camera, probe } = cameraWithProbe({ readinessTimeoutMs: 200 }, onDiscoverable);
  scenario("unavailable");
  probe.start();
  await vi.waitFor(() => expect(camera.metadataReadiness).toBe("timed-out"));
  expect(camera.discoverable).toBe(true);
  expect(camera.video.width).toBe(704);
  expect(onDiscoverable).toHaveBeenCalledOnce();
  expect(warn).toHaveBeenCalledWith(expect.stringContaining("fallback metadata"));

  scenario("ready-audio", 2560);
  await vi.waitFor(() => expect(camera.metadataReadiness).toBe("ready"));
  expect(camera.discoverable).toBe(true);
  expect(camera.video.width).toBe(2560);
  expect(onDiscoverable).toHaveBeenCalledOnce();
  const resolved = log.mock.calls.filter(([line]) => line.includes("Initial stream metadata resolved"));
  expect(resolved).toEqual([[expect.stringContaining('"width":2560')]]);
  expect(resolved[0][0]).toContain('"audio":{"encoding":"AAC","sampleRate":16000');
  expect(resolved[0][0]).not.toMatch(/fixture-user|fixture-password|fixture-secret/);
});

it("kills a hung process on timeout before starting another probe", async () => {
  const { camera, probe } = cameraWithProbe({ timeoutMs: 600 });
  vi.stubEnv("CAMERA_RTSP_URL", upstreamUrl);
  vi.stubEnv("MTX_PATHS_CAM1_SOURCE", upstreamUrl);
  scenario("hang");
  probe.start();
  probe.start();
  await vi.waitFor(() => expect(calls()).toHaveLength(1));
  const [first] = calls();
  expect(first.args).toEqual(expect.arrayContaining(["-rtsp_transport", "tcp", "rtsp://127.0.0.1:9554/cam1"]));
  expect(first.args.join(" ")).not.toContain("fixture-password");
  expect(first.hasUpstreamEnv).toBe(false);
  scenario("ready", 2560);
  await vi.waitFor(() => expect(camera.video.width).toBe(2560), { timeout: 2500 });
  expect(() => process.kill(first.pid, 0)).toThrow(/ESRCH/);
  expect(calls().map(({ mode }) => mode)).toEqual(["hang", "ready"]);
});

it("kills an active probe on shutdown and skips further probes", async () => {
  const { camera, probe } = cameraWithProbe();
  scenario("hang");
  probe.start();
  await vi.waitFor(() => expect(calls()).toHaveLength(1));
  await probe.stop();
  expect(() => process.kill(calls()[0].pid, 0)).toThrow(/ESRCH/);
  probe.start();
  expect(camera.video.width).toBe(704);
  expect(calls()).toHaveLength(1);
});

it("keeps credential-bearing stdout and stderr private", async () => {
  const { camera, probe } = cameraWithProbe();
  const stdout = vi.spyOn(process.stdout, "write");
  const stderr = vi.spyOn(process.stderr, "write");
  scenario("unavailable");
  probe.start();
  await vi.waitFor(() => expect(calls()).toHaveLength(1));
  scenario("malformed");
  await vi.waitFor(() => expect(calls().at(-1)?.mode).toBe("malformed"));
  scenario("ready", 2560);
  await vi.waitFor(() => expect(camera.video.width).toBe(2560));
  const output = [...stdout.mock.calls, ...stderr.mock.calls].map(([value]) => String(value)).join("");
  expect(output).not.toMatch(/fixture-user|fixture-password|fixture-secret/);
});

it("does not run ffprobe when detection is disabled", async () => {
  const onDiscoverable = vi.fn();
  const { camera, probe } = cameraWithProbe({ enabled: false }, onDiscoverable);
  probe.start();
  await probe.stop();
  expect(calls()).toHaveLength(0);
  expect(camera.metadataReadiness).toBe("disabled");
  expect(camera.discoverable).toBe(true);
  expect(onDiscoverable).not.toHaveBeenCalled();
  expect(camera.video.frameRate).toBe(25);
});
