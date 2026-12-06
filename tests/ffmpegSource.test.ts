import { EventEmitter } from "node:events";
import { execFile, spawn } from "node:child_process";
import { PassThrough } from "node:stream";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Camera } from "../src/domain/Camera";
import { FFmpegPublisher, publisherArgs } from "../src/services/media/ffmpegPublisher";
import { publisherMediaMTXConfig, startMediaMTX } from "../src/services/media/mediaMTX";
import { StreamMetadataProbe } from "../src/services/media/streamMetadataProbe";

vi.mock("node:child_process", () => ({ spawn: vi.fn(), execFile: vi.fn() }));

const sourceUrl = "rtsp://fixture-user:fixture-password@example.invalid/ch1?token=fixture-secret";
const port = 9554;
const cam = (source?: ConstructorParameters<typeof Camera>[0]["source"]) => new Camera({
  id: "cam1", name: "Patio", rtspUrl: sourceUrl, port: 8080, audio: { enabled: true }, source,
});

class FixtureChild extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  kill = vi.fn(() => true);

  close(code: number | null, signal: NodeJS.Signals | null = null) {
    this.stdout.end();
    this.stderr.end();
    this.emit("close", code, signal);
  }
}

let children: FixtureChild[];

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(spawn).mockReset();
  children = [];
  vi.mocked(spawn).mockImplementation(() => {
    const child = new FixtureChild();
    children.push(child);
    return child as unknown as ReturnType<typeof spawn>;
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("MediaMTX source", () => {
  it("keeps the existing native process configuration and never starts FFmpeg", async () => {
    vi.stubEnv("MTX_PATHS_CAM1_SOURCE", sourceUrl);
    const camera = cam();
    expect(camera.source).toEqual({ mode: "native", timestampMode: "source", includeAudio: true });
    const ready = vi.fn();
    const fatal = vi.fn();
    const mtx = startMediaMTX(camera, port, ready, fatal);
    expect(spawn).toHaveBeenCalledWith("mediamtx", [], expect.objectContaining({ env: process.env }));
    children[0].stdout.write("INF [RTSP] listener opened on :9554\n");
    children[0].close(1);
    expect(ready).not.toHaveBeenCalled();
    expect(fatal).not.toHaveBeenCalled();
    await mtx.stop();
  });

  it("starts the publisher only after MediaMTX listens and removes upstream source overrides", async () => {
    vi.stubEnv("MTX_PATHS_CAM1_SOURCE", sourceUrl);
    vi.stubEnv("MTX_PATHS_ANOTHER_SOURCE", sourceUrl);
    const camera = cam({ mode: "ffmpeg" });
    const publisher = new FFmpegPublisher(camera, port);
    const mtx = startMediaMTX(camera, port, () => publisher.start(), vi.fn());
    const [, args, options] = vi.mocked(spawn).mock.calls[0];
    expect(options).toMatchObject({ env: { PATH: process.env.PATH } });
    expect(JSON.stringify(options)).not.toContain("MTX_PATHS");
    const config = readFileSync((args as string[])[0], "utf8");
    expect(config).not.toContain(sourceUrl);
    expect(JSON.parse(config)).toMatchObject({
      rtspAddress: ":9554",
      authInternalUsers: [
        { ips: ["127.0.0.1/32", "::1/128"], permissions: [{ action: "publish", path: "cam1" }] },
        { permissions: [{ action: "read", path: "cam1" }] },
      ],
      paths: { cam1: { source: "publisher", overridePublisher: false } },
    });
    expect(publisher.health.status).toBe("waiting-for-mediamtx");
    children[0].stdout.write("INF MediaMTX starting\n");
    expect(spawn).toHaveBeenCalledTimes(1);
    children[0].stdout.write("INF [RTSP] started with listeners on :9554\n");
    children[0].stdout.write("INF [RTSP] started with listeners on :9554\n");
    expect(spawn).toHaveBeenCalledTimes(2);
    expect(publisher.health.status).toBe("starting");
    const stoppingPublisher = publisher.stop();
    children[1].close(null, "SIGTERM");
    await stoppingPublisher;
    const stoppingMtx = mtx.stop();
    expect(children[0].kill).toHaveBeenCalledWith("SIGTERM");
    children[0].close(null, "SIGTERM");
    await stoppingMtx;
  });

  it("rejects overrides that could disable TCP or bypass local publishing restrictions", () => {
    const camera = cam({ mode: "ffmpeg" });
    expect(() => publisherMediaMTXConfig(camera, port, { MTX_RTSPTRANSPORTS: "udp" })).toThrow("must include tcp");
    expect(() => publisherMediaMTXConfig(camera, port, { MTX_RTSPADDRESS: ":8554" })).toThrow("must match");
    expect(() => publisherMediaMTXConfig(camera, port, { MTX_AUTHMETHOD: "http" })).toThrow("supports only");
  });
});

describe("FFmpeg publisher", () => {
  it("copies required video and optional audio over TCP in source timestamp mode", () => {
    const args = publisherArgs(cam({ mode: "ffmpeg" }), port);
    expect(args.join(" ")).toContain(`-i ${sourceUrl} -map 0:v:0 -map 0:a:0? -c copy`);
    expect(args).not.toContain("-use_wallclock_as_timestamps");
    expect(args.slice(-9)).toEqual([
      "-f", "rtsp", "-rtsp_transport", "tcp", "-muxdelay", "0", "-pkt_size", "1452", "rtsp://127.0.0.1:9554/cam1",
    ]);
  });

  it("applies wallclock timestamps at input and drops actual audio independently of ONVIF settings", () => {
    const camera = cam({ mode: "ffmpeg", timestampMode: "wallclock", includeAudio: false });
    const args = publisherArgs(camera, port).join(" ");
    expect(args).toContain("-rtsp_transport tcp -timeout 10000000 -allowed_media_types video -use_wallclock_as_timestamps 1 -fflags +genpts -i");
    expect(args).toContain("-map 0:v:0 -an -c copy");
    expect(camera.audio).toBeUndefined();
  });

  it("classifies connection refusal, backs off after failures, and recovers without exposing diagnostics", async () => {
    const publisher = new FFmpegPublisher(cam({ mode: "ffmpeg" }), port);
    publisher.start();
    publisher.start();
    expect(spawn).toHaveBeenCalledTimes(1);
    children[0].stderr.write(`Could not open ${sourceUrl}: Connection refused\n`);
    children[0].close(1);
    expect(publisher.health).toMatchObject({
      status: "retrying", attempts: 1, restarts: 0, retryInMs: 1000,
      lastFailure: { reason: "connection-refused", code: 1, signal: null },
    });
    await vi.advanceTimersByTimeAsync(1000);
    children[1].close(1);
    expect(publisher.health.retryInMs).toBe(2000);
    await vi.advanceTimersByTimeAsync(2000);
    children[2].stdout.write("frame=12\nprogress=continue\n");
    expect(publisher.health).toMatchObject({ status: "publishing", attempts: 3, restarts: 2, retryInMs: null });
    const diagnostics = JSON.stringify([publisher.health, vi.mocked(console.log).mock.calls, vi.mocked(console.warn).mock.calls]);
    for (const secret of ["fixture-user", "fixture-password", "fixture-secret"]) {
      expect(diagnostics).not.toContain(secret);
    }

    const stopped = publisher.stop();
    expect(children[2].kill).toHaveBeenCalledWith("SIGTERM");
    children[2].close(null, "SIGTERM");
    await stopped;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(spawn).toHaveBeenCalledTimes(3);
    expect(publisher.health.status).toBe("stopped");
  });

  it("restarts a stall even when FFmpeg continues reporting audio progress", async () => {
    const publisher = new FFmpegPublisher(cam({ mode: "ffmpeg" }), port);
    publisher.start();
    children[0].stdout.write("frame=5\n");
    await vi.advanceTimersByTimeAsync(19_000);
    children[0].stdout.write("frame=5\nout_time_us=19000000\n");
    await vi.advanceTimersByTimeAsync(1000);
    expect(children[0].kill).toHaveBeenCalledWith("SIGTERM");
    await vi.advanceTimersByTimeAsync(3000);
    expect(children[0].kill).toHaveBeenCalledWith("SIGKILL");
    expect(spawn).toHaveBeenCalledTimes(1);
    children[0].close(null, "SIGKILL");
    expect(publisher.health.lastFailure?.reason).toBe("video-stalled");
    await publisher.stop();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it("times out publisher startup and caps repeated retry delays at 30 seconds", async () => {
    const publisher = new FFmpegPublisher(cam({ mode: "ffmpeg" }), port);
    publisher.start();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(children[0].kill).toHaveBeenCalledWith("SIGTERM");
    children[0].close(null, "SIGTERM");
    expect(publisher.health.lastFailure?.reason).toBe("startup-timeout");
    for (const delay of [1000, 2000, 4000, 8000, 16_000, 30_000, 30_000]) {
      expect(publisher.health.retryInMs).toBe(delay);
      await vi.advanceTimersByTimeAsync(delay);
      children.at(-1)?.close(1);
    }
    await publisher.stop();
  });
});

it("probes only the MediaMTX endpoint, retaining readiness, metadata and identity across outages", async () => {
  const native = cam();
  const camera = cam({ mode: "ffmpeg" });
  const announce = vi.fn();
  let probeResult = '{"streams":[{"index":0,"codec_type":"video","codec_name":"h264","width":1920}]}';
  vi.mocked(execFile).mockImplementation((...args: unknown[]) => {
    const callback = args[3] as (err: Error | null, stdout: string) => void;
    queueMicrotask(() => callback(probeResult ? null : new Error(sourceUrl), probeResult));
    return new FixtureChild() as unknown as ReturnType<typeof execFile>;
  });
  expect(camera.discoverable).toBe(false);
  const probe = new StreamMetadataProbe(camera, port, announce);
  probe.start();
  expect(vi.mocked(execFile).mock.calls[0][1]).toContain("rtsp://127.0.0.1:9554/cam1");
  expect(vi.mocked(execFile).mock.calls[0][1]).not.toContain(sourceUrl);
  await vi.advanceTimersByTimeAsync(0);
  expect(camera.metadataReadiness).toBe("ready");
  expect(announce).toHaveBeenCalledOnce();
  probeResult = "";
  await vi.advanceTimersByTimeAsync(camera.metadataProbe.refreshIntervalMs);
  expect(camera.metadataReadiness).toBe("ready");
  expect(camera.video.width).toBe(1920);
  expect([camera.deviceUuid, camera.profileToken, camera.rtspUri("camera-ip", port)]).toEqual([
    native.deviceUuid, native.profileToken, native.rtspUri("camera-ip", port),
  ]);
  await probe.stop();
});
