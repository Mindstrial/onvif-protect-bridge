import { Camera } from "../../domain/Camera";
import { envelope } from "../../utils/envelope";
import { escapeXml } from "../../utils/escapeXml";

export function getAudioSources(cameras: Camera[]): string {
  const sources = cameras
    .flatMap((camera) => camera.audio ? [`
  <AudioSources token="${escapeXml(camera.audioSourceToken)}">
    <tt:Channels>${camera.audio.channels}</tt:Channels>
  </AudioSources>`] : [])
    .join("");

  return envelope(`
<GetAudioSourcesResponse xmlns="http://www.onvif.org/ver10/media/wsdl" xmlns:tt="http://www.onvif.org/ver10/schema">${sources}
</GetAudioSourcesResponse>`);
}
