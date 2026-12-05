import { Camera } from "../../domain/Camera";
import { envelope } from "../../utils/envelope";
import { escapeXml } from "../../utils/escapeXml";

export function getVideoSources(cameras: Camera[]): string {
  const sources = cameras.map((camera) => {
    const { frameRate, width, height } = camera.video;
    return `
  <VideoSources token="${escapeXml(camera.videoSourceToken)}">
    <tt:Framerate>${frameRate}</tt:Framerate>
    <tt:Resolution>
      <tt:Width>${width}</tt:Width>
      <tt:Height>${height}</tt:Height>
    </tt:Resolution>
  </VideoSources>`;
  }).join("");

  return envelope(`
<GetVideoSourcesResponse xmlns="http://www.onvif.org/ver10/media/wsdl" xmlns:tt="http://www.onvif.org/ver10/schema">${sources}
</GetVideoSourcesResponse>`);
}
