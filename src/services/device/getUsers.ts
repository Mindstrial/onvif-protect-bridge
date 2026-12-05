import { envelope } from "../../utils/envelope";

export function getUsers(): string {
  return envelope('<GetUsersResponse xmlns="http://www.onvif.org/ver10/device/wsdl"/>');
}
