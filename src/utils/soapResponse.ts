import type { Context } from "hono";
import { envelope, SOAP11, SOAP12, type SoapVersion } from "./envelope";
import { escapeXml } from "./escapeXml";

function contentType(version: SoapVersion) {
  return version === SOAP11 ? "text/xml; charset=utf-8" : "application/soap+xml; charset=utf-8";
}

export function soapResponse(c: Context, xml: string): Response {
  const version: SoapVersion = c.get("soapVersion") ?? SOAP12;
  return c.body(version === SOAP11 ? xml.replace(`xmlns:s="${SOAP12}"`, `xmlns:s="${SOAP11}"`) : xml,
    200, { "Content-Type": contentType(version) });
}

export function soapFault(c: Context, reason: string, options: {
  status?: 400 | 413 | 500 | 503;
  code?: "Sender" | "Receiver" | "VersionMismatch";
  subcode?: "ActionNotSupported" | "UnknownAction" | "TagMismatch" | "WellFormed" | "InvalidArgVal" |
    "NoProfile" | "InvalidStreamSetup" | "InvalidMulticastSettings";
} = {}): Response {
  const { status = 400, code = "Sender", subcode } = options;
  const version: SoapVersion = c.get("soapVersion") ?? SOAP12;
  const message = escapeXml(reason);
  const namespace = 'xmlns:ter="http://www.onvif.org/ver10/error"';
  const nested = subcode === "NoProfile" || subcode === "InvalidStreamSetup" || subcode === "InvalidMulticastSettings";
  const subcodeXml = subcode
    ? `<s:Subcode><s:Value>ter:${nested ? "InvalidArgVal" : subcode}</s:Value>${
      nested ? `<s:Subcode><s:Value>ter:${subcode}</s:Value></s:Subcode>` : ""}</s:Subcode>`
    : "";
  const soap11Code = { Sender: "Client", Receiver: "Server", VersionMismatch: "VersionMismatch" }[code];

  const fault = version === SOAP11
    ? `<s:Fault ${namespace}><faultcode>s:${soap11Code}</faultcode>
  <faultstring>${message}</faultstring>${subcode ? `<detail><ter:${subcode}/></detail>` : ""}</s:Fault>`
    : `<s:Fault ${namespace}>
  <s:Code><s:Value>s:${code}</s:Value>${subcodeXml}</s:Code>
  <s:Reason><s:Text xml:lang="en">${message}</s:Text></s:Reason>
</s:Fault>`;
  const httpStatus = version === SOAP11 && status === 400 ? 500 : status;
  return c.body(envelope(fault, version), httpStatus, {
    "Content-Type": contentType(version),
    ...(status === 503 ? { "Retry-After": "1", "Cache-Control": "no-store" } : {}),
  });
}
