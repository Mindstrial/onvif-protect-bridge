import { Hono } from "hono";
import { beforeAll, describe, expect, it } from "vitest";
import { DeviceController } from "../src/controllers/DeviceController";
import { MediaController } from "../src/controllers/MediaController";
import { Camera } from "../src/domain/Camera";
import { createDeviceRoutes } from "../src/routes/device.routes";
import { createMediaRoutes } from "../src/routes/media.routes";
import type { StreamMetadata } from "../src/domain/StreamMetadata";

const BASE_URL = "http://localhost:8080";

function soapRequestOptions(body: string) {
  return {
    method: "POST",
    headers: { "Content-Type": "application/soap+xml" },
    body: `<?xml version="1.0" encoding="UTF-8"?>
<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope">
  <s:Body>
    ${body}
  </s:Body>
</s:Envelope>`,
  };
}

async function soapRequest(endpoint: string, body: string) {
  const response = await fetch(`${BASE_URL}${endpoint}`, soapRequestOptions(body));
  return response.text();
}

describe("ONVIF Server Integration Tests", () => {
  beforeAll(async () => {
    try {
      await fetch(`${BASE_URL}/health`);
    } catch {
      throw new Error(
        "Server is not running. Start with 'npm run dev' before running tests."
      );
    }
  });

  describe("Health Check", () => {
    it("should return health status with the camera", async () => {
      const response = await fetch(`${BASE_URL}/health`);
      const data = await response.json();

      expect(response.status).toBe(200);
      expect(data).toMatchObject({
        status: "ok",
        camera: {
          id: expect.any(String),
          name: expect.any(String),
        },
        config: {
          onvifPort: expect.any(Number),
          rtspPort: expect.any(Number),
          host: expect.any(String),
        },
        metadata: { status: expect.any(String), discoverable: expect.any(Boolean) },
        source: { mode: "native", timestampMode: "source", publisher: null },
      });
    });
  });

  describe("Device Service", () => {
    it("should handle GetSystemDateAndTime", async () => {
      const response = await soapRequest(
        "/onvif/device_service",
        '<GetSystemDateAndTime xmlns="http://www.onvif.org/ver10/device/wsdl"/>'
      );

      expect(response).toContain("GetSystemDateAndTimeResponse");
      expect(response).toContain("<tt:UTCDateTime>");
      expect(response).toContain("<tt:Hour>");
      expect(response).toContain("<tt:Year>");
    });

    it("should handle GetDeviceInformation", async () => {
      const response = await soapRequest(
        "/onvif/device_service",
        '<GetDeviceInformation xmlns="http://www.onvif.org/ver10/device/wsdl"/>'
      );

      expect(response).toContain("GetDeviceInformationResponse");
      expect(response).toContain("<Manufacturer>RTSP Bridge</Manufacturer>");
    });

    it("should handle GetServices", async () => {
      const response = await soapRequest(
        "/onvif/device_service",
        `<GetServices xmlns="http://www.onvif.org/ver10/device/wsdl">
          <IncludeCapability>true</IncludeCapability>
        </GetServices>`
      );

      expect(response).toContain("GetServicesResponse");
      expect(response).toContain("/onvif/media_service</XAddr>");
      expect(response).toContain('RTP_RTSP_TCP="true"');
    });
  });

  describe("Media Service", () => {
    it("should handle GetProfiles and return all cameras", async () => {
      const response = await soapRequest(
        "/onvif/media_service",
        '<GetProfiles xmlns="http://www.onvif.org/ver10/media/wsdl"/>'
      );

      expect(response).toContain("GetProfilesResponse");
      expect(response).toContain('<Profiles token="profile_');
      expect(response).toContain("<tt:Encoding>H264</tt:Encoding>");
    });

    it("should handle GetStreamUri", async () => {
      const response = await soapRequest(
        "/onvif/media_service",
        `<GetStreamUri xmlns="http://www.onvif.org/ver10/media/wsdl">
          <ProfileToken>profile_cam1</ProfileToken>
          <Protocol>RTSP</Protocol>
        </GetStreamUri>`
      );

      expect(response).toContain("GetStreamUriResponse");
      expect(response).toContain("<tt:Uri>rtsp://");
      expect(response).toContain("<tt:InvalidAfterConnect>false</tt:InvalidAfterConnect>");
    });

    it("should expose a video source matching the profile source token", async () => {
      const profiles = await soapRequest("/onvif/media_service",
        '<GetProfiles xmlns="http://www.onvif.org/ver10/media/wsdl"/>');
      const sources = await soapRequest("/onvif/media_service",
        '<GetVideoSources xmlns="http://www.onvif.org/ver10/media/wsdl"/>');
      const token = profiles.match(/<tt:SourceToken>([^<]+)<\/tt:SourceToken>/)?.[1];
      expect(token).toBeTruthy();
      expect(sources).toContain(`<VideoSources token="${token}">`);
      expect(sources).toContain("<tt:Resolution>");
    });
  });

  describe("Error Handling", () => {
    it("should reject requests without SOAP action", async () => {
      const response = await fetch(`${BASE_URL}/onvif/device_service`, {
        method: "POST",
        headers: { "Content-Type": "application/soap+xml" },
        body: "invalid soap",
      });

      expect(response.status).toBe(400);
      expect(await response.text()).toContain("Invalid SOAP request");
    });

    it("should reject unsupported actions", async () => {
      const response = await soapRequest(
        "/onvif/device_service",
        '<UnsupportedAction xmlns="http://www.onvif.org/ver10/device/wsdl"/>'
      );

      expect(response).toContain("Unsupported Device action");
    });
  });
});

const base = { name: "Patio", port: 8080, rtspUrl: "rtsp://example.local/stream" };

function mediaRequest(cameras: Camera[], action: string) {
  const controller = new MediaController({ cameras, host: "localhost", rtspPort: 8554 });
  const app = new Hono().route("/onvif/media_service", createMediaRoutes(controller));
  return app.request(
    "/onvif/media_service",
    soapRequestOptions(`<trt:${action} xmlns:trt="http://www.onvif.org/ver10/media/wsdl"/>`)
  );
}

it("returns an encoded name scope and XML-escaped display names over SOAP", async () => {
  const name = `Front & Garden <"Pokój"> '100%' / %20`;
  const camera = new Camera({ ...base, id: "garden", name, metadata: { enabled: false } });
  const controller = new DeviceController({
    host: "localhost", port: camera.port, cameraId: camera.id, cameraName: camera.name,
  });
  const app = new Hono().route("/onvif/device_service", createDeviceRoutes(controller));

  async function deviceResponse(action: string) {
    const response = await app.request(
      "/onvif/device_service",
      soapRequestOptions(`<tds:${action} xmlns:tds="http://www.onvif.org/ver10/device/wsdl"/>`)
    );
    expect(response.status).toBe(200);
    return response.text();
  }

  const scopes = await deviceResponse("GetScopes");
  expect(scopes).toContain("<s:Body>");
  expect(scopes).toContain('xmlns:tds="http://www.onvif.org/ver10/device/wsdl"');
  expect(scopes).toContain('xmlns:tt="http://www.onvif.org/ver10/schema"');
  expect(scopes.match(/<tt:ScopeItem>([^<]+)<\/tt:ScopeItem>/g)).toEqual([
    "<tt:ScopeItem>onvif://www.onvif.org/type/video_encoder</tt:ScopeItem>",
    "<tt:ScopeItem>onvif://www.onvif.org/Profile/Streaming</tt:ScopeItem>",
    "<tt:ScopeItem>onvif://www.onvif.org/name/Front%20%26%20Garden%20%3C%22Pok%C3%B3j%22%3E%20%27100%25%27%20%2F%20%2520</tt:ScopeItem>",
  ]);

  const escapedName = "Front &amp; Garden &lt;&quot;Pokój&quot;&gt; &apos;100%&apos; / %20";
  const deviceInfo = await deviceResponse("GetDeviceInformation");
  expect(deviceInfo).toContain(`<Model>${escapedName}</Model>`);
  expect(deviceInfo).toContain("<SerialNumber>garden</SerialNumber>");
  expect(deviceInfo).toContain("<HardwareId>garden</HardwareId>");

  const profiles = await mediaRequest([camera], "GetProfiles");
  expect(profiles.status).toBe(200);
  expect(await profiles.text()).toContain(`<tt:Name>${escapedName}</tt:Name>`);
});

describe("ONVIF audio metadata", () => {
  const metadata = { enabled: false };
  const videoOnly = new Camera({ ...base, id: "video", metadata });
  const withAudio = new Camera({
    ...base, id: "audio", metadata, audio: { enabled: true, bitrate: 48, channels: 2 },
  });

  async function readyMediaRequest(action: string) {
    const response = await mediaRequest([videoOnly, withAudio], action);
    expect(response.status).toBe(200);
    return response.text();
  }

  it("adds linked audio configurations to enabled profiles only", async () => {
    const response = await readyMediaRequest("GetProfiles");
    expect(response).toContain('<Profiles token="profile_video" fixed="true">');
    expect(response).not.toContain('token="asc_video"');
    expect(response).not.toContain('token="aec_video"');
    expect(response).toContain('<tt:AudioSourceConfiguration token="asc_audio">');
    expect(response).toContain("<tt:SourceToken>as_audio</tt:SourceToken>");
    expect(response).toContain('<tt:AudioEncoderConfiguration token="aec_audio">');
    expect(response).toContain("<tt:Encoding>AAC</tt:Encoding>");
    expect(response).toContain("<tt:Bitrate>48</tt:Bitrate>");
    expect(response).toContain("<tt:SampleRate>16</tt:SampleRate>");
  });

  it("lists the matching source token and its channel count", async () => {
    const response = await readyMediaRequest("GetAudioSources");
    expect(response).toContain("<GetAudioSourcesResponse");
    expect(response).toContain('<AudioSources token="as_audio">');
    expect(response).toContain("<tt:Channels>2</tt:Channels>");
    expect(response).not.toContain("as_video");
  });
});

describe("ONVIF media requests during initialization", () => {
  const detected: StreamMetadata = {
    video: { encoding: "H264", width: 2560, height: 1920 },
    audio: { encoding: "AAC", sampleRate: 16000, channels: 1 },
  };

  it.each(["GetProfiles", "GetVideoSources", "GetAudioSources"])("returns a retryable fault for pending %s", async (action) => {
    const camera = new Camera({ ...base, id: "pending" });
    const response = await mediaRequest([camera], action);
    expect(response.status).toBe(503);
    expect(response.headers.get("Retry-After")).toBe("1");
    const xml = await response.text();
    expect(xml).toContain("<s:Fault");
    expect(xml).not.toContain(`${action}Response`);
  });

  it("only lists cameras that have metadata or have reached the readiness timeout", async () => {
    const ready = new Camera({ ...base, id: "ready", audio: { enabled: true } });
    const pending = new Camera({ ...base, id: "pending", audio: { enabled: true } });
    ready.updateStreamMetadata(detected);
    const cameras = [pending, ready];

    const profiles = await mediaRequest(cameras, "GetProfiles");
    expect(profiles.status).toBe(200);
    const xml = await profiles.text();
    expect(xml).toContain('token="profile_ready"');
    expect(xml).toContain("<tt:Width>2560</tt:Width>");
    expect(xml).not.toContain('token="profile_pending"');
    expect(await (await mediaRequest(cameras, "GetAudioSources")).text()).not.toContain("as_pending");

    pending.markMetadataTimedOut();
    const afterTimeout = await mediaRequest(cameras, "GetProfiles");
    expect(afterTimeout.status).toBe(200);
    expect(await afterTimeout.text()).toContain('token="profile_pending"');
  });
});

describe("ONVIF SOAP routes and token references", () => {
  const name = 'Entry & Garage';
  const camera = new Camera({ ...base, id: "garage&drive", name,
    audio: { enabled: true, bitrate: 48 }, video: { frameRate: 30 } });
  const pending = new Camera({ ...base, id: "waiting" });
  camera.updateStreamMetadata({
    video: { encoding: "H264", width: 2560, height: 1440, frameRate: 24, bitrate: 3200, h264Profile: "High" },
    audio: { encoding: "AAC", sampleRate: 48000, bitrate: 64, channels: 2 },
  });
  const camera2 = new Camera({ ...base, id: "other", metadata: { enabled: false } });
  const mediaController = new MediaController({ cameras: [camera2, camera, pending], host: "localhost", rtspPort: 8554 });
  const deviceController = new DeviceController({ host: "localhost", port: 8080, cameraId: camera.id, cameraName: name });
  const app = new Hono()
    .route("/onvif/media_service", createMediaRoutes(mediaController))
    .route("/onvif/device_service", createDeviceRoutes(deviceController));

  function media(body: string) {
    return app.request("/onvif/media_service", soapRequestOptions(
      body.replace(/^(<m:[\w]+)/, '$1 xmlns:m="http://www.onvif.org/ver10/media/wsdl"')
    ));
  }

  it("uses the same profile, video and audio configuration tokens across responses", async () => {
    const profiles = await (await media("<m:GetProfiles/>")).text();
    const profileToken = profiles.match(/<Profiles token="(profile_garage[^"]+)"/)?.[1];
    expect(profileToken).toBe("profile_garage&amp;drive");
    const profile = await (await media(
      `<m:GetProfile><m:ProfileToken>${profileToken}</m:ProfileToken></m:GetProfile>`)).text();
    const profileContents = profiles.match(/<Profiles token="profile_garage[^"]+" fixed="true">([\s\S]*?)<\/Profiles>/)?.[1];
    expect(profileContents).toBeTruthy();
    expect(profile).toContain(`<Profile token="${profileToken}" fixed="true">${profileContents}</Profile>`);
    for (const token of ["vsc_", "vec_", "asc_", "aec_"]) {
      expect(profile).toContain(`token="${token}garage&amp;drive"`);
    }
    const video = await (await media("<m:GetVideoSources/>")).text();
    const audio = await (await media("<m:GetAudioSources/>")).text();
    expect(video).toContain('<VideoSources token="vs_garage&amp;drive">');
    expect(profile).toContain("<tt:SourceToken>vs_garage&amp;drive</tt:SourceToken>");
    expect(audio).toContain('<AudioSources token="as_garage&amp;drive">');
    expect(profile).toContain("<tt:SourceToken>as_garage&amp;drive</tt:SourceToken>");
    expect(video).toContain("<tt:Framerate>30</tt:Framerate>");
    expect(video).toContain("<tt:Width>2560</tt:Width>");
    expect(audio).toContain("<tt:Channels>2</tt:Channels>");
    expect(profile).toContain("<tt:FrameRateLimit>30</tt:FrameRateLimit>");
    expect(profile).toContain("<tt:BitrateLimit>3200</tt:BitrateLimit>");
    expect(profile).toContain("<tt:H264Profile>High</tt:H264Profile>");
    expect(profile).toContain("<tt:SampleRate>48</tt:SampleRate>");
    expect(profile).toContain("<tt:Bitrate>48</tt:Bitrate>");

    const stream = await media(`<m:GetStreamUri xmlns:tt="http://www.onvif.org/ver10/schema">
      <m:StreamSetup><tt:Stream>RTP-Unicast</tt:Stream><tt:Transport><tt:Protocol>RTSP</tt:Protocol></tt:Transport></m:StreamSetup>
      <m:ProfileToken>${profileToken}</m:ProfileToken>
    </m:GetStreamUri>`);
    expect(stream.status).toBe(200);
    expect(await stream.text()).toContain("<tt:Uri>rtsp://localhost:8554/garage&amp;drive</tt:Uri>");
  });

  it("returns retryable GetProfile faults for a requested pending camera", async () => {
    const response = await media("<m:GetProfile><m:ProfileToken>profile_waiting</m:ProfileToken></m:GetProfile>");
    expect(response.status).toBe(503);
    expect(response.headers.get("Retry-After")).toBe("1");
  });

  it("accepts legacy clients that qualify nested stream setup fields with the service namespace", async () => {
    const response = await app.request("/onvif/media_service",
      soapRequestOptions(`<GetStreamUri xmlns="http://www.onvif.org/ver10/media/wsdl">
        <StreamSetup><Stream>RTP-Unicast</Stream><Transport><Protocol>RTSP</Protocol></Transport></StreamSetup>
        <ProfileToken>profile_other</ProfileToken>
      </GetStreamUri>`));
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("<tt:Uri>rtsp://localhost:8554/other</tt:Uri>");
  });

  it("faults instead of routing an injected or unknown profile token to another stream", async () => {
    const response = await media(`<m:GetStreamUri><m:ProfileToken>&lt;injected/&gt;</m:ProfileToken></m:GetStreamUri>`);
    expect(response.status).toBe(400);
    const xml = await response.text();
    expect(xml).toContain("ter:NoProfile");
    expect(xml).not.toContain("<injected/>");
    expect(xml).not.toContain("rtsp://");
  });

  it("rejects an explicit unsupported transport and does not offer a fake snapshot URI", async () => {
    const response = await media(`<m:GetStreamUri xmlns:tt="http://www.onvif.org/ver10/schema">
      <m:StreamSetup><tt:Stream>RTP-Unicast</tt:Stream><tt:Transport><tt:Protocol>HTTP</tt:Protocol></tt:Transport></m:StreamSetup>
      <m:ProfileToken>profile_other</m:ProfileToken>
    </m:GetStreamUri>`);
    expect(await response.text()).toContain("ter:InvalidStreamSetup");
    const snapshot = await media("<m:GetSnapshotUri/>");
    expect(snapshot.status).toBe(500);
    expect(await snapshot.text()).toContain("ter:ActionNotSupported");
  });

  it("answers SOAP 1.1 requests and faults using the SOAP 1.1 envelope and media type", async () => {
    const ns = "http://schemas.xmlsoap.org/soap/envelope/";
    const soap11 = async (action: string) => app.request("/onvif/media_service", {
      method: "POST",
      headers: { "Content-Type": "text/xml", SOAPAction: `"http://www.onvif.org/ver10/media/wsdl/${action}"` },
      body: `<soap:Envelope xmlns:soap="${ns}"><soap:Body><${action}/></soap:Body></soap:Envelope>`,
    });
    const good = await soap11("GetProfiles");
    expect(good.status).toBe(200);
    expect(good.headers.get("Content-Type")).toContain("text/xml");
    expect(await good.text()).toContain(`xmlns:s="${ns}"`);
    const fault = await soap11("Unsupported");
    expect(fault.status).toBe(500);
    expect(fault.headers.get("Content-Type")).toContain("text/xml");
    expect(await fault.text()).toContain("<faultcode>s:Client</faultcode>");
  });

  it("honors capability requests and advertises only the device and media endpoints", async () => {
    const response = await app.request("/onvif/device_service",
      soapRequestOptions("<GetServices><IncludeCapability>0</IncludeCapability></GetServices>"));
    const services = await response.text();
    expect((services.match(/<Service>/g) ?? []).length).toBe(2);
    expect(services).toContain("<Namespace>http://www.onvif.org/ver10/device/wsdl</Namespace>");
    expect(services).toContain("<Namespace>http://www.onvif.org/ver10/media/wsdl</Namespace>");
    expect(services).not.toContain("<Capabilities>");
    const caps = await app.request("/onvif/device_service",
      soapRequestOptions("<GetCapabilities><Category>Media</Category></GetCapabilities>"));
    const xml = await caps.text();
    expect(xml).toContain("<tt:RTP_RTSP_TCP>true</tt:RTP_RTSP_TCP>");
    expect(xml).not.toMatch(/<tt:(Device|PTZ|Events|Analytics)>/);
  });
});
