import { envelope } from "../../utils/envelope";
import { escapeXml } from "../../utils/escapeXml";
import { Camera } from "../../domain/Camera";

export function getStreamUri(camera: Camera, host: string, rtspPort: number): string {
  return envelope(`
<GetStreamUriResponse xmlns="http://www.onvif.org/ver10/media/wsdl" xmlns:tt="http://www.onvif.org/ver10/schema">
  <MediaUri>
    <tt:Uri>${escapeXml(camera.rtspUri(host, rtspPort))}</tt:Uri>
    <tt:InvalidAfterConnect>false</tt:InvalidAfterConnect>
    <tt:InvalidAfterReboot>false</tt:InvalidAfterReboot>
    <tt:Timeout>PT0S</tt:Timeout>
  </MediaUri>
</GetStreamUriResponse>`);
}
