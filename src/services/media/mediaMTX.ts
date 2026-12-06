import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { Camera } from "../../domain/Camera";
import { terminateChild } from "../../utils/terminateChild";

export function publisherMediaMTXConfig(camera: Camera, rtspPort: number, env: NodeJS.ProcessEnv) {
  const overrides = Object.keys(env).filter((key) => key.startsWith("MTX_") && env[key] !== undefined);
  const legacySources = overrides.filter((key) => /^MTX_PATHS_.+_SOURCE$/.test(key));
  if (overrides.some((key) => !legacySources.includes(key) &&
      key !== "MTX_RTSPADDRESS" && key !== "MTX_RTSPTRANSPORTS")) {
    throw new Error("FFmpeg mode supports only MTX_RTSPADDRESS, MTX_RTSPTRANSPORTS and legacy MTX_PATHS_*_SOURCE overrides");
  }
  if (env.MTX_RTSPADDRESS !== undefined && env.MTX_RTSPADDRESS !== `:${rtspPort}`) {
    throw new Error("In FFmpeg mode MTX_RTSPADDRESS must match the wildcard RTSP_STREAM_PORT listener");
  }
  const transports = env.MTX_RTSPTRANSPORTS?.split(",").map((transport) => transport.trim()) ??
    ["udp", "multicast", "tcp"];
  if (!transports.includes("tcp") || transports.some((value) => !["udp", "multicast", "tcp"].includes(value))) {
    throw new Error("In FFmpeg mode MTX_RTSPTRANSPORTS must include tcp and may include udp and multicast");
  }

  return {
    ignoredLegacySources: legacySources.length > 0,
    config: {
      rtspAddress: `:${rtspPort}`,
      rtspTransports: transports,
      rtmp: false, hls: false, webrtc: false, srt: false, moq: false,
      authInternalUsers: [
        { user: "any", ips: ["127.0.0.1/32", "::1/128"], permissions: [{ action: "publish", path: camera.id }] },
        { user: "any", permissions: [{ action: "read", path: camera.id }] },
      ],
      paths: { [camera.id]: { source: "publisher", overridePublisher: false } },
    },
  };
}

export function startMediaMTX(
  camera: Camera,
  rtspPort: number,
  onReady: () => void,
  onFatal: () => void,
) {
  const managed = camera.source.mode === "ffmpeg";
  let directory: string | undefined;
  const args: string[] = [];
  if (managed) {
    const { config, ignoredLegacySources } = publisherMediaMTXConfig(camera, rtspPort, process.env);
    if (ignoredLegacySources) console.log("[mediamtx] Ignoring legacy RTSP source overrides in FFmpeg mode");
    const dir = mkdtempSync(join(tmpdir(), "bridge-mediamtx-"));
    directory = dir;
    const configPath = join(dir, "mediamtx.yml");
    try {
      // JSON is valid YAML. The file contains no upstream URL or credentials.
      writeFileSync(configPath, JSON.stringify(config), { mode: 0o600 });
      args.push(configPath);
    } catch (error) {
      rmSync(dir, { recursive: true, force: true });
      throw error;
    }
  }

  const child = spawn("mediamtx", args, {
    stdio: ["ignore", "pipe", "pipe"],
    env: managed ? { PATH: process.env.PATH } : process.env,
  });
  let ready = false;
  let stopping = false;
  const readinessTimeout = managed ? setTimeout(() => {
    console.error("[mediamtx] RTSP listener did not become ready");
    onFatal();
  }, 10_000).unref() : undefined;

  for (const [input, output] of [[child.stdout, process.stdout], [child.stderr, process.stderr]] as const) {
    createInterface({ input }).on("line", (line) => {
      const safeLine = line
        .replace(/rtsps?:\/\/[^\s]+/gi, "[RTSP URL redacted]")
        .replace(/\b((?:proxy-)?authorization:).*/i, "$1 [redacted]");
      output.write(`[mediamtx] ${safeLine}\n`);
      // Wait for this child's listener rather than accepting an unrelated socket on the port.
      if (managed && !ready && !stopping && /\[RTSP\] (?:started with listeners? on|listener opened on) /.test(line)) {
        ready = true;
        clearTimeout(readinessTimeout);
        onReady();
      }
    });
  }

  child.on("error", (error: NodeJS.ErrnoException) => {
    console.error(error.code === "ENOENT" ? "[mediamtx] binary not found in PATH" : "[mediamtx] failed to start");
  });
  const closed = new Promise<void>((resolve) => {
    child.once("close", (code, signal) => {
      clearTimeout(readinessTimeout);
      if (directory) rmSync(directory, { recursive: true, force: true });
      resolve();
      if (!stopping) {
        console.error(`[mediamtx] exited unexpectedly (code=${code}, signal=${signal})`);
        if (managed) onFatal();
      }
    });
  });

  return {
    async stop() {
      if (!stopping) {
        stopping = true;
        clearTimeout(readinessTimeout);
        terminateChild(child);
      }
      await closed;
    },
  };
}
