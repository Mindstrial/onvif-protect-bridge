import { envelope } from "../../utils/envelope";
import { cameraNameScope } from "../../utils/onvifScopes";

export function getScopes(cameraName: string): string {
  return envelope(`
    <tds:GetScopesResponse xmlns:tds="http://www.onvif.org/ver10/device/wsdl"
                           xmlns:tt="http://www.onvif.org/ver10/schema">
      <tds:Scopes>
        <tt:ScopeDef>Fixed</tt:ScopeDef>
        <tt:ScopeItem>onvif://www.onvif.org/type/video_encoder</tt:ScopeItem>
      </tds:Scopes>
      <tds:Scopes>
        <tt:ScopeDef>Fixed</tt:ScopeDef>
        <tt:ScopeItem>onvif://www.onvif.org/Profile/Streaming</tt:ScopeItem>
      </tds:Scopes>
      <tds:Scopes>
        <tt:ScopeDef>Fixed</tt:ScopeDef>
        <tt:ScopeItem>${cameraNameScope(cameraName)}</tt:ScopeItem>
      </tds:Scopes>
    </tds:GetScopesResponse>
  `);
}
