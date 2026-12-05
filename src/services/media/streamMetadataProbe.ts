import { execFile } from "node:child_process";
import type { Camera } from "../../domain/Camera";
import { positiveInt, type AudioEncoding, type H264Profile, type StreamMetadata, type VideoEncoding } from "../../domain/StreamMetadata";

type Fields = Record<string, unknown>;

const videoEncodings: ReadonlyMap<unknown, VideoEncoding> = new Map([
  ["h264", "H264"], ["mpeg4", "MPEG4"], ["mjpeg", "JPEG"],
]);
const audioEncodings: ReadonlyMap<unknown, AudioEncoding> = new Map([
  ["aac", "AAC"], ["pcm_alaw", "G711"], ["pcm_mulaw", "G711"],
  ["adpcm_g726", "G726"], ["adpcm_g726le", "G726"],
]);
const h264Profiles: ReadonlyMap<unknown, H264Profile> = new Map([
  ["Baseline", "Baseline"], ["Constrained Baseline", "Baseline"],
  ["Main", "Main"], ["Extended", "Extended"], ["High", "High"],
]);

function isRecord(value: unknown): value is Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function numeric(value: unknown): number {
  return typeof value === "number" || (typeof value === "string" && value.trim())
    ? Number(value)
    : NaN;
}

function positiveField(value: unknown): number | undefined {
  const number = numeric(value);
  return positiveInt(number) ? number : undefined;
}

function bitrateKbps(value: unknown): number | undefined {
  const bits = numeric(value);
  return bits > 0 ? positiveField(Math.max(1, Math.round(bits / 1000))) : undefined;
}

function wholeFrameRate(value: number): number | undefined {
  return value >= 0.5 && value <= 240 ? Math.round(value) : undefined;
}

function averageFrameRate(value: unknown): number | undefined {
  if (typeof value !== "string" || !/^\d+\/\d+$/.test(value)) return undefined;
  const [frames, seconds] = value.split("/").map(Number);
  return wholeFrameRate(frames / seconds);
}

function sampledFrameRate(packets: unknown, streamIndex: unknown): number | undefined {
  if (!Array.isArray(packets) || !Number.isInteger(streamIndex)) return undefined;
  const timestamps = new Set<number>();
  for (const packet of packets) {
    if (!isRecord(packet) || packet.stream_index !== streamIndex) continue;
    const pts = numeric(packet.pts_time);
    if (Number.isFinite(pts)) timestamps.add(pts);
  }
  if (timestamps.size < 5) return undefined;
  const sorted = [...timestamps].sort((a, b) => a - b);
  const span = sorted[sorted.length - 1] - sorted[0];
  if (span < 0.5 || span > 3) return undefined;
  return wholeFrameRate((sorted.length - 1) / span);
}

export function parseProbeOutput(stdout: string): StreamMetadata | undefined {
  let result: unknown;
  try {
    result = JSON.parse(stdout);
  } catch {
    return undefined;
  }
  if (!isRecord(result) || !Array.isArray(result.streams) || !result.streams.every(isRecord)) {
    return undefined;
  }
  const video = result.streams.find((stream) => stream.codec_type === "video");
  if (!video || !Number.isInteger(video.index)) return undefined;
  const audio = result.streams.find((stream) => stream.codec_type === "audio");
  const encoding = videoEncodings.get(video.codec_name);
  const h264Profile = encoding === "H264" ? h264Profiles.get(video.profile) : undefined;
  const audioEncoding = audioEncodings.get(audio?.codec_name);
  return {
    video: {
      encoding,
      unsupportedEncoding: typeof video.codec_name === "string" && !encoding ? true : undefined,
      width: positiveField(video.width),
      height: positiveField(video.height),
      frameRate: sampledFrameRate(result.packets, video.index) ?? averageFrameRate(video.avg_frame_rate),
      bitrate: bitrateKbps(video.bit_rate),
      h264Profile,
      unsupportedProfile: encoding === "H264" && typeof video.profile === "string" &&
        video.profile !== "unknown" && !h264Profile ? true : undefined,
    },
    audio: audio && {
      encoding: audioEncoding,
      unsupportedEncoding: typeof audio.codec_name === "string" && !audioEncoding ? true : undefined,
      sampleRate: positiveField(audio.sample_rate),
      channels: positiveField(audio.channels),
      bitrate: bitrateKbps(audio.bit_rate),
    },
  };
}

function probeCamera(camera: Camera, rtspPort: number, signal: AbortSignal): Promise<StreamMetadata | undefined> {
  return new Promise((resolve) => {
    // Keep diagnostics private. Even local RTSP errors can contain server-provided URLs.
    const child = execFile("ffprobe", [
      "-v", "quiet", "-rtsp_transport", "tcp", "-threads", "1",
      "-analyzeduration", "2000000", "-probesize", "2000000",
      "-read_intervals", "%+2",
      "-show_entries",
      "stream=index,codec_type,codec_name,profile,width,height,avg_frame_rate,bit_rate,sample_rate,channels:packet=stream_index,pts_time",
      "-of", "json", "-i", camera.rtspUri("127.0.0.1", rtspPort),
    ], {
      env: { PATH: process.env.PATH },
      timeout: camera.metadataProbe.timeoutMs,
      maxBuffer: 256 * 1024,
      killSignal: "SIGKILL",
    }, (error, stdout) => {
      signal.removeEventListener("abort", kill);
      resolve(error || signal.aborted ? undefined : parseProbeOutput(stdout));
    });
    const kill = () => child.kill("SIGKILL");
    signal.addEventListener("abort", kill, { once: true });
  });
}

export class StreamMetadataProbe {
  private readonly abort = new AbortController();
  private started = false;
  private probeTimer?: ReturnType<typeof setTimeout>;
  private readinessTimer?: ReturnType<typeof setTimeout>;
  private running?: Promise<void>;

  constructor(
    private readonly camera: Camera,
    private readonly rtspPort: number,
    private readonly onDiscoverable?: () => void,
  ) {}

  start(): void {
    if (this.started || this.abort.signal.aborted || !this.camera.metadataProbe.enabled) return;
    this.started = true;
    if (!this.camera.discoverable) {
      const { readinessTimeoutMs } = this.camera.metadataProbe;
      this.readinessTimer = setTimeout(() => {
        this.camera.markMetadataTimedOut();
        console.warn(`[${this.camera.id}] Initial stream metadata probe did not succeed within ${readinessTimeoutMs} ms. Discovery and ONVIF media now use configured overrides and fallback metadata while probing continues.`);
        this.onDiscoverable?.();
      }, readinessTimeoutMs);
      this.readinessTimer.unref();
    }
    this.running = this.probe();
  }

  async stop(): Promise<void> {
    clearTimeout(this.probeTimer);
    clearTimeout(this.readinessTimer);
    this.abort.abort();
    await this.running;
  }

  private async probe(): Promise<void> {
    const metadata = await probeCamera(this.camera, this.rtspPort, this.abort.signal);
    if (this.abort.signal.aborted) return;
    if (metadata) {
      const previous = this.camera.metadataReadiness;
      this.camera.updateStreamMetadata(metadata);
      if (previous !== "ready") {
        clearTimeout(this.readinessTimer);
        const { video, audio } = this.camera;
        console.log(`[${this.camera.id}] Initial stream metadata resolved ${JSON.stringify({ video, audio: audio ?? null })}`);
        if (previous === "pending") this.onDiscoverable?.();
      }
    }

    const { retryIntervalMs, refreshIntervalMs } = this.camera.metadataProbe;
    this.probeTimer = setTimeout(() => {
      this.running = this.probe();
    }, metadata ? refreshIntervalMs : retryIntervalMs);
    this.probeTimer.unref();
  }
}
