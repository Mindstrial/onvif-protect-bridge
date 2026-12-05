import { Hono } from "hono";
import type { DeviceController } from "../controllers/DeviceController";
import { soapMiddleware, type SoapVariables } from "../middleware/soap.middleware";
import { DEVICE_NS } from "../utils/soapParser";
import { soapFault } from "../utils/soapResponse";

export function createDeviceRoutes(controller: DeviceController): Hono<{ Variables: SoapVariables }> {
  const router = new Hono<{ Variables: SoapVariables }>();

  router.post("/", soapMiddleware(DEVICE_NS), (c) => {
    const operation = c.get("soapOperation");
    return controller.handle(operation, c) ?? soapFault(c, "Unsupported Device action", {
      status: 500, subcode: "UnknownAction",
    });
  });

  return router;
}
