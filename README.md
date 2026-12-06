# onvif-protect-bridge

An ONVIF bridge that makes RTSP camera streams appear as genuine IP cameras in UniFi Protect.

[GitHub Container Registry package](https://github.com/Mindstrial/onvif-protect-bridge/pkgs/container/onvif-protect-bridge)

## The Problem

UniFi Protect won't add cameras unless they respond to ONVIF discovery and serve compliant SOAP endpoints. It also deduplicates cameras by MAC address — so you can't fake multiple cameras from a single host using IP aliases.

## How It Works

Each camera runs as its own Docker container with a unique MAC address via [macvlan networking](https://docs.docker.com/network/drivers/macvlan/). From Protect's perspective, each container is a real camera on the LAN.

Inside each container:
- **mediamtx** restreams the upstream RTSP source (e.g. from a DVR) on port 8554
- **ffprobe** samples the local restream over RTSP/TCP to populate ONVIF media metadata
- **ONVIF HTTP server** answers `GetCapabilities`, `GetProfiles`, `GetStreamUri`, etc.
- **WS-Discovery** (UDP 3702) responds to Protect's multicast probes so cameras appear automatically

## Requirements

- Docker with macvlan support (Linux host recommended — works on Raspberry Pi, any x86 server)
- Your server must be on the same LAN as the UniFi Cloud Key / Dream Machine running Protect
- Upstream RTSP streams (e.g. from a DVR or NVR)

> **Mac:** macvlan requires [OrbStack](https://orbstack.dev). Set `NETWORK_INTERFACE=en0`.

## Quick Start

**1. Clone and configure**

```bash
git clone https://github.com/Mindstrial/onvif-protect-bridge.git
cd onvif-protect-bridge
cp .env.template .env
```

Edit `.env` with your RTSP URLs and network interface:

```env
NETWORK_INTERFACE=eth0          # your server's physical NIC (eno1, eth0, etc.)
CAM1_RTSP_URL=rtsp://admin:password@192.168.1.x:554/stream?channel=1
CAM2_RTSP_URL=rtsp://admin:password@192.168.1.x:554/stream?channel=2
# ... add as many as you need
```

**2. Set camera display names**

Open `docker-compose.yml` and keep one service per camera. Set each `CAMERA_NAME` to the name you want in Protect. Set the macvlan subnet and gateway to match your LAN, and give each camera an unused IP and a unique MAC address.

**3. Deploy**

The included `docker-compose.yml` defaults to `ghcr.io/mindstrial/onvif-protect-bridge:latest`. To pin all camera services to a published version, add an override to `.env`. Use a tag listed on the package page.

```env
BRIDGE_IMAGE=ghcr.io/mindstrial/onvif-protect-bridge:v1.2.3
```

To pin a single camera while the others use the shared default, edit its `image` in `docker-compose.yml`.

```yaml
services:
  cam1:
    image: ghcr.io/mindstrial/onvif-protect-bridge:v1.2.3
```

For a deployment pinned to a specific commit, set `BRIDGE_IMAGE` to `ghcr.io/mindstrial/onvif-protect-bridge:sha-<full-commit-sha>`, substituting the SHA from the package page. Repeat the commands below to update a deployment after changing its tag or when a new `latest` is published.

```bash
docker compose pull
docker compose up -d
```

For a private package, first run `docker login ghcr.io -u YOUR_GITHUB_USERNAME` and enter a classic personal access token with `read:packages`. The account must have read access to the package. Public GHCR images support anonymous pulls. [GHCR authentication](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry)

Protect will auto-discover the cameras via WS-Discovery within a minute. If they don't appear automatically, go to **Protect → Cameras → Add**.

## Adding or Removing Cameras

Copy an existing service block in `docker-compose.yml`, assign a new `ipv4_address` on your LAN subnet, a unique `mac_address` (see note below), and add the corresponding `CAM{n}_RTSP_URL` to `.env`. Redeploy with `docker compose up -d`.

> **Why `mac_address` is pinned:** Docker's macvlan driver assigns a new random MAC address to a container every time it's recreated (image update, config change, host reboot). UniFi Protect identifies physical devices by MAC address, so without a pinned `mac_address`, every container recreate makes Protect see what looks like new hardware — causing repeated re-adoption prompts and duplicate camera entries. Pinning a fixed `mac_address` per service keeps each camera's identity stable indefinitely. Use any locally-administered MAC (second hex digit of the first byte — `2`, `6`, `a`, or `e` — keeps it out of real vendor ranges) that's unique across your services.

## Deploying with Portainer

If you manage Docker via Portainer, you can deploy as a Stack without SSH access.

**1. Create the stack**

Go to **Portainer → Stacks → Add stack**. Give it a name (e.g. `onvif-protect-bridge`), then paste the contents of `docker-compose.yml` into the Web editor.

Update the `CAMERA_NAME` values in the editor to match your camera locations before deploying.

**2. Set environment variables**

Scroll down to the **Environment variables** section and add:

| Name | Example value |
|---|---|
| `BRIDGE_IMAGE` (optional) | `ghcr.io/mindstrial/onvif-protect-bridge:v1.2.3` |
| `NETWORK_INTERFACE` | `eth0` |
| `CAM1_RTSP_URL` | `rtsp://admin:password@192.168.1.x:554/stream?channel=1` |
| `CAM2_RTSP_URL` | `rtsp://admin:password@192.168.1.x:554/stream?channel=2` |
| `CAM3_RTSP_URL` | `rtsp://admin:password@192.168.1.x:554/stream?channel=3` |

Add one row per camera.

**3. Deploy**

Click **Deploy the stack**. Portainer will pull the selected GHCR image and start each container on its macvlan IP. For a private package, configure `ghcr.io` with your GitHub credentials in Portainer before deploying.

> To add a camera later: edit the stack (Stacks → your stack → Editor), add the new service block and environment variable, then click **Update the stack**.

## Environment Variables

| Variable | Set in | Description |
|---|---|---|
| `BRIDGE_IMAGE` | `.env` | Image used for all camera services (default `ghcr.io/mindstrial/onvif-protect-bridge:latest`). |
| `NETWORK_INTERFACE` | `.env` | macvlan parent interface (e.g. `eth0`, `eno1`) |
| `CAM{n}_RTSP_URL` | `.env` | Upstream RTSP URL for camera n |
| `CAMERA_ID` | `docker-compose.yml` | Unique ID per container (e.g. `cam1`) |
| `CAMERA_NAME` | `docker-compose.yml` | Display name shown in Protect (e.g. `Patio`) |
| `CAMERA_RTSP_URL` | `docker-compose.yml` | Mirrors `CAM{n}_RTSP_URL` for the container |
| `CAMERA_SOURCE_MODE` | `docker-compose.yml` | `native` (default) or `ffmpeg`. |
| `CAMERA_TIMESTAMP_MODE` | `docker-compose.yml` | `source` (default) or `wallclock` in FFmpeg mode. |
| `CAMERA_FFMPEG_AUDIO_ENABLED` | `docker-compose.yml` | In FFmpeg mode, copy the first audio track if present (default `true`). Set `false` for a video-only RTSP output. |
| `CAMERA_PORT` | `docker-compose.yml` | ONVIF HTTP port (default `8080`) |
| `CAMERA_UUID` | `docker-compose.yml` | Optional. Overrides the ONVIF device UUID, which is otherwise derived deterministically from `CAMERA_ID`. Only set this to preserve the identity of a camera whose `CAMERA_ID` you need to change. |
| `CAMERAS_CONFIG` | Container environment | Optional path to a mounted YAML file for the camera in this container. Per-camera environment variables override the file. |
| `CAMERA_AUDIO_ENABLED` | `docker-compose.yml` | Advertise the camera's existing audio track over ONVIF (default `false`). |
| `CAMERA_AUDIO_ENCODING` | `docker-compose.yml` | Optional codec override, one of `AAC`, `G711`, or `G726` (fallback `AAC`). |
| `CAMERA_AUDIO_SAMPLE_RATE` | `docker-compose.yml` | Optional sample rate override in Hz, in multiples of 1000 (fallback `16000`). |
| `CAMERA_AUDIO_BITRATE` | `docker-compose.yml` | Optional bitrate override in kbps (fallback `32`). |
| `CAMERA_AUDIO_CHANNELS` | `docker-compose.yml` | Optional channel count override, `1` for mono or `2` for stereo (fallback `1`). |
| `RTSP_STREAM_PORT` | `docker-compose.yml` | mediamtx RTSP output port (default `8554`) |
| `DEBUG` | `docker-compose.yml` | Optional. Set to log every incoming SOAP request body — off by default to keep the request path fast and logs quiet. |

Set `CAMERA_NAME` or the YAML `name` field to the plain display name, such as `Front & Garden`. The bridge percent-encodes spaces, Unicode and punctuation as needed in ONVIF name scopes.

## FFmpeg RTSP compatibility mode

Native MediaMTX pull remains the default. Enable FFmpeg for individual cameras whose native RTSP feed freezes or exhibits timestamp discontinuities. The bridge starts MediaMTX, waits for its RTSP listener, then runs one FFmpeg process per camera container. FFmpeg reads the camera over RTSP/TCP and publishes over RTSP/TCP to the same MediaMTX path. Readers keep using the existing RTSP address, port and path. Both Linux runtime image architectures already install the Alpine `ffmpeg` package, which supplies `ffmpeg` and `ffprobe`.

| Environment variable | YAML key | Values and defaults |
|---|---|---|
| `CAMERA_SOURCE_MODE` | `source.mode` | `native` (default), `ffmpeg` |
| `CAMERA_TIMESTAMP_MODE` | `source.timestampMode` | `source` (default), `wallclock` (FFmpeg only) |
| `CAMERA_FFMPEG_AUDIO_ENABLED` | `source.includeAudio` | `true` (default), `false` (FFmpeg only) |
| `CAMERA_RTSP_URL` | `rtspUrl` | Physical camera URL. Required. FFmpeg mode accepts `rtsp://` and `rtsps://`. |
| `CAMERA_AUDIO_ENABLED` | `audio.enabled` | Enables ONVIF audio advertisement when the output has an ONVIF-supported audio track (default `false`). |

Environment values take precedence over YAML. Setting `source.includeAudio: false` excludes audio at RTSP input and output and suppresses ONVIF audio even during metadata fallback. Setting only `audio.enabled: false` leaves the output audio track available to RTSP readers. In FFmpeg mode, `CAMERA_ID` must be a literal MediaMTX path. Use the existing ID, UUID, IP and MAC for an already-adopted camera.

FFmpeg mode generates its own MediaMTX configuration with a single publisher path and loopback-only publish permission. Use a container network with its own loopback interface, such as the Compose macvlan network. RTSP read access remains available on all interfaces at `RTSP_STREAM_PORT` (default `8554`). The managed configuration defaults to TCP, UDP and multicast for readers, and disables the other MediaMTX protocol listeners. All legacy `MTX_PATHS_*_SOURCE` values are ignored in this mode, including values left in Compose. `MTX_RTSPADDRESS`, if present, must equal `:<RTSP_STREAM_PORT>`. `MTX_RTSPTRANSPORTS` can set a comma-separated subset of `tcp,udp,multicast` that includes `tcp`. Other `MTX_*` environment overrides are rejected in FFmpeg mode, and local MediaMTX configuration files apply only in native mode.

### FFmpeg arguments and timestamps

For wallclock mode with audio, the bridge runs the equivalent of this command. It passes arguments directly to FFmpeg.

```bash
ffmpeg -hide_banner -nostdin -nostats -loglevel warning \
  -stats_period 1 -progress pipe:1 \
  -rtsp_transport tcp -timeout 10000000 -allowed_media_types video+audio \
  -use_wallclock_as_timestamps 1 -fflags +genpts -i "$SOURCE_URL" \
  -map 0:v:0 -map '0:a:0?' -c copy -max_interleave_delta 1000000 \
  -f rtsp -rtsp_transport tcp -muxdelay 0 -pkt_size 1452 \
  "rtsp://127.0.0.1:${RTSP_STREAM_PORT}/${CAMERA_ID}"
```

In `source` mode the bridge omits `-use_wallclock_as_timestamps 1`. FFmpeg starts from the source timing and applies its normal timestamp normalization for remuxing. `+genpts` fills missing PTS when it can infer them from DTS. In video-only mode, the bridge uses `-allowed_media_types video` and replaces `-map '0:a:0?'` with `-an`. The optional audio map also accepts sources that have no audio track.

Wallclock mode assigns receive-time PTS and DTS to packets for both tracks, then FFmpeg remuxes them into a new RTSP session. Stream copy preserves the encoded packet order. H.264 with B-frames needs presentation timing distinct from decoding order, so use `source` for streams with frame reordering. Wallclock suitability is a property of the camera stream and the bridge does not detect it before opening the stream. A shared receive clock can help with drift from broken source timestamps, and different track arrival delays or TCP bursts can introduce jitter or A/V offset. Duplicate timestamps, clock adjustments and backlog can still produce timestamp warnings or visible jumps. Neither wallclock replacement nor `+genpts` guarantees monotonic timestamps. [FFmpeg format flags](https://ffmpeg.org/ffmpeg-formats.html) · [FFmpeg wallclock implementation](https://ffmpeg.org/doxygen/trunk/demux_8c_source.html)

### Recovery and overhead

The RTSP output uses `-muxdelay 0` to minimize AAC aggregation across wallclock-stamped packets. The RTP packet size matches MediaMTX's default 1452-byte limit and avoids a second round of fragmentation. [FFmpeg RTSP publishing](https://ffmpeg.org/ffmpeg-protocols.html#rtsp) · [FFmpeg AAC packetization](https://ffmpeg.org/doxygen/trunk/rtpenc__aac_8c_source.html)

The publisher retries after exits with a delay of 1, 2, 4, 8, 16 and then 30 seconds. The delay resets after 30 seconds of advancing video. FFmpeg uses a 10-second input socket I/O timeout. The bridge restarts attempts that fail to start producing video within 30 seconds or stop advancing their video frame count for 20 seconds, including when audio is still flowing. Publisher recovery and metadata probing run independently of one another, with only the publisher supervisor restarting FFmpeg. During shutdown the bridge stops FFmpeg before MediaMTX. A fatal MediaMTX exit in FFmpeg mode shuts down the bridge with a failure status for the container restart policy to handle.

The `/health` response retains all existing fields and adds `source.mode`, `source.timestampMode` and `source.publisher`. In native mode `publisher` is `null`. In FFmpeg mode it contains `status` (`waiting-for-mediamtx`, `starting`, `publishing`, `retrying`, or `stopped`), `attempts`, `restarts`, `lastFailure` and `retryInMs`. The last failure stores a fixed reason and process exit details. Health and publisher logs contain no upstream URLs. The upstream URL is passed as an FFmpeg process argument, so keep process inspection access restricted. `publishing` measures video packet progress and can coexist with corrupt or visually frozen video. Stream copy cannot reconstruct missing PPS, reference frames or camera imagery.

Expect a small CPU increase from demuxing, packetizing and the extra local RTSP hop, and budget tens of MiB of additional process memory per camera as a starting estimate. A local macOS arm64 smoke test with synthetic 720p/25 H.264 and optional 48 kHz AAC measured roughly 0.6–0.7% CPU and 20–25 MiB resident memory for the FFmpeg publisher. Actual cost depends on bitrate, platform and FFmpeg packaging. Startup can take several seconds for probing and the next keyframe. In steady state, packet pacing and audio/video interleaving determine the added latency. The command caps FFmpeg's mux interleave queue timestamp span at one second, and end-to-end delay also includes TCP and player buffering. Measure with the camera's visible timestamp against native playback on the same host.

### Aqara G410 live validation

Use the G410's existing Compose service. Keep its `CAMERA_RTSP_URL` pointing to the chosen channel, for example `rtsp://USER:PASSWORD@CAMERA_IP:8554/ch1`. Add these settings to that service's existing `environment` block for the first run. The two Reolink services can continue in native mode.

```yaml
CAMERA_SOURCE_MODE: "ffmpeg"
CAMERA_TIMESTAMP_MODE: "wallclock"
CAMERA_FFMPEG_AUDIO_ENABLED: "false"
CAMERA_AUDIO_ENABLED: "false"
```

1. Before changing the service, record its current UUID, MAC, RTSP URI and profile token. Check `has_b_frames` on a working feed for the chosen channel with `ffprobe -v error -rtsp_transport tcp -select_streams v:0 -show_entries stream=codec_name,has_b_frames -of json "$BRIDGE_RTSP_URL"`. Use source timestamps if the stream has B-frames or its reordering behavior is unknown.
2. Recreate only the G410 service with the settings above. Wait for publisher `publishing` and metadata `ready`. Confirm that `ffprobe -v error -rtsp_transport tcp -show_entries stream=codec_type,codec_name -of json "$BRIDGE_RTSP_URL"` reports video only. Use `ffmpeg -v warning -xerror -rtsp_transport tcp -i "$BRIDGE_RTSP_URL" -map 0:v:0 -t 60 -f null -` to check for decode failures. In Protect, check live video and recorded playback over a period long enough to cover the prior freezes. Compare the embedded clock for the reported 3–5 second jumps.
3. Interrupt the camera feed briefly and restore it. Check for sanitized restart and recovery messages, preserved metadata and identity, and resumed video in Protect. Repeat with `ch2` if you use that channel. If wallclock still stutters, compare with `CAMERA_TIMESTAMP_MODE: "source"` while keeping the video-only setting.
4. Once video is stable, set both audio switches to `"true"` and recreate the G410 service. Wait for metadata `ready`, verify the video and audio tracks via `ffprobe` and the ONVIF audio profile via `GetProfiles`, then check sync and drift in live and recorded Protect playback using a visible event with a distinct sound. Protect can cache media capabilities at adoption. Verify its displayed profile before deciding whether to re-adopt.

## Automatic stream metadata

MediaMTX starts immediately. Detection starts in the background by default. In both source modes, `ffprobe` reads `rtsp://127.0.0.1:<RTSP_STREAM_PORT>/<CAMERA_ID>` over TCP, sharing the single upstream connection with other readers. The bridge retries after failures and retains its last successful snapshot during an outage. A reconnection is picked up on the next scheduled probe.

With detection enabled, each camera waits for its first successful probe before sending a WS-Discovery Hello or answering a Probe. If the readiness timeout expires first, the bridge logs a warning and enables discovery with overrides and fallbacks. Probes continue in the background and the first success logs the resolved video and audio metadata. Once the camera is discoverable, refresh failures and temporary outages leave it discoverable. With detection disabled, ProbeMatch responses remain available immediately.

`GET /health` returns HTTP 200 throughout startup and retains its existing fields. The new `metadata` object contains `status` and `discoverable`. Status is `pending` before the first result, `ready` after the first success, `timed-out` when discovery is using overrides and fallbacks while probing continues, or `disabled` when detection is off. Only `pending` has `discoverable: false`. Readiness records initial metadata availability and is separate from ongoing stream availability.

During initialization, direct `GetProfiles`, `GetVideoSources`, and `GetAudioSources` requests omit pending cameras. If all cameras are pending, these actions return an HTTP 503 SOAP fault with `Retry-After: 1`. Device information and stream URI requests remain available. For manual adoption with detection enabled, wait for `metadata.status` to become `ready` before adding the camera. UniFi Protect 7.3.74 can cache audio and other capabilities at adoption. If adoption happens after the timeout but before a successful probe, Protect can retain fallback capabilities even after the bridge refreshes its metadata or restarts.

Each field uses explicit configuration first, then detected metadata, then the documented fallback. Environment variables take precedence over YAML. The bridge uses fallbacks if detection is off, the readiness timeout expires, or a detected field is unavailable. A successful probe that finds no audio suppresses the audio configuration even when audio is enabled. Detected codecs outside the ONVIF mappings below are omitted from the corresponding encoder configuration, including when a codec override is set. Codec overrides describe the existing track and should match it.

| Environment variable | YAML key | Default or fallback |
|---|---|---|
| `CAMERA_METADATA_ENABLED` | `metadata.enabled` | `true`. Set `false` to use only overrides and fallbacks. |
| `CAMERA_METADATA_READINESS_TIMEOUT_MS` | `metadata.readinessTimeoutMs` | `30000` ms maximum wait for initial metadata before enabling discovery. |
| `CAMERA_METADATA_TIMEOUT_MS` | `metadata.timeoutMs` | `8000` ms wall-clock limit per attempt. |
| `CAMERA_METADATA_RETRY_INTERVAL_MS` | `metadata.retryIntervalMs` | `10000` ms after a failed attempt. |
| `CAMERA_METADATA_REFRESH_INTERVAL_MS` | `metadata.refreshIntervalMs` | `300000` ms after a successful attempt. |
| `CAMERA_VIDEO_ENCODING` | `video.encoding` | `H264`. Also accepts `MPEG4` (MPEG-4 Part 2) or `JPEG` (MJPEG). |
| `CAMERA_VIDEO_WIDTH` | `video.width` | `704` pixels. |
| `CAMERA_VIDEO_HEIGHT` | `video.height` | `576` pixels. |
| `CAMERA_VIDEO_FRAME_RATE` | `video.frameRate` | `25` FPS. |
| `CAMERA_VIDEO_BITRATE` | `video.bitrate` | `2048` kbps. |
| `CAMERA_VIDEO_H264_PROFILE` | `video.h264Profile` | `Baseline`. Also accepts `Main`, `Extended`, or `High`. |

The probe uses the first video and audio tracks. When there are at least five distinct video packet presentation timestamps spanning at least half a second, it estimates frame rate from the packet count and timestamp span over a roughly two-second sample. Duplicate timestamps are removed and packet reordering is accounted for. A sparse or unusable sample falls back to a valid `avg_frame_rate`, which can be unset or inaccurate for live streams. `r_frame_rate` is a timestamp base rate and may report 40 FPS for a slower Reolink stream. ONVIF reports the selected rate as a whole number. Variable frame rate, packet loss, and timestamp discontinuities can skew the estimate. Use `CAMERA_VIDEO_FRAME_RATE` for a known fixed value. [FFmpeg stream fields](https://ffmpeg.org/doxygen/8.0/structAVStream.html) · [ffprobe interval behavior](https://ffmpeg.org/ffprobe.html)

For bitrate, the bridge reads per-track `bit_rate` when available and converts it to kbps. Live RTSP often omits this field, and a value advertised by the stream can be nominal. Unknown bitrates use the configured override or the compatibility fallback. The probe does not estimate bitrate from packet sizes. Many Reolink E1 Zoom streams omit both video and audio bitrates.

## Optional audio

Set `CAMERA_AUDIO_ENABLED: "true"` for a camera whose audio you want in Protect. The bridge detects AAC, G.711 (A-law or μ-law), and G.726 and advertises the corresponding ONVIF encoding. The stream sample rate is stored in Hz and rounded to whole kHz for ONVIF. An explicit `16000` Hz setting appears as `16`. The bridge continues to use AAC, 16000 Hz, 32 kbps, and mono where audio is explicitly enabled and those parameters are unknown. Optional passthrough audio was verified on UniFi Protect 7.3.74 before automatic detection was added.

## Single-camera Compose example

For a first rollout, use the camera's existing service, ID, IP address, MAC address, and MediaMTX path. Detection needs no new environment variables. This example builds the bridge from the current checkout and opts in to audio. Keep the addresses and interface from your existing deployment.

```yaml
services:
  cam1:
    build: .
    restart: unless-stopped
    environment:
      CAMERA_ID: cam1
      CAMERA_NAME: Patio
      CAMERA_RTSP_URL: ${CAM1_RTSP_URL}
      MTX_PATHS_CAM1_SOURCE: ${CAM1_RTSP_URL}
      CAMERA_AUDIO_ENABLED: "true"
      # Optional overrides if you know the stream settings:
      # CAMERA_VIDEO_FRAME_RATE: "20"
      # CAMERA_AUDIO_BITRATE: "32"
    networks:
      onvif:
        ipv4_address: 192.168.1.101
        mac_address: "e6:14:3a:8b:84:df"

networks:
  onvif:
    driver: macvlan
    driver_opts:
      parent: ${NETWORK_INTERFACE:-eth0}
    ipam:
      config:
        - subnet: 192.168.1.0/24
          gateway: 192.168.1.1
```

For YAML configuration, mount a file and set `CAMERAS_CONFIG` to its path. The file configures one camera. In this example the probe fills the omitted fields and the explicit frame rate and audio bitrate take precedence.

```yaml
id: cam1
name: Patio
rtspUrl: rtsp://camera.example/stream
metadata:
  refreshIntervalMs: 300000
video:
  frameRate: 20
audio:
  enabled: true
  bitrate: 32
```

## Supported ONVIF Actions

- `GetSystemDateAndTime`
- `GetCapabilities` / `GetServices` / `GetScopes` / `GetServiceCapabilities`
- `GetDeviceInformation`
- `GetUsers`
- `GetProfiles` / `GetProfile` / `GetVideoSources`
- `GetAudioSources`
- `GetStreamUri`

### SOAP and Protect compatibility

The bridge accepts SOAP 1.1 and 1.2 with qualified or unqualified ONVIF operations. It dispatches the single operation in the SOAP Body. Nonempty `SOAPAction`, SOAP 1.2 Content-Type `action`, and WS-Addressing Action values must agree with that operation. SOAP requests use UTF-8 XML 1.0 and are capped at 64 KiB, 32 levels of nesting, and 1,024 elements. DTDs, custom entities, and processing instructions are rejected.

The profile and source tokens, RTSP paths, and SOAP endpoint URLs carry over from earlier versions. Profile members now use the ONVIF schema namespace, and service discovery describes one Device service and one Media service. Capabilities report unicast RTP over RTSP/TCP. The bridge has no ONVIF user database, so `GetUsers` returns an empty list. `GetSnapshotUri` faults because the bridge has no JPEG snapshot endpoint.

`GetProfile` and `GetStreamUri` fault for an unknown profile token. A single-camera endpoint still accepts a `GetStreamUri` request without a token, and a request without `StreamSetup` still gets the stable RTSP URI. Media metadata calls continue to return HTTP 503 with `Retry-After` during initialization. Protect may cache capabilities and profile details, so verify them during a fresh adoption. Existing Docker Compose environment variables and YAML need no edits.

Before fresh adoption, record each camera’s current UUID, MAC address, SOAP addresses, profile token, RTSP URI, and expected audio tracks. After updating the bridge, verify that `/health` reaches its expected metadata state, check Hello and ProbeMatch from the Protect network, and verify `GetProfiles`, `GetProfile`, `GetVideoSources`, `GetAudioSources`, and `GetStreamUri` on all three endpoints. Open each RTSP URI and verify its actual video and audio tracks. Fresh-adopt one camera first, check live video, audio where enabled, and recorded playback, then repeat for the other two. Restart one bridge container to verify stable identity and recovery.

### ONVIF schema tests

The default test suite uses local fixtures and the HTTP test server. To also run the schema checks, point `ONVIF_SPECS_DIR` at a checkout of the ONVIF specs repository, install Python `xmlschema`, and set `XML_CATALOG_FILES` to a local XML catalog with `system` entries for the official schemas imported by `onvif.xsd` and their transitive imports. Set `ONVIF_SCHEMA_PYTHON` if the validator uses a separate virtual environment. For WS-Discovery schema checks, set `WS_DISCOVERY_XSD` to the local 2005/04 schema and include its WS-Addressing import in the catalog. That check uses `xmllint`. Both validators use local schema files. [ONVIF WSDL and XSD sources](https://github.com/onvif/specs/tree/development/wsdl) · [WS-Discovery 2005/04 schema](https://schemas.xmlsoap.org/ws/2005/04/discovery/ws-discovery.xsd)

```sh
npx vitest run tests/onvifSchema.test.ts tests/wsDiscovery.test.ts
```

## Contributing

PRs welcome. The architecture is documented in [CLAUDE.md](CLAUDE.md) — in particular the "Adding a New ONVIF Action" section walks through exactly what to change when extending the ONVIF surface.

### Commit messages

This project uses [Conventional Commits](https://www.conventionalcommits.org). Your commit message prefix determines what happens when your PR is merged:

| Prefix | Example | Release |
|---|---|---|
| `fix:` | `fix: correct GetStreamUri port` | Patch — `1.0.1` |
| `feat:` | `feat: add GetSnapshotUri proxy` | Minor — `1.1.0` |
| `feat!:` or `BREAKING CHANGE:` | `feat!: change config format` | Major — `2.0.0` |
| `chore:`, `docs:`, `refactor:` | `chore: update readme` | No release |

### Publishing Docker images

Enable workflows in the fork's **Actions** tab. If your organization restricts Actions or package creation, allow the actions used in `.github/workflows/release.yml` and allow this repository to publish container packages. For an existing package, grant this repository **Write** under **Manage Actions access**. The workflow uses the built-in `GITHUB_TOKEN` with `packages: write` on the Docker job. The repository can keep its default workflow permissions read-only. [Publishing with GitHub Actions](https://docs.github.com/en/packages/managing-github-packages-using-github-actions-workflows/publishing-and-installing-a-package-with-github-actions)

GitHub creates container packages as private by default. After the first publish, choose public visibility in the package settings if you want anonymous pulls. [Package visibility settings](https://docs.github.com/en/packages/learn-github-packages/configuring-a-packages-access-control-and-visibility)

The Release workflow runs the TypeScript checks and full test suite before building `linux/amd64` and `linux/arm64` images with Buildx and the GitHub Actions build cache. The image name comes from the repository owner and name, so this fork publishes to `ghcr.io/mindstrial/onvif-protect-bridge`.

| Event | Image tags |
|---|---|
| Push to the default branch | `latest` and `sha-<full-commit-sha>` |
| Push a Git tag matching `v*` | The Git tag, such as `v1.2.3`, and `sha-<full-commit-sha>` |
| semantic-release creates a version tag | The new Git tag is added to the same default-branch image |

Pull requests never publish images. The existing semantic-release automation creates a Git tag and GitHub Release when a change on the default branch `main` warrants a release. To publish a version manually, tag a commit that already contains the publishing workflow and push the tag to the fork.

```bash
git tag -a v1.2.3 -m "v1.2.3"
git push origin refs/tags/v1.2.3
```

## License

MIT
