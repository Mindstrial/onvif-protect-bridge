import { envelope } from "../../utils/envelope";
import { escapeXml } from "../../utils/escapeXml";
import { DEVICE_NS, MEDIA_NS } from "../../utils/soapParser";
import { mediaCapabilities } from "../media/getServiceCapabilities";

interface GetServicesParams {
  host: string;
  port: number;
  includeCapability: boolean;
}

const deviceCapabilities = `<tds:Capabilities xmlns:tds="${DEVICE_NS}">
  <tds:Network/>
  <tds:Security UsernameToken="false" HttpDigest="false"/>
  <tds:System DiscoveryResolve="false" DiscoveryBye="false" RemoteDiscovery="false"
    NetworkConfigNotSupported="true" UserConfigNotSupported="true"/>
</tds:Capabilities>`;

export function getDeviceServiceCapabilities(): string {
  return envelope(`<GetServiceCapabilitiesResponse xmlns="${DEVICE_NS}">
  ${deviceCapabilities}
</GetServiceCapabilitiesResponse>`);
}

export function getServices({ host, port, includeCapability }: GetServicesParams): string {
  const base = escapeXml(`http://${host}:${port}/onvif`);
  const services = [
    { namespace: DEVICE_NS, endpoint: "device_service", capabilities: deviceCapabilities },
    { namespace: MEDIA_NS, endpoint: "media_service", capabilities: mediaCapabilities(1) },
  ];
  return envelope(`
<GetServicesResponse xmlns="${DEVICE_NS}" xmlns:tt="http://www.onvif.org/ver10/schema">
${services.map(({ namespace, endpoint, capabilities }) => `  <Service>
    <Namespace>${namespace}</Namespace>
    <XAddr>${base}/${endpoint}</XAddr>${includeCapability ? `
    <Capabilities>${capabilities}</Capabilities>` : ""}
    <Version><tt:Major>2</tt:Major><tt:Minor>0</tt:Minor></Version>
  </Service>`).join("\n")}
</GetServicesResponse>`);
}
