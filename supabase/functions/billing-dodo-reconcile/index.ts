import { config, failure, response } from "../_shared/dodo.ts";
import { scheduleReconciliation } from "../_shared/dodo-reconcile.ts";

Deno.serve(async (request) => {
  if (request.method !== "POST") return failure("VALIDATION_ERROR",405);
  const cfg = config();
  if (!cfg?.schedulerKey || cfg.schedulerKey.length<32) return failure("PAYMENT_NOT_CONFIGURED",503);
  const presented = request.headers.get("x-nuet-reconcile-key");
  if (!presented || presented.length>256) return failure("PERMISSION_DENIED",403);
  const hash = (secret: string) => crypto.subtle.digest("SHA-256",new TextEncoder().encode(secret));
  const [left,right] = await Promise.all([hash(presented),hash(cfg.schedulerKey)]);
  let different = 0;
  for (let i=0;i<left.byteLength;i++) different |= new Uint8Array(left)[i] ^ new Uint8Array(right)[i];
  if (different) return failure("PERMISSION_DENIED",403);
  try { return response({ processed:await scheduleReconciliation(cfg) }); }
  catch { return failure("TEMPORARY_UNAVAILABLE",503); }
});
