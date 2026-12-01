import { BillingError, config, DodoProvider, failure, response, rpc } from "../_shared/dodo.ts";
import { eventResource, inBackground, reconcile } from "../_shared/dodo-reconcile.ts";
import { verifiedEvent } from "../_shared/dodo-signature.ts";

Deno.serve(async (request) => {
  if (request.method !== "POST") return failure("VALIDATION_ERROR",405);
  const cfg = config();
  if (!cfg?.webhookKey) return failure("PAYMENT_NOT_CONFIGURED",503);
  try {
    const {event,id:webhookId,raw}=await verifiedEvent(request,cfg.webhookKey);
    if (!event || typeof event !== "object" || !Number.isFinite(Date.parse(event.timestamp))) return failure("WEBHOOK_SCHEMA",422);
    const expected = await new DodoProvider(cfg.key).product();
    if (event.business_id !== expected) return failure("WRONG_BUSINESS",403);
    const resource = eventResource(event);
    if (!resource) return failure("WEBHOOK_EVENT_UNSUPPORTED",422);
    const eventHash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(raw))),
      (byte)=>byte.toString(16).padStart(2,"0")).join("");
    const saved = await rpc(cfg,"dodo_enqueue_event",{
      event_ref:webhookId,event_hash:eventHash,event_type:event.type,event_time:event.timestamp,
      object_kind:resource.kind,object_ref:resource.id,
    });
    inBackground(reconcile(cfg,saved.receipt));
    return response({ received:true,duplicate:saved.duplicate });
  } catch (error) {
    return error instanceof BillingError ? failure(error.code,error.status) : failure("TEMPORARY_UNAVAILABLE",503);
  }
});
