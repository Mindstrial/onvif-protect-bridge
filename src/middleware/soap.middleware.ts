import type { Context, Next } from "hono";
import { InvalidSoapXml, MAX_SOAP_BYTES, parseSoap, SoapVersionMismatch, type XmlElement } from "../utils/soapParser";
import { SOAP11, SOAP12, type SoapVersion } from "../utils/envelope";
import { soapFault } from "../utils/soapResponse";

export type SoapVariables = { soapVersion: SoapVersion; soapOperation: XmlElement };

class SoapBodyTooLarge extends Error {}

async function readSoapBody(request: Request): Promise<string> {
  const reader = request.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let xml = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return xml + decoder.decode();
      size += value.byteLength;
      if (size > MAX_SOAP_BYTES) throw new SoapBodyTooLarge("SOAP request is too large");
      xml += decoder.decode(value, { stream: true });
    }
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}

function contentTypeActions(contentType: string): string[] {
  const [mediaType] = contentType.split(";", 1);
  if (mediaType.trim().toLowerCase() !== "application/soap+xml") return [];
  const parameter = /;\s*([\w!#$%&'*+.^`|~-]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^\s;"]+))\s*/gy;
  const actions: string[] = [];
  let offset = mediaType.length;
  while (offset < contentType.length) {
    parameter.lastIndex = offset;
    const match = parameter.exec(contentType);
    if (!match) throw new Error("Invalid SOAP Content-Type parameter");
    offset = parameter.lastIndex;
    if (match[1].toLowerCase() === "action") actions.push(match[2]?.replace(/\\(.)/g, "$1") ?? match[3]);
  }
  if (actions.length > 1) throw new Error("Duplicate SOAP Content-Type action");
  return actions;
}

export function soapMiddleware(serviceNamespace: string) {
  return async (c: Context<{ Variables: SoapVariables }>, next: Next) => {
    const contentType = c.req.header("Content-Type") ?? "";
    c.set("soapVersion", /^text\/xml(?:\s*;|$)/i.test(contentType) ? SOAP11 : SOAP12);
    try {
      const xml = await readSoapBody(c.req.raw);
      const { header, operation } = parseSoap(xml, (version) => c.set("soapVersion", version));
      if (process.env.DEBUG) console.log(xml);
      if (operation.text.trim()) throw new Error("Invalid text in the SOAP operation");

      const addressingActions = header?.children.filter(({ local, uri }) =>
        local === "Action" && (uri === "http://www.w3.org/2005/08/addressing" ||
          uri === "http://schemas.xmlsoap.org/ws/2004/08/addressing")) ?? [];
      if (addressingActions.length > 1 || addressingActions.some((action) => action.children.length || !action.text.trim())) {
        throw new Error("Invalid WS-Addressing Action");
      }
      const soapAction = (c.req.header("SOAPAction") ?? "").trim().replace(/^"(.*)"$/, "$1");
      const actions = [soapAction, ...contentTypeActions(contentType), ...addressingActions.map((action) => action.text.trim())];
      const canonicalAction = `${serviceNamespace}/${operation.local}`;
      if (actions.some((action) => action !== "" && action !== operation.local && action !== canonicalAction)) {
        return soapFault(c, "SOAP action disagrees with the Body operation", { subcode: "UnknownAction" });
      }
      if (operation.uri && operation.uri !== serviceNamespace) {
        return soapFault(c, "Unsupported SOAP operation namespace", { subcode: "TagMismatch" });
      }
      c.set("soapOperation", operation);
    } catch (error) {
      if (error instanceof SoapBodyTooLarge) return soapFault(c, error.message, { status: 413 });
      if (error instanceof InvalidSoapXml) return soapFault(c, error.message, { subcode: "WellFormed" });
      if (error instanceof SoapVersionMismatch) return soapFault(c, error.message, { status: 500, code: "VersionMismatch" });
      return soapFault(c, error instanceof Error ? error.message : "Invalid SOAP request");
    }
    await next();
  };
}
