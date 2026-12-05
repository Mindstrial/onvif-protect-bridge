import { describe, expect, it } from "vitest";
import { Camera, type CameraConfig } from "../src/domain/Camera";
import { getProfiles } from "../src/services/media/getProfiles";
import { getVideoSources } from "../src/services/media/getVideoSources";
import { getAudioSources } from "../src/services/media/getAudioSources";
import { parseProbeOutput } from "../src/services/media/streamMetadataProbe";

const aac = {
  index: 1, codec_type: "audio", codec_name: "aac", profile: "LC",
  sample_rate: "16000", channels: 1,
};
const aqara = {
  index: 0, codec_type: "video", codec_name: "h264", profile: "Main",
  width: 1600, height: 1200, avg_frame_rate: "20/1", r_frame_rate: "20/1",
};
const reolink = {
  index: 0, codec_type: "video", codec_name: "h264", profile: "High",
  width: 2560, height: 1920, avg_frame_rate: "0/0", r_frame_rate: "40/1",
};

function fromProbe(output: object, config: Partial<CameraConfig> = {}) {
  const camera = new Camera({
    id: "cam1", name: "Fixture", port: 8080, rtspUrl: "rtsp://example.invalid/stream",
    audio: { enabled: true },
    ...config,
  });
  const parsed = parseProbeOutput(JSON.stringify(output));
  expect(parsed).toBeDefined();
  camera.updateStreamMetadata(parsed!);
  return camera;
}

describe("RTSP stream metadata", () => {
  it("reports the Aqara G410 metadata in all ONVIF media responses", () => {
    const camera = fromProbe({ streams: [aqara, { ...aac, bit_rate: "31999" }] });
    expect(camera.video).toEqual({
      encoding: "H264", width: 1600, height: 1200, frameRate: 20, bitrate: 2048, h264Profile: "Main",
    });
    expect(camera.audio).toEqual({ encoding: "AAC", sampleRate: 16000, channels: 1, bitrate: 32 });
    const profiles = getProfiles([camera]);
    expect(profiles).toContain('<tt:Bounds x="0" y="0" width="1600" height="1200"/>');
    expect(profiles).toContain("<tt:SourceToken>vs_cam1</tt:SourceToken>");
    expect(profiles).toContain("<tt:Width>1600</tt:Width>");
    expect(profiles).toContain("<tt:Height>1200</tt:Height>");
    expect(profiles).toContain("<tt:FrameRateLimit>20</tt:FrameRateLimit>");
    expect(profiles).toContain("<tt:H264Profile>Main</tt:H264Profile>");
    expect(profiles).toContain("<tt:SampleRate>16</tt:SampleRate>");
    expect(profiles).toContain("<tt:SourceToken>as_cam1</tt:SourceToken>");
    const videoSources = getVideoSources([camera]);
    expect(videoSources).toContain('<VideoSources token="vs_cam1">');
    expect(videoSources).toContain("<tt:Framerate>20</tt:Framerate>");
    expect(videoSources).toContain("<tt:Width>1600</tt:Width>");
    expect(videoSources).toContain("<tt:Height>1200</tt:Height>");
    expect(getAudioSources([camera])).toContain("<tt:Channels>1</tt:Channels>");
  });

  it("uses sampled Reolink timestamps over both frame-rate fields", () => {
    // A representative 20 FPS sample, including reordered packets and duplicate PTS.
    // The fixture does not assert a measured rate for the physical cameras.
    const times = Array.from({ length: 41 }, (_, i) => (i / 20).toFixed(6));
    [times[1], times[2]] = [times[2], times[1]];
    const packets = [...times, times[1], "N/A"].map((pts_time) => ({ stream_index: 0, pts_time }));
    packets.push({ stream_index: 1, pts_time: "1000.0000" });
    const camera = fromProbe({ streams: [{ ...reolink, avg_frame_rate: "40/1" }, aac], packets });
    expect(camera.video).toEqual({
      encoding: "H264", width: 2560, height: 1920, frameRate: 20, bitrate: 2048, h264Profile: "High",
    });
    expect(camera.audio?.bitrate).toBe(32);
  });

  it("keeps unavailable fields unknown until fallbacks are resolved", () => {
    const output = {
      streams: [{ ...reolink, bit_rate: "0" }, { ...aac, bit_rate: "N/A" }],
      packets: [{ stream_index: 0, pts_time: "0" }],
    };
    const parsed = parseProbeOutput(JSON.stringify(output));
    expect(parsed?.video.frameRate).toBeUndefined();
    expect(parsed?.video.bitrate).toBeUndefined();
    expect(parsed?.audio?.bitrate).toBeUndefined();
    const camera = fromProbe(output);
    expect(camera.video.frameRate).toBe(25);
    expect(camera.video.bitrate).toBe(2048);
    expect(camera.audio?.bitrate).toBe(32);
  });

  it("uses avg_frame_rate when valid and rounds for ONVIF", () => {
    const camera = fromProbe({ streams: [{ ...reolink, avg_frame_rate: "30000/1001", bit_rate: "4096000" }] });
    expect(camera.video.frameRate).toBe(30);
    expect(camera.video.bitrate).toBe(4096);
  });

  it("applies explicit overrides and resolves unspecified fields from the probe", () => {
    const camera = fromProbe({ streams: [aqara, { ...aac, channels: 2, sample_rate: "48000", bit_rate: "97000" }] }, {
      video: { width: 1920, frameRate: 15, bitrate: 5000, h264Profile: "High", encoding: "H264" },
      audio: { enabled: true, sampleRate: 24000, bitrate: 64, channels: 1, encoding: "AAC" },
    });
    expect(camera.video).toEqual({
      width: 1920, height: 1200, frameRate: 15, bitrate: 5000, h264Profile: "High", encoding: "H264",
    });
    expect(camera.audio).toEqual({ encoding: "AAC", sampleRate: 24000, bitrate: 64, channels: 1 });
    expect(getProfiles([camera])).toContain("<tt:SampleRate>24</tt:SampleRate>");
  });

  it("only exposes audio when enabled and present", () => {
    const videoOnly = fromProbe({ streams: [aqara] });
    const disabled = fromProbe({ streams: [aqara, aac] }, { audio: { enabled: false } });
    const byDefault = fromProbe({ streams: [aqara, aac] }, { audio: undefined });
    for (const camera of [videoOnly, disabled, byDefault]) {
      expect(getProfiles([camera])).not.toContain("AudioEncoderConfiguration");
      expect(getAudioSources([camera])).not.toContain('token="as_cam1"');
    }
  });

  it("omits unrepresentable codec configurations and H264 profiles", () => {
    const unsupported = fromProbe({ streams: [{ ...aqara, codec_name: "hevc" }, { ...aac, codec_name: "opus" }] }, {
      video: { encoding: "H264" }, audio: { enabled: true, encoding: "AAC" },
    });
    const profiles = getProfiles([unsupported]);
    expect(profiles).toContain("VideoSourceConfiguration");
    expect(profiles).not.toContain("VideoEncoderConfiguration");
    expect(profiles).not.toContain("AudioEncoderConfiguration");
    const unknownProfile = fromProbe({ streams: [{ ...aqara, profile: "High 10" }] });
    expect(getProfiles([unknownProfile])).toContain("<tt:Encoding>H264</tt:Encoding>");
    expect(getProfiles([unknownProfile])).not.toContain("<tt:H264Profile>");
  });

  it.each([
    ["mjpeg", "JPEG", "pcm_alaw", "G711"],
    ["mpeg4", "MPEG4", "adpcm_g726", "G726"],
    ["h264", "H264", "pcm_mulaw", "G711"],
  ])("maps %s and %s using ONVIF encodings", (videoCodec, videoEncoding, audioCodec, audioEncoding) => {
    const camera = fromProbe({ streams: [
      { ...aqara, codec_name: videoCodec },
      { ...aac, codec_name: audioCodec, sample_rate: "8000", channels: 2, bit_rate: "64000" },
    ] });
    expect(camera.video.encoding).toBe(videoEncoding);
    expect(camera.audio).toEqual({ encoding: audioEncoding, sampleRate: 8000, channels: 2, bitrate: 64 });
  });

  it("keeps detected sample rates in Hz and rounds to ONVIF integer kHz", () => {
    const camera = fromProbe({ streams: [aqara, { ...aac, sample_rate: "44100" }] });
    expect(camera.audio?.sampleRate).toBe(44100);
    expect(getProfiles([camera])).toContain("<tt:SampleRate>44</tt:SampleRate>");
  });

  it.each(["{broken", "null", "[]", "{}", '{"streams":[null]}', '{"streams":[{"codec_type":"video"}]}',
    JSON.stringify({ streams: [aac] })])("rejects malformed or unusable output %s", (output) => {
    expect(parseProbeOutput(output)).toBeUndefined();
  });
});
