import type { Context } from "hono";
import { Camera } from "../domain/Camera";
import { getProfile, getProfiles } from "../services/media/getProfiles";
import { getVideoSources } from "../services/media/getVideoSources";
import { getAudioSources } from "../services/media/getAudioSources";
import { getStreamUri } from "../services/media/getStreamUri";
import { getMediaServiceCapabilities } from "../services/media/getServiceCapabilities";
import { MEDIA_NS, ONVIF_SCHEMA_NS, operationParameter, parameterElement, type XmlElement } from "../utils/soapParser";
import { soapFault, soapResponse } from "../utils/soapResponse";

interface MediaControllerParams {
  cameras: Camera[];
  host: string;
  rtspPort: number;
}

export class MediaController {
  constructor(private params: MediaControllerParams) {}

  handle(operation: XmlElement, c: Context): Response | null {
    console.log(`Handling: ${operation.local}`);

    switch (operation.local) {
      case "GetProfiles":
        return this.metadataResponse(c, getProfiles);
      case "GetVideoSources":
        return this.metadataResponse(c, getVideoSources);
      case "GetAudioSources":
        return this.metadataResponse(c, getAudioSources);
      case "GetProfile":
      case "GetStreamUri":
        return this.profileResponse(c, operation);
      case "GetServiceCapabilities":
        return soapResponse(c, getMediaServiceCapabilities(this.params.cameras.length));
      case "GetSnapshotUri":
        return soapFault(c, "JPEG snapshots are unavailable", {
          status: 500, code: "Receiver", subcode: "ActionNotSupported",
        });
      default:
        return null;
    }
  }

  private metadataPending(c: Context): Response {
    return soapFault(c, "Camera stream metadata is initializing. Retry this request.", {
      code: "Receiver", status: 503,
    });
  }

  private metadataResponse(c: Context, render: (cameras: Camera[]) => string): Response {
    const cameras = this.params.cameras.filter((camera) => camera.discoverable);
    if (cameras.length === 0 && this.params.cameras.length > 0) return this.metadataPending(c);
    return soapResponse(c, render(cameras));
  }

  private profileResponse(c: Context, operation: XmlElement): Response {
    let token: string | undefined;
    try {
      token = operationParameter(operation, "ProfileToken", MEDIA_NS);
    } catch (error) {
      return soapFault(c, (error as Error).message, { subcode: "InvalidArgVal" });
    }
    const { cameras } = this.params;
    const streamUri = operation.local === "GetStreamUri";
    // Legacy clients can omit the stream URI token for the usual single-camera endpoint.
    const camera = token === undefined && streamUri && cameras.length === 1
      ? cameras[0]
      : cameras.find((candidate) => candidate.profileToken === token);
    if (!camera) return soapFault(c, "Unknown or missing profile token", { subcode: "NoProfile" });

    if (streamUri) return this.streamUriResponse(c, operation, camera);
    if (!camera.discoverable) return this.metadataPending(c);
    return soapResponse(c, getProfile(camera));
  }

  private streamUriResponse(c: Context, operation: XmlElement, camera: Camera): Response {
    try {
      const setup = parameterElement(operation, "StreamSetup", MEDIA_NS);
      if (setup) {
        // Some clients use the media service's default namespace for nested setup fields.
        const stream = operationParameter(setup, "Stream", ONVIF_SCHEMA_NS, MEDIA_NS)?.trim();
        const transport = parameterElement(setup, "Transport", ONVIF_SCHEMA_NS, MEDIA_NS);
        const protocol = transport && operationParameter(transport, "Protocol", ONVIF_SCHEMA_NS, MEDIA_NS)?.trim();
        if (stream === "RTP-Multicast") {
          return soapFault(c, "Multicast streaming is unavailable", { subcode: "InvalidMulticastSettings" });
        }
        if (stream !== "RTP-Unicast" || (protocol !== "UDP" && protocol !== "RTSP" && protocol !== "TCP") ||
            transport?.children.some((child) => child.local === "Tunnel")) {
          throw new Error("Unsupported stream setup");
        }
      }
    } catch (error) {
      return soapFault(c, (error as Error).message, { subcode: "InvalidStreamSetup" });
    }
    return soapResponse(c, getStreamUri(camera, this.params.host, this.params.rtspPort));
  }
}
