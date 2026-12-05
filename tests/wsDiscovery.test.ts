import { EventEmitter } from "node:events";
import dgram from "node:dgram";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Camera } from "../src/domain/Camera";
import { WSDiscoveryServer } from "../ws-discovery";

class FixtureSocket extends EventEmitter {
  readonly send = vi.fn();
  readonly addMembership = vi.fn();
  readonly close = vi.fn();

  bind(): void {
    this.emit("listening");
  }
}

const remote = { port: 40000, address: "192.0.2.11" };
const probe = Buffer.from("<w:MessageID>urn:uuid:probe</w:MessageID><d:Probe/>");
const host = "192.0.2.10";
let socket: FixtureSocket;
let discovery: WSDiscoveryServer | undefined;

function camera(id: string, detectionEnabled = true) {
  return new Camera({
    id, port: 8080, name: id, rtspUrl: "rtsp://example.invalid/stream",
    metadata: { enabled: detectionEnabled },
  });
}

function start(cameras: Camera[]) {
  discovery = new WSDiscoveryServer(cameras, host);
  discovery.start();
  return discovery;
}

beforeEach(() => {
  vi.useFakeTimers();
  socket = new FixtureSocket();
  vi.spyOn(dgram, "createSocket").mockReturnValue(socket as unknown as dgram.Socket);
});

afterEach(() => {
  discovery?.stop();
  discovery = undefined;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("only announces and matches each camera when its readiness gate opens", () => {
  const first = camera("first");
  const delayed = camera("delayed");
  const server = start([first, delayed]);
  socket.emit("message", probe, remote);
  vi.runAllTimers();
  expect(socket.send).not.toHaveBeenCalled();

  first.updateStreamMetadata({ video: { width: 2560 } });
  server.announce(first);
  server.announce(first);
  vi.runAllTimers();
  expect(socket.send).toHaveBeenCalledOnce();
  const [hello, port, address] = socket.send.mock.calls[0];
  expect(hello).toContain("<d:Hello>");
  expect(hello).toContain(`urn:uuid:${first.deviceUuid}`);
  expect(hello).toContain(`http://${host}:${first.port}/onvif/device_service`);
  expect([port, address]).toEqual([3702, "239.255.255.250"]);

  socket.send.mockClear();
  socket.emit("message", probe, remote);
  expect(socket.send).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("<d:ProbeMatch>"), remote.port, remote.address);
  expect(socket.send.mock.calls[0][0]).toContain(first.deviceUuid);
  expect(socket.send.mock.calls[0][0]).not.toContain(delayed.deviceUuid);

  socket.send.mockClear();
  delayed.markMetadataTimedOut();
  server.announce(delayed);
  vi.runAllTimers();
  expect(socket.send).toHaveBeenCalledOnce();
  expect(socket.send.mock.calls[0][0]).toContain(delayed.deviceUuid);

  socket.send.mockClear();
  socket.emit("message", probe, remote);
  expect(socket.send).toHaveBeenCalledTimes(2);
  expect(socket.send.mock.calls[1][0]).toContain(delayed.deviceUuid);
});

it("matches disabled detection immediately using the existing passive discovery behavior", () => {
  const disabled = camera("disabled", false);
  start([disabled, camera("pending")]);
  vi.runAllTimers();
  expect(socket.send).not.toHaveBeenCalled();

  socket.emit("message", probe, remote);
  expect(socket.send).toHaveBeenCalledOnce();
  expect(socket.send.mock.calls[0][0]).toContain(disabled.deviceUuid);
});

it("announces metadata already available when the socket starts listening", () => {
  const ready = camera("ready");
  ready.updateStreamMetadata({ video: { width: 2560 } });
  start([ready]);
  vi.runAllTimers();
  expect(socket.send).toHaveBeenCalledOnce();
  expect(socket.send.mock.calls[0][0]).toContain(ready.deviceUuid);
});

it.each([
  ["Aqara G410", "Aqara%20G410"],
  ["Reolink E1 Zoom - Nela", "Reolink%20E1%20Zoom%20-%20Nela"],
  ["Reolink E1 Zoom - Gabi", "Reolink%20E1%20Zoom%20-%20Gabi"],
  ["Kamera - Pokój dziecięcy", "Kamera%20-%20Pok%C3%B3j%20dzieci%C4%99cy"],
  ["Front & Garden", "Front%20%26%20Garden"],
  ["100% / %20 ?#<>\"'!*()", "100%25%20%2F%20%2520%20%3F%23%3C%3E%22%27%21%2A%28%29"],
])("advertises %s as a single name scope in Hello and ProbeMatch", (name, segment) => {
  const cam = new Camera({ id: "camera", name, port: 8080, rtspUrl: "rtsp://example.invalid/stream" });
  cam.updateStreamMetadata({ video: { width: 2560 } });
  start([cam]);
  vi.runAllTimers();
  socket.emit("message", probe, remote);

  expect(socket.send).toHaveBeenCalledTimes(2);
  const [[hello], [match]] = socket.send.mock.calls;
  expect(hello).toContain("<d:Hello>");
  expect(match).toContain("<d:ProbeMatch>");
  expect(decodeURIComponent(segment)).toBe(name);
  for (const xml of [hello, match]) {
    expect(xml).toContain(
      `<d:Scopes>onvif://www.onvif.org/name/${segment} onvif://www.onvif.org/Profile/Streaming</d:Scopes>`
    );
    expect(xml).toContain(`<w:Address>urn:uuid:${cam.deviceUuid}</w:Address>`);
    expect(xml).toContain(`<d:XAddrs>http://${host}:${cam.port}/onvif/device_service</d:XAddrs>`);
  }
});
