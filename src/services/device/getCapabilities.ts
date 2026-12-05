import { envelope } from "../../utils/envelope";
import { escapeXml } from "../../utils/escapeXml";

interface GetCapabilitiesParams {
  host: string;
  port: number;
  categories: string[];
}

export function getCapabilities({ host, port, categories }: GetCapabilitiesParams): string {
  const base = escapeXml(`http://${host}:${port}/onvif`);
  const all = !categories.length || categories.includes("All");
  return envelope(`
<GetCapabilitiesResponse xmlns="http://www.onvif.org/ver10/device/wsdl" xmlns:tt="http://www.onvif.org/ver10/schema">
  <Capabilities>${all || categories.includes("Device") ? `
    <tt:Device>
      <tt:XAddr>${base}/device_service</tt:XAddr>
    </tt:Device>` : ""}${all || categories.includes("Media") ? `
    <tt:Media>
      <tt:XAddr>${base}/media_service</tt:XAddr>
      <tt:StreamingCapabilities>
        <tt:RTPMulticast>false</tt:RTPMulticast>
        <tt:RTP_TCP>false</tt:RTP_TCP>
        <tt:RTP_RTSP_TCP>true</tt:RTP_RTSP_TCP>
      </tt:StreamingCapabilities>
    </tt:Media>` : ""}
  </Capabilities>
</GetCapabilitiesResponse>`);
}
