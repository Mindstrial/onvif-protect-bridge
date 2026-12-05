import { envelope } from "../../utils/envelope";
import { escapeXml } from "../../utils/escapeXml";

export function getDeviceInformation(cameraId: string, cameraName: string): string {
  return envelope(`
<GetDeviceInformationResponse xmlns="http://www.onvif.org/ver10/device/wsdl">
  <Manufacturer>RTSP Bridge</Manufacturer>
  <Model>${escapeXml(cameraName)}</Model>
  <FirmwareVersion>1.0</FirmwareVersion>
  <SerialNumber>${escapeXml(cameraId)}</SerialNumber>
  <HardwareId>${escapeXml(cameraId)}</HardwareId>
</GetDeviceInformationResponse>`);
}
