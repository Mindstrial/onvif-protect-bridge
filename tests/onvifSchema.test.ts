import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { afterAll, beforeAll, describe, it } from "vitest";
import { Camera } from "../src/domain/Camera";
import { getCapabilities } from "../src/services/device/getCapabilities";
import { getDeviceInformation } from "../src/services/device/getDeviceInformation";
import { getScopes } from "../src/services/device/getScopes";
import { getDeviceServiceCapabilities, getServices } from "../src/services/device/getServices";
import { getSystemDateAndTime } from "../src/services/device/getSystemDateAndTime";
import { getUsers } from "../src/services/device/getUsers";
import { getAudioSources } from "../src/services/media/getAudioSources";
import { getProfile, getProfiles } from "../src/services/media/getProfiles";
import { getMediaServiceCapabilities } from "../src/services/media/getServiceCapabilities";
import { getStreamUri } from "../src/services/media/getStreamUri";
import { getVideoSources } from "../src/services/media/getVideoSources";
import { DEVICE_NS, MEDIA_NS } from "../src/utils/soapParser";
import { escapeXml } from "../src/utils/escapeXml";

const specs = process.env.ONVIF_SPECS_DIR;
const address = { host: "192.0.2.10", port: 8080 };

function extractSchema(wsdlPath: string): string {
  const wsdl = readFileSync(wsdlPath, "utf8");
  const definitions = wsdl.match(/<wsdl:definitions\b[^>]*>/)?.[0];
  const schema = wsdl.match(/<xs:schema\b[\s\S]*?<\/xs:schema>/)?.[0];
  if (!definitions || !schema) throw new Error(`Could not find XML schema in ${wsdlPath}`);
  const schemaTag = schema.slice(0, schema.indexOf(">"));
  const inherited = [...definitions.matchAll(/ (xmlns:\w+)="[^"]+"/g)]
    .filter((match) => !schemaTag.includes(` ${match[1]}=`))
    .map((match) => match[0]).join("");
  return schema.replace("<xs:schema", `<xs:schema${inherited}`).replace(
    /schemaLocation="([^"]+)"/g, (_, location: string) =>
      `schemaLocation="${escapeXml(resolve(wsdlPath, "..", location))}"`
  );
}

describe.skipIf(!specs)("official ONVIF response schema validation", () => {
  let temp: string;
  let schema: string;
  beforeAll(() => {
    temp = mkdtempSync(join(tmpdir(), "onvif-schema-"));
    const services = [
      { namespace: DEVICE_NS, file: "device/wsdl/devicemgmt.wsdl", schema: "device.xsd" },
      { namespace: MEDIA_NS, file: "media/wsdl/media.wsdl", schema: "media.xsd" },
    ];
    for (const service of services) {
      writeFileSync(join(temp, service.schema), extractSchema(resolve(specs!, "wsdl/ver10", service.file)));
    }
    schema = join(temp, "services.xsd");
    writeFileSync(schema, `<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema">
      ${services.map((service) => `<xs:import namespace="${service.namespace}" schemaLocation="${service.schema}"/>`).join("")}
    </xs:schema>`);
  });
  afterAll(() => { if (temp) rmSync(temp, { recursive: true, force: true }); });

  const base = { name: 'Kamera & Garden <"Entry">', rtspUrl: "rtsp://example.invalid/stream", port: 8080 };
  const video = new Camera({ ...base, id: "video", metadata: { enabled: false } });
  const audio = new Camera({ ...base, id: "audio", audio: { enabled: true } });
  audio.updateStreamMetadata({
    video: { encoding: "H264", width: 1600, height: 1200, frameRate: 20, h264Profile: "Main" },
    audio: { encoding: "AAC", sampleRate: 24000, channels: 2 },
  });
  const responses = {
    GetCapabilities: () => getCapabilities({ ...address, categories: [] }),
    GetDeviceInformation: () => getDeviceInformation(video.id, video.name),
    GetScopes: () => getScopes(video.name),
    GetServices: () => getServices({ ...address, includeCapability: true }),
    GetServicesWithoutCapabilities: () => getServices({ ...address, includeCapability: false }),
    GetDeviceServiceCapabilities: getDeviceServiceCapabilities,
    GetSystemDateAndTime: getSystemDateAndTime,
    GetUsers: getUsers,
    GetAudioSources: () => getAudioSources([video, audio]),
    GetNoAudioSources: () => getAudioSources([video]),
    GetProfile: () => getProfile(audio),
    GetProfiles: () => getProfiles([video, audio]),
    GetMediaServiceCapabilities: () => getMediaServiceCapabilities(1),
    GetStreamUri: () => getStreamUri(audio, address.host, 8554),
    GetVideoSources: () => getVideoSources([video, audio]),
  };

  it("validates the device and media response bodies", () => {
    const bodies = Object.fromEntries(Object.entries(responses).map(([name, render]) => {
      const body = render().match(/<s:Body>([\s\S]*)<\/s:Body>/)?.[1];
      if (!body) throw new Error(`Missing SOAP response body for ${name}`);
      return [name, body.trim()];
    }));
    execFileSync(process.env.ONVIF_SCHEMA_PYTHON ?? "python3", ["-c", `
import json
import os
import sys
from xml.etree import ElementTree

import xmlschema

catalog = {}
for filename in os.environ.get("XML_CATALOG_FILES", "").split():
    for entry in ElementTree.parse(filename).getroot().findall("{urn:oasis:names:tc:entity:xmlns:xml:catalog}system"):
        catalog[entry.attrib["systemId"]] = entry.attrib["uri"]
schema = xmlschema.XMLSchema11(sys.argv[1], allow="local", uri_mapper=catalog, use_fallback=False)
for operation, body in json.load(sys.stdin).items():
    try:
        schema.validate(body)
    except xmlschema.XMLSchemaValidationError as exc:
        raise ValueError(f"{operation}: {exc}") from exc
`, schema], { input: JSON.stringify(bodies), stdio: "pipe" });
  });
});
