import { envelope } from "../../utils/envelope";
import { Camera } from "../../domain/Camera";
import { escapeXml } from "../../utils/escapeXml";

export function getProfiles(cameras: Camera[]): string {
  const profiles = cameras
    .map((camera) => {
      const { audio } = camera;
      const id = escapeXml(camera.id);
      return `
  <Profiles token="${escapeXml(camera.profileToken)}"${audio ? ' xmlns:tt="http://www.onvif.org/ver10/schema"' : ""}>
    <Name>${escapeXml(camera.name)}</Name>

    <VideoSourceConfiguration token="vsc_${id}">
      <Name>VideoSource</Name>
      <SourceToken>vs_${id}</SourceToken>
      <Bounds x="0" y="0" width="704" height="576"/>
    </VideoSourceConfiguration>${audio ? `

    <tt:AudioSourceConfiguration token="asc_${id}">
      <tt:Name>AudioSource</tt:Name>
      <tt:UseCount>1</tt:UseCount>
      <tt:SourceToken>${escapeXml(camera.audioSourceToken)}</tt:SourceToken>
    </tt:AudioSourceConfiguration>` : ""}

    <VideoEncoderConfiguration token="vec_${id}">
      <Name>H264</Name>
      <Encoding>H264</Encoding>
      <Resolution>
        <Width>704</Width>
        <Height>576</Height>
      </Resolution>
      <RateControl>
        <FrameRateLimit>25</FrameRateLimit>
        <EncodingInterval>1</EncodingInterval>
        <BitrateLimit>2048</BitrateLimit>
      </RateControl>
      <H264>
        <GovLength>50</GovLength>
        <H264Profile>Baseline</H264Profile>
      </H264>
    </VideoEncoderConfiguration>${audio ? `

    <tt:AudioEncoderConfiguration token="aec_${id}">
      <tt:Name>${audio.encoding}</tt:Name>
      <tt:UseCount>1</tt:UseCount>
      <tt:Encoding>${audio.encoding}</tt:Encoding>
      <tt:Bitrate>${audio.bitrate}</tt:Bitrate>
      <tt:SampleRate>${audio.sampleRate / 1000}</tt:SampleRate>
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
