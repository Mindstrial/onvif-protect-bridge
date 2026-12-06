import { spawn, type ChildProcess } from "node:child_process";
import { createInterface } from "node:readline";
import type { Camera } from "../../domain/Camera";
import { terminateChild } from "../../utils/terminateChild";

const startupTimeoutMs = 30_000;
const videoTimeoutMs = 20_000;
const stableRunMs = 30_000;

export function publisherArgs(camera: Camera, rtspPort: number): string[] {
  return [
    "-hide_banner", "-nostdin", "-nostats", "-loglevel", "warning",
    "-stats_period", "1", "-progress", "pipe:1",
    "-rtsp_transport", "tcp", "-timeout", "10000000",
    "-allowed_media_types", camera.source.includeAudio ? "video+audio" : "video",
    ...(camera.source.timestampMode === "wallclock" ? ["-use_wallclock_as_timestamps", "1"] : []),
    "-fflags", "+genpts", "-i", camera.rtspUrl,
    "-map", "0:v:0",
    ...(camera.source.includeAudio ? ["-map", "0:a:0?"] : ["-an"]),
    "-c", "copy", "-max_interleave_delta", "1000000",
    "-f", "rtsp", "-rtsp_transport", "tcp", "-muxdelay", "0", "-pkt_size", "1452",
    camera.rtspUri("127.0.0.1", rtspPort),
  ];
}

type PublisherState = "waiting-for-mediamtx" | "starting" | "publishing" | "retrying" | "stopped";
type FailureReason = "exited" | "spawn-failed" | "binary-not-found" | "connection-refused" |
  "connection-timeout" | "authentication-failed" | "startup-timeout" | "video-stalled";

function failureFromStderr(line: string): FailureReason | undefined {
  // Return only fixed labels, even if the source embeds URLs or secrets in its errors.
  if (/connection refused/i.test(line)) return "connection-refused";
  if (/(connection|operation) timed out/i.test(line)) return "connection-timeout";
  if (/(401 unauthorized|403 forbidden)/i.test(line)) return "authentication-failed";
  return undefined;
}

export class FFmpegPublisher {
  private status: PublisherState = "waiting-for-mediamtx";
  private attempts = 0;
  private consecutiveFailures = 0;
  private lastFailure?: { reason: FailureReason; code: number | null; signal: NodeJS.Signals | null };
  private retryInMs?: number;
  private child?: ChildProcess;
  private closed?: Promise<void>;
  private timer?: ReturnType<typeof setTimeout>;
  private retry?: ReturnType<typeof setTimeout>;

  constructor(private readonly camera: Camera, private readonly rtspPort: number) {}

  get health() {
    return {
      status: this.status,
      attempts: this.attempts,
      restarts: Math.max(0, this.attempts - 1),
      lastFailure: this.lastFailure ?? null,
      retryInMs: this.retryInMs ?? null,
    };
  }

  start(): void {
    if (this.status === "waiting-for-mediamtx") this.launch();
  }

  async stop(): Promise<void> {
    if (this.status !== "stopped") {
      this.status = "stopped";
      clearTimeout(this.retry);
      clearTimeout(this.timer);
      this.retryInMs = undefined;
      if (this.child) terminateChild(this.child);
    }
    await this.closed;
  }

  private launch(): void {
    this.status = "starting";
    this.retryInMs = undefined;
    this.attempts += 1;
    console.log(`[ffmpeg] Starting publisher (attempt ${this.attempts}, timestamps=${this.camera.source.timestampMode})`);
    const child = spawn("ffmpeg", publisherArgs(this.camera, this.rtspPort), {
      stdio: ["ignore", "pipe", "pipe"],
      env: { PATH: process.env.PATH },
    });
    this.child = child;
    let diagnostic: FailureReason | undefined;
    let forcedFailure: FailureReason | undefined;
    let firstVideoAt: number | undefined;
    let frames = 0;

    const armTimeout = (reason: FailureReason, delay: number) => {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => {
        forcedFailure = reason;
        terminateChild(child);
      }, delay).unref();
    };
    armTimeout("startup-timeout", startupTimeoutMs);

    createInterface({ input: child.stderr }).on("line", (line) => {
      diagnostic = failureFromStderr(line) ?? diagnostic;
    });
    createInterface({ input: child.stdout }).on("line", (line) => {
      const progress = /^frame=\s*(\d+)$/.exec(line);
      if (!progress || this.status === "stopped" || forcedFailure) return;
      const next = Number(progress[1]);
      if (next <= frames) return;
      frames = next;
      if (firstVideoAt === undefined) {
        firstVideoAt = performance.now();
        this.status = "publishing";
        console.log(this.attempts === 1 ? "[ffmpeg] Publisher is sending video" : "[ffmpeg] Publisher recovered and is sending video");
      }
      if (performance.now() - firstVideoAt >= stableRunMs) this.consecutiveFailures = 0;
      armTimeout("video-stalled", videoTimeoutMs);
    });
    child.on("error", (error: NodeJS.ErrnoException) => {
      diagnostic = error.code === "ENOENT" ? "binary-not-found" : "spawn-failed";
    });
    this.closed = new Promise((resolve) => {
      child.once("close", (code, signal) => {
        clearTimeout(this.timer);
        this.child = undefined;
        resolve();
        if (this.status === "stopped") return;
        this.scheduleRetry(forcedFailure ?? diagnostic ?? "exited", code, signal);
      });
    });
  }

  private scheduleRetry(reason: FailureReason, code: number | null, signal: NodeJS.Signals | null): void {
    this.lastFailure = { reason, code, signal };
    const delay = Math.min(30_000, 1000 * 2 ** this.consecutiveFailures);
    if (delay < 30_000) this.consecutiveFailures += 1;
    this.retryInMs = delay;
    this.status = "retrying";
    console.warn(`[ffmpeg] Publisher stopped (${reason}, code=${code}, signal=${signal}); retrying in ${delay} ms`);
    this.retry = setTimeout(() => this.launch(), delay).unref();
  }
}
