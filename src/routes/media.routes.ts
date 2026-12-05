import { Hono } from "hono";
import type { MediaController } from "../controllers/MediaController";
import { soapMiddleware, type SoapVariables } from "../middleware/soap.middleware";
import { MEDIA_NS } from "../utils/soapParser";
import { soapFault } from "../utils/soapResponse";

export function createMediaRoutes(controller: MediaController): Hono<{ Variables: SoapVariables }> {
  const router = new Hono<{ Variables: SoapVariables }>();

  router.post("/", soapMiddleware(MEDIA_NS), (c) => {
    const operation = c.get("soapOperation");
    return controller.handle(operation, c) ?? soapFault(c, "Unsupported Media action", {
      status: 500, subcode: "UnknownAction",
    });
  });

  return router;
}
