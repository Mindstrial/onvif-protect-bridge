import { envelope } from "../../utils/envelope";
import { cameraNameScope, streamingScope, videoEncoderScope } from "../../utils/onvifScopes";

export function getScopes(cameraName: string): string {
  return envelope(`
    <tds:GetScopesResponse xmlns:tds="http://www.onvif.org/ver10/device/wsdl"
                           xmlns:tt="http://www.onvif.org/ver10/schema">
      <tds:Scopes>
        <tt:ScopeDef>Fixed</tt:ScopeDef>
        <tt:ScopeItem>${videoEncoderScope}</tt:ScopeItem>
      </tds:Scopes>
      <tds:Scopes>
        <tt:ScopeDef>Fixed</tt:ScopeDef>
        <tt:ScopeItem>${streamingScope}</tt:ScopeItem>
      </tds:Scopes>
      <tds:Scopes>
        <tt:ScopeDef>Fixed</tt:ScopeDef>
        <tt:ScopeItem>${cameraNameScope(cameraName)}</tt:ScopeItem>
      </tds:Scopes>
    </tds:GetScopesResponse>
  `);
}
