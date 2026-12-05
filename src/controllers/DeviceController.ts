import type { Context } from "hono";
import { getSystemDateAndTime } from "../services/device/getSystemDateAndTime";
import { getDeviceServiceCapabilities, getServices } from "../services/device/getServices";
import { getCapabilities } from "../services/device/getCapabilities";
import { getDeviceInformation } from "../services/device/getDeviceInformation";
import { getUsers } from "../services/device/getUsers";
import { getScopes } from "../services/device/getScopes";
import { DEVICE_NS, operationParameter, operationParameters, type XmlElement } from "../utils/soapParser";
import { soapFault, soapResponse } from "../utils/soapResponse";

interface DeviceControllerParams {
  host: string;
  port: number;
  cameraId: string;
  cameraName: string;
}

export class DeviceController {
  constructor(private params: DeviceControllerParams) {}

  handle(operation: XmlElement, c: Context): Response | null {
    console.log(`Handling: ${operation.local}`);

    const { host, port, cameraId, cameraName } = this.params;
    switch (operation.local) {
      case "GetSystemDateAndTime":
        return soapResponse(c, getSystemDateAndTime());
      case "GetServices": {
        let include: string | undefined;
        try {
          include = operationParameter(operation, "IncludeCapability", DEVICE_NS)?.trim();
        } catch (error) {
          return soapFault(c, (error as Error).message, { subcode: "InvalidArgVal" });
        }
        if (include !== undefined && !["true", "1", "false", "0"].includes(include)) {
          return soapFault(c, "Invalid IncludeCapability parameter", { subcode: "InvalidArgVal" });
        }
        return soapResponse(c, getServices({ host, port, includeCapability: include === "true" || include === "1" }));
      }
      case "GetCapabilities": {
        let categories: string[];
        try {
          categories = operationParameters(operation, "Category", DEVICE_NS).map((category) => category.trim());
        } catch (error) {
          return soapFault(c, (error as Error).message, { subcode: "InvalidArgVal" });
        }
        if (categories.some((category) => !["All", "Device", "Media", "Analytics", "Events", "Imaging", "PTZ"].includes(category))) {
          return soapFault(c, "Invalid capability category", { subcode: "InvalidArgVal" });
        }
        return soapResponse(c, getCapabilities({ host, port, categories }));
      }
      case "GetServiceCapabilities":
        return soapResponse(c, getDeviceServiceCapabilities());
      case "GetDeviceInformation":
        return soapResponse(c, getDeviceInformation(cameraId, cameraName));
      case "GetUsers":
        return soapResponse(c, getUsers());
      case "GetScopes":
        return soapResponse(c, getScopes(cameraName));
      default:
        return null;
    }
  }
}
