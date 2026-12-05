import { Hono } from "hono";
import { beforeAll, describe, expect, it } from "vitest";
import { MediaController } from "../src/controllers/MediaController";
import { Camera } from "../src/domain/Camera";
import { createMediaRoutes } from "../src/routes/media.routes";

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
      expect(response).toContain("<UTCDateTime>");
      expect(response).toContain("<Hour>");
      expect(response).toContain("<Year>");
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
      expect(response).toContain("<RTP_TCP>true</RTP_TCP>");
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
      expect(response).toContain("<Encoding>H264</Encoding>");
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
      expect(response).toContain("<Uri>rtsp://");
      expect(response).toContain("<InvalidAfterConnect>false</InvalidAfterConnect>");
    });

    it("should expose a video source matching the profile source token", async () => {
      const profiles = await soapRequest("/onvif/media_service",
        '<GetProfiles xmlns="http://www.onvif.org/ver10/media/wsdl"/>');
      const sources = await soapRequest("/onvif/media_service",
        '<GetVideoSources xmlns="http://www.onvif.org/ver10/media/wsdl"/>');
      const token = profiles.match(/<SourceToken>([^<]+)<\/SourceToken>/)?.[1];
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

describe("ONVIF audio metadata", () => {
  const base = { name: "Patio", port: 8080, rtspUrl: "rtsp://example.local/stream" };
  const videoOnly = new Camera({ ...base, id: "video" });
  const withAudio = new Camera({
    ...base,
    id: "audio",
    audio: { enabled: true, bitrate: 48, channels: 2 },
  });

  async function mediaRequest(cameras: Camera[], action: string) {
    const controller = new MediaController({ cameras, host: "localhost", rtspPort: 8554 });
    const app = new Hono().route("/onvif/media_service", createMediaRoutes(controller));
    const response = await app.request(
      "/onvif/media_service",
      soapRequestOptions(`<trt:${action} xmlns:trt="http://www.onvif.org/ver10/media/wsdl"/>`)
    );
    expect(response.status).toBe(200);
    return response.text();
  }

  it("adds linked audio configurations to enabled profiles only", async () => {
    const response = await mediaRequest([videoOnly, withAudio], "GetProfiles");
    expect(response).toContain('<Profiles token="profile_video">');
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
    const response = await mediaRequest([videoOnly, withAudio], "GetAudioSources");
    expect(response).toContain("<GetAudioSourcesResponse");
    expect(response).toContain('<AudioSources token="as_audio">');
    expect(response).toContain("<tt:Channels>2</tt:Channels>");
    expect(response).not.toContain("as_video");
  });
});
