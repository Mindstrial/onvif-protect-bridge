import { envelope } from "../../utils/envelope";
import { Camera } from "../../domain/Camera";
import { escapeXml } from "../../utils/escapeXml";

const unicastEncoderSettings = `
      <tt:Multicast>
        <tt:Address>
          <tt:Type>IPv4</tt:Type>
          <tt:IPv4Address>0.0.0.0</tt:IPv4Address>
        </tt:Address>
        <tt:Port>0</tt:Port>
        <tt:TTL>0</tt:TTL>
        <tt:AutoStart>false</tt:AutoStart>
      </tt:Multicast>
      <tt:SessionTimeout>PT60S</tt:SessionTimeout>`;

function renderProfile(camera: Camera, element: "Profiles" | "Profile"): string {
  const { audio, video } = camera;
  const id = escapeXml(camera.id);
  const name = escapeXml(Array.from(camera.name).slice(0, 64).join(""));
  return `
  <${element} token="${escapeXml(camera.profileToken)}" fixed="true">
    <tt:Name>${name}</tt:Name>

    <tt:VideoSourceConfiguration token="vsc_${id}">
      <tt:Name>VideoSource</tt:Name>
      <tt:UseCount>1</tt:UseCount>
      <tt:SourceToken>${escapeXml(camera.videoSourceToken)}</tt:SourceToken>
      <tt:Bounds x="0" y="0" width="${video.width}" height="${video.height}"/>
    </tt:VideoSourceConfiguration>${audio ? `

    <tt:AudioSourceConfiguration token="asc_${id}">
      <tt:Name>AudioSource</tt:Name>
      <tt:UseCount>1</tt:UseCount>
      <tt:SourceToken>${escapeXml(camera.audioSourceToken)}</tt:SourceToken>
    </tt:AudioSourceConfiguration>` : ""}${video.encoding ? `

    <tt:VideoEncoderConfiguration token="vec_${id}">
      <tt:Name>${video.encoding}</tt:Name>
      <tt:UseCount>1</tt:UseCount>
      <tt:Encoding>${video.encoding}</tt:Encoding>
      <tt:Resolution>
        <tt:Width>${video.width}</tt:Width>
        <tt:Height>${video.height}</tt:Height>
      </tt:Resolution>
      <tt:Quality>0</tt:Quality>
      <tt:RateControl>
        <tt:FrameRateLimit>${video.frameRate}</tt:FrameRateLimit>
        <tt:EncodingInterval>1</tt:EncodingInterval>
        <tt:BitrateLimit>${video.bitrate}</tt:BitrateLimit>
      </tt:RateControl>${video.encoding === "H264" && video.h264Profile ? `
      <tt:H264>
        <tt:GovLength>50</tt:GovLength>
        <tt:H264Profile>${video.h264Profile}</tt:H264Profile>
      </tt:H264>` : ""}${unicastEncoderSettings}
    </tt:VideoEncoderConfiguration>` : ""}${audio ? `

    <tt:AudioEncoderConfiguration token="aec_${id}">
      <tt:Name>${audio.encoding}</tt:Name>
      <tt:UseCount>1</tt:UseCount>
      <tt:Encoding>${audio.encoding}</tt:Encoding>
      <tt:Bitrate>${audio.bitrate}</tt:Bitrate>
      <tt:SampleRate>${Math.max(1, Math.round(audio.sampleRate / 1000))}</tt:SampleRate>${unicastEncoderSettings}
    </tt:AudioEncoderConfiguration>` : ""}
  </${element}>`;
}

const namespaces = 'xmlns="http://www.onvif.org/ver10/media/wsdl" xmlns:tt="http://www.onvif.org/ver10/schema"';

export function getProfiles(cameras: Camera[]): string {
  return envelope(`<GetProfilesResponse ${namespaces}>${cameras.map((camera) => renderProfile(camera, "Profiles")).join("")}
</GetProfilesResponse>`);
}

export function getProfile(camera: Camera): string {
  return envelope(`<GetProfileResponse ${namespaces}>${renderProfile(camera, "Profile")}
</GetProfileResponse>`);
}
