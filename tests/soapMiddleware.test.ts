import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import { soapMiddleware, type SoapVariables } from "../src/middleware/soap.middleware";

const SOAP_BODY = `<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope">
  <s:Body><GetCapabilities/></s:Body>
</s:Envelope>`;

const ns = "http://www.onvif.org/ver10/device/wsdl";
const app = new Hono<{ Variables: SoapVariables }>()
  .post("/", soapMiddleware(ns), (c) => c.text(c.get("soapOperation").local));

function request(body: string, headers = { "Content-Type": "application/soap+xml" }) {
  return app.request("/", { method: "POST", headers, body });
}

const originalDebug = process.env.DEBUG;

beforeEach(() => {
  delete process.env.DEBUG;
});

afterEach(() => {
  if (originalDebug === undefined) delete process.env.DEBUG;
  else process.env.DEBUG = originalDebug;
  vi.restoreAllMocks();
});

describe("soapMiddleware request logging", () => {
  it("does not log the SOAP body when DEBUG is unset", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    expect((await request(SOAP_BODY)).status).toBe(200);

    expect(logSpy).not.toHaveBeenCalled();
  });

  it("logs the SOAP body when DEBUG=true", async () => {
    process.env.DEBUG = "true";
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    expect((await request(SOAP_BODY)).status).toBe(200);

    expect(logSpy).toHaveBeenCalledWith(SOAP_BODY);
  });
});

describe("SOAP parsing", () => {
  it.each([
    "<GetCapabilities/>",
    "<GetCapabilities></GetCapabilities>",
    `<tds:GetCapabilities xmlns:tds="${ns}"/>`,
    `<alt:GetCapabilities xmlns:alt="${ns}"></alt:GetCapabilities>`,
    `<GetCapabilities xmlns="${ns}"/>`,
  ])("dispatches %s using the operation local name", async (operation) => {
    const xml = SOAP_BODY.replace(/(<\/?)s:/g, "$1soap-env:").replace("xmlns:s=", "xmlns:soap-env=")
      .replace("<GetCapabilities/>", `<!-- <fake/> -->${operation}`);
    const response = await request(xml);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("GetCapabilities");
  });

  it.each([
    { "Content-Type": `application/soap+xml; charset=utf-8; ACTION="${ns}/GetCapabilities"` },
    { "Content-Type": `application/soap+xml; action=${ns}/GetCapabilities` },
    { "Content-Type": 'application/soap+xml; other="test;action=ignored"', SOAPAction: '"GetCapabilities"' },
    { "Content-Type": "application/soap+xml", SOAPAction: '""' },
    { "Content-Type": "application/soap+xml", SOAPAction: '"GetCapabilities"' },
  ])("accepts matching or empty HTTP action declarations (%j)", async (headers) => {
    expect((await request(SOAP_BODY, headers)).status).toBe(200);
  });

  it.each([
    { "Content-Type": "application/soap+xml", SOAPAction: '"GetServices"' },
    { "Content-Type": `application/soap+xml; action="${ns}/GetServices"`, SOAPAction: '"GetCapabilities"' },
    { "Content-Type": 'application/soap+xml; action="GetCapabilities"', SOAPAction: '"GetServices"' },
    { "Content-Type": 'application/soap+xml; action="http://www.onvif.org/ver10/media/wsdl/GetCapabilities"' },
  ])("faults before dispatch when HTTP action declarations conflict (%j)", async (headers) => {
    const response = await request(SOAP_BODY, headers);
    expect(response.status).toBe(400);
    expect(await response.text()).toContain("ter:UnknownAction");
  });

  it("checks a WS-Addressing Action in the SOAP Header", async () => {
    const addressed = SOAP_BODY.replace("<s:Body>", `
      <s:Header><w:Action xmlns:w="http://www.w3.org/2005/08/addressing">${ns}/GetCapabilities</w:Action></s:Header>
      <s:Body>`);
    expect((await request(addressed)).status).toBe(200);
    expect((await request(addressed.replace("/GetCapabilities</w:Action>", "/GetServices</w:Action>"))).status).toBe(400);
  });

  it.each([
    "not XML",
    SOAP_BODY.replace("<GetCapabilities/>", "<GetCapabilities>"),
    SOAP_BODY.replace("<GetCapabilities/>", "<unknown:GetCapabilities/>"),
    SOAP_BODY.replace("<GetCapabilities/>", "<GetCapabilities/><GetServices/>"),
    SOAP_BODY.replace("<GetCapabilities/>", ""),
    SOAP_BODY.replace("<GetCapabilities/>", "<![CDATA[<GetCapabilities/>]]>"),
    SOAP_BODY.replace("<GetCapabilities/>", "<GetCapabilities a='1' a='2'/>"),
    SOAP_BODY.replace("<GetCapabilities/>", "<GetCapabilities>&undefined;</GetCapabilities>"),
    `<!DOCTYPE s:Envelope SYSTEM "file:///nonexistent">${SOAP_BODY}`,
    `<!DOCTYPE s:Envelope [<!ENTITY x SYSTEM "https://example.invalid/no-fetch">]>${SOAP_BODY}`,
    `<!DOCTYPE s:Envelope [<!ENTITY a "a"><!ENTITY b "&a;&a;">]>${SOAP_BODY}`,
    SOAP_BODY.replace("<GetCapabilities/>", `<GetCapabilities>${"<n>".repeat(35)}${"</n>".repeat(35)}</GetCapabilities>`),
    SOAP_BODY.replace("<GetCapabilities/>", `<GetCapabilities>${"<n/>".repeat(1024)}</GetCapabilities>`),
  ])("rejects malformed, unsafe, or overly complex XML (%#)", async (xml) => {
    const response = await request(xml);
    expect(response.status).toBe(400);
    expect(await response.text()).toContain("<s:Fault");
  });

  it("bounds streamed body bytes without relying on Content-Length", async () => {
    const response = await request(SOAP_BODY + "é".repeat(33 * 1024));
    expect(response.status).toBe(413);
    expect(await response.text()).toContain("SOAP request is too large");
  });
});
