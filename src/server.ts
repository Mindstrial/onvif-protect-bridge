import "dotenv/config";
import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { WSDiscoveryServer } from "../ws-discovery";
import { DeviceController } from "./controllers/DeviceController";
import { MediaController } from "./controllers/MediaController";
import { Config } from "./config/Config";
import { loadCamera } from "./config/CameraLoader";
import { createDeviceRoutes } from "./routes/device.routes";
import { createMediaRoutes } from "./routes/media.routes";
import { StreamMetadataProbe } from "./services/media/streamMetadataProbe";
import { FFmpegPublisher } from "./services/media/ffmpegPublisher";
import { startMediaMTX } from "./services/media/mediaMTX";

const config = new Config();
const camera = loadCamera(config.camerasConfigPath);

/* ---------------- MediaMTX ---------------- */

const publisher = camera.source.mode === "ffmpeg" ? new FFmpegPublisher(camera, config.rtspStreamPort) : undefined;
const mtx = startMediaMTX(camera, config.rtspStreamPort, () => publisher?.start(), () => void shutdown(1));

/* ---------------- ONVIF server ---------------- */

const app = new Hono();

app.use("*", async (c, next) => {
  console.log(`[${camera.id}] ${c.req.method} ${c.req.path}`);
  await next();
});

app.get("/health", (c) =>
  c.json({
    status: "ok",
    camera: { id: camera.id, name: camera.name },
    config: { onvifPort: camera.port, rtspPort: config.rtspStreamPort, host: config.hostIp },
    metadata: { status: camera.metadataReadiness, discoverable: camera.discoverable },
    source: { mode: camera.source.mode, timestampMode: camera.source.timestampMode, publisher: publisher?.health ?? null },
  })
);

const deviceController = new DeviceController({
  host: camera.ip ?? config.hostIp,
  port: camera.port,
  cameraId: camera.id,
  cameraName: camera.name,
});

const mediaController = new MediaController({
  cameras: [camera],
  host: config.rtspHost,
  rtspPort: config.rtspStreamPort,
});

app.route("/onvif/device_service", createDeviceRoutes(deviceController));
app.route("/onvif/media_service", createMediaRoutes(mediaController));
app.get("*", (c) => c.text("GET unsupported by ONVIF implementation", 200));

const server = serve({ fetch: app.fetch, port: camera.port, hostname: "0.0.0.0" });
server.on("error", (error: NodeJS.ErrnoException) => {
  console.error(`ONVIF HTTP server failed (${error.code ?? "unknown error"})`);
  void shutdown(1);
});
console.log(`✅ [${camera.name}] ONVIF listening on :${camera.port}`);
console.log(`   http://${config.hostIp}:${camera.port}/health`);

/* ---------------- WS-Discovery ---------------- */

const wsDiscovery = new WSDiscoveryServer([camera], config.hostIp);
const metadataProbe = new StreamMetadataProbe(camera, config.rtspStreamPort, () => wsDiscovery.announce(camera));
wsDiscovery.start();
metadataProbe.start();

console.log(`\n✅ WS-Discovery running (${camera.name})\n`);

/* ---------------- Shutdown ---------------- */

let shuttingDown = false;
async function shutdown(exitCode: number) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log("\n⚠️  Shutting down gracefully...");
  wsDiscovery.stop();
  setTimeout(() => {
    console.error("❌ Forced shutdown after timeout");
    process.exit(1);
  }, 10000).unref();
  await Promise.all([
    metadataProbe.stop(),
    new Promise<void>((resolve) => server.close(() => resolve())),
    (async () => {
      await publisher?.stop();
      await mtx.stop();
    })(),
  ]);
  console.log("✅ Server closed");
  process.exit(exitCode);
}

process.on("SIGTERM", () => void shutdown(0));
process.on("SIGINT", () => void shutdown(0));
