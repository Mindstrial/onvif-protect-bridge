import { envelope } from "../../utils/envelope";
import { Camera } from "../../domain/Camera";
import { escapeXml } from "../../utils/escapeXml";

export function getProfiles(cameras: Camera[]): string {
  const profiles = cameras
    .map((camera) => {
      const { audio, video } = camera;
      const id = escapeXml(camera.id);
      return `
  <Profiles token="${escapeXml(camera.profileToken)}"${audio ? ' xmlns:tt="http://www.onvif.org/ver10/schema"' : ""}>
    <Name>${escapeXml(camera.name)}</Name>

    <VideoSourceConfiguration token="vsc_${id}">
      <Name>VideoSource</Name>
      <SourceToken>${escapeXml(camera.videoSourceToken)}</SourceToken>
      <Bounds x="0" y="0" width="${video.width}" height="${video.height}"/>
    </VideoSourceConfiguration>${audio ? `

    <tt:AudioSourceConfiguration token="asc_${id}">
      <tt:Name>AudioSource</tt:Name>
      <tt:UseCount>1</tt:UseCount>
      <tt:SourceToken>${escapeXml(camera.audioSourceToken)}</tt:SourceToken>
    </tt:AudioSourceConfiguration>` : ""}${video.encoding ? `

    <VideoEncoderConfiguration token="vec_${id}">
      <Name>${video.encoding}</Name>
      <Encoding>${video.encoding}</Encoding>
      <Resolution>
        <Width>${video.width}</Width>
        <Height>${video.height}</Height>
      </Resolution>
      <RateControl>
        <FrameRateLimit>${video.frameRate}</FrameRateLimit>
        <EncodingInterval>1</EncodingInterval>
        <BitrateLimit>${video.bitrate}</BitrateLimit>
      </RateControl>${video.encoding === "H264" && video.h264Profile ? `
      <H264>
        <GovLength>50</GovLength>
        <H264Profile>${video.h264Profile}</H264Profile>
      </H264>` : ""}
    </VideoEncoderConfiguration>` : ""}${audio ? `

    <tt:AudioEncoderConfiguration token="aec_${id}">
      <tt:Name>${audio.encoding}</tt:Name>
      <tt:UseCount>1</tt:UseCount>
      <tt:Encoding>${audio.encoding}</tt:Encoding>
      <tt:Bitrate>${audio.bitrate}</tt:Bitrate>
      <tt:SampleRate>${Math.max(1, Math.round(audio.sampleRate / 1000))}</tt:SampleRate>
      <tt:Multicast>
        <tt:Address>
          <tt:Type>IPv4</tt:Type>
          <tt:IPv4Address>0.0.0.0</tt:IPv4Address>
        </tt:Address>
        <tt:Port>0</tt:Port>
        <tt:TTL>0</tt:TTL>
        <tt:AutoStart>false</tt:AutoStart>
      </tt:Multicast>
      <tt:SessionTimeout>PT60S</tt:SessionTimeout>
    </tt:AudioEncoderConfiguration>` : ""}
  </Profiles>`;
    })
    .join("\n");

  return envelope(`
<GetProfilesResponse xmlns="http://www.onvif.org/ver10/media/wsdl">
${profiles}
</GetProfilesResponse>`);
}
