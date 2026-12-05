import { Camera } from "../../domain/Camera";
import { envelope } from "../../utils/envelope";
import { escapeXml } from "../../utils/escapeXml";

export function getAudioSources(cameras: Camera[]): string {
  const sources = cameras
    .map((camera) => {
      const { audio } = camera;
      if (!audio) return "";
      return `
  <AudioSources token="${escapeXml(camera.audioSourceToken)}">
    <tt:Channels>${audio.channels}</tt:Channels>
  </AudioSources>`;
    })
    .join("");

  return envelope(`
<GetAudioSourcesResponse xmlns="http://www.onvif.org/ver10/media/wsdl" xmlns:tt="http://www.onvif.org/ver10/schema">${sources}
</GetAudioSourcesResponse>`);
}
