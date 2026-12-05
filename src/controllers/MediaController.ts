import { Context } from "hono";
import { Camera } from "../domain/Camera";
import { getProfiles } from "../services/media/getProfiles";
import { getVideoSources } from "../services/media/getVideoSources";
import { getAudioSources } from "../services/media/getAudioSources";
import { getStreamUri } from "../services/media/getStreamUri";
import { getSnapshotUri } from "../services/media/getSnapshotUri";
import { envelope } from "../utils/envelope";

type MediaAction =
  | "GetProfiles"
  | "GetVideoSources"
  | "GetAudioSources"
  | "GetStreamUri"
  | "GetSnapshotUri";

interface MediaControllerParams {
  cameras: Camera[];
  host: string;
  rtspPort: number;
}

export class MediaController {
  constructor(private params: MediaControllerParams) {}

  handle(action: string, c: Context): Response | null {
    console.log(`Handling: ${action}`);

    switch (action as MediaAction) {
      case "GetProfiles":
        return this.metadataResponse(c, getProfiles);
      case "GetVideoSources":
        return this.metadataResponse(c, getVideoSources);
      case "GetAudioSources":
        return this.metadataResponse(c, getAudioSources);
      case "GetStreamUri":
        return this.getStreamUri(c);
      case "GetSnapshotUri":
        return this.getSnapshotUri(c);
      default:
        return null;
    }
  }

  private soapResponse(c: Context, xml: string): Response {
    return c.body(xml, 200, {
      "Content-Type": "application/soap+xml",
    });
  }

  private profileTokenFromBody(c: Context): string {
    const body: string = c.get("soapBody") ?? "";
    const match = body.match(/<ProfileToken[^>]*>([^<]+)<\/ProfileToken>/);
    return match?.[1] ?? this.params.cameras[0].profileToken;
  }

  private metadataResponse(c: Context, render: (cameras: Camera[]) => string): Response {
    const cameras = this.params.cameras.filter((camera) => camera.discoverable);
    if (cameras.length === 0 && this.params.cameras.length > 0) {
      return c.body(envelope(`
<s:Fault>
  <s:Code><s:Value>s:Receiver</s:Value></s:Code>
  <s:Reason><s:Text xml:lang="en">Camera stream metadata is initializing. Retry this request.</s:Text></s:Reason>
</s:Fault>`), 503, {
        "Content-Type": "application/soap+xml",
        "Retry-After": "1",
        "Cache-Control": "no-store",
      });
    }

    return this.soapResponse(c, render(cameras));
  }

  private getStreamUri(c: Context): Response {
    return this.soapResponse(
      c,
      getStreamUri(
        this.params.cameras,
        this.profileTokenFromBody(c),
        this.params.host,
        this.params.rtspPort
      )
    );
  }

  private getSnapshotUri(c: Context): Response {
    return this.soapResponse(
      c,
      getSnapshotUri(
        this.params.cameras,
        this.profileTokenFromBody(c),
        this.params.host,
        this.params.rtspPort
      )
    );
  }
}
