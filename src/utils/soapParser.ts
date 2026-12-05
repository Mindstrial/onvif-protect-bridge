import { SaxesParser } from "saxes";
import { SOAP11, SOAP12 } from "./envelope";

export const DEVICE_NS = "http://www.onvif.org/ver10/device/wsdl";
export const MEDIA_NS = "http://www.onvif.org/ver10/media/wsdl";
export const ONVIF_SCHEMA_NS = "http://www.onvif.org/ver10/schema";
export const MAX_SOAP_BYTES = 64 * 1024;
export class InvalidSoapXml extends Error {}
export class SoapVersionMismatch extends Error {}

export interface XmlElement {
  local: string;
  uri: string;
  children: XmlElement[];
  text: string;
}

export function parseSoap(xml: string, onVersion?: (version: typeof SOAP11 | typeof SOAP12) => void) {
  if (Buffer.byteLength(xml) > MAX_SOAP_BYTES) throw new Error("SOAP request is too large");

  const stack: XmlElement[] = [];
  let root: XmlElement | undefined;
  let elements = 0;
  const parser = new SaxesParser({ xmlns: true, defaultXMLVersion: "1.0", forceXMLVersion: true });
  const reject = () => { throw new InvalidSoapXml("Invalid SOAP request XML"); };
  parser.on("error", reject);
  parser.on("doctype", reject);
  parser.on("processinginstruction", reject);
  parser.on("xmldecl", ({ version, encoding }) => {
    if (version !== "1.0" || (encoding && !/^utf-8$/i.test(encoding))) reject();
  });
  parser.on("opentag", ({ local, uri }) => {
    if (++elements > 1024 || stack.length >= 32) throw new Error("SOAP request is too complex");
    const element = { local, uri, children: [], text: "" };
    const parent = stack.at(-1);
    if (parent) {
      parent.children.push(element);
    } else {
      root = element;
      if (local === "Envelope" && (uri === SOAP11 || uri === SOAP12)) onVersion?.(uri);
    }
    stack.push(element);
  });
  const appendText = (value: string) => {
    const element = stack.at(-1);
    if (element) element.text += value;
  };
  parser.on("text", appendText);
  parser.on("cdata", appendText);
  parser.on("closetag", () => { stack.pop(); });
  parser.write(xml).close();

  if (root?.local === "Envelope" && root.uri !== SOAP11 && root.uri !== SOAP12) {
    throw new SoapVersionMismatch("Unsupported SOAP envelope namespace");
  }
  if (!root || root.local !== "Envelope" || root.text.trim()) {
    throw new Error("Invalid SOAP request envelope");
  }
  const [first, second] = root.children;
  const header = first?.local === "Header" && first.uri === root.uri ? first : undefined;
  const body = header ? second : first;
  if (root.children.length !== (header ? 2 : 1) || header?.text.trim() ||
      body?.local !== "Body" || body.uri !== root.uri || body.children.length !== 1 || body.text.trim()) {
    throw new Error("Invalid SOAP request: expected exactly one operation in the Body");
  }
  return { header, operation: body.children[0] };
}

function parameterElements(operation: XmlElement, name: string, namespaces: string[]): XmlElement[] {
  const elements = operation.children.filter((child) => child.local === name);
  if (elements.some((child) => child.uri && !namespaces.includes(child.uri))) {
    throw new Error(`Invalid ${name} namespace`);
  }
  return elements;
}

export function parameterElement(operation: XmlElement, name: string, ...namespaces: string[]): XmlElement | undefined {
  const elements = parameterElements(operation, name, namespaces);
  if (elements.length > 1) throw new Error(`Duplicate ${name} parameter`);
  return elements[0];
}

export function operationParameters(operation: XmlElement, name: string, namespace: string): string[] {
  return parameterElements(operation, name, [namespace]).map(parameterText);
}

function parameterText(child: XmlElement): string {
  if (child.children.length) throw new Error(`Invalid ${child.local} parameter`);
  return child.text;
}

export function operationParameter(operation: XmlElement, name: string, ...namespaces: string[]): string | undefined {
  const child = parameterElement(operation, name, ...namespaces);
  return child && parameterText(child);
}
