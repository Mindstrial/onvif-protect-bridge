import { envelope } from "../../utils/envelope";

export function mediaCapabilities(maxProfiles: number): string {
  return `<trt:Capabilities xmlns:trt="http://www.onvif.org/ver10/media/wsdl" SnapshotUri="false">
  <trt:ProfileCapabilities MaximumNumberOfProfiles="${maxProfiles}"/>
  <trt:StreamingCapabilities RTPMulticast="false" RTP_TCP="false" RTP_RTSP_TCP="true"/>
</trt:Capabilities>`;
}

export function getMediaServiceCapabilities(maxProfiles: number): string {
  return envelope(`<GetServiceCapabilitiesResponse xmlns="http://www.onvif.org/ver10/media/wsdl">
  ${mediaCapabilities(maxProfiles)}
</GetServiceCapabilitiesResponse>`);
}
