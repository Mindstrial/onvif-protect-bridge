export const SOAP11 = "http://schemas.xmlsoap.org/soap/envelope/";
export const SOAP12 = "http://www.w3.org/2003/05/soap-envelope";
export type SoapVersion = typeof SOAP11 | typeof SOAP12;

export function envelope(body: string, version: SoapVersion = SOAP12): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<s:Envelope xmlns:s="${version}">
  <s:Body>
    ${body}
  </s:Body>
</s:Envelope>`;
}
