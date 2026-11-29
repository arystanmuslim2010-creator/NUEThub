import { Webhook } from "npm:standardwebhooks@1.0.0";
import { BillingError, type Data } from "./dodo.ts";

async function rawPayload(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) throw new Error();
  const decoder = new TextDecoder("utf-8",{ fatal:true,ignoreBOM:true });
  let size = 0;
  let text = "";
  for (;;) {
    const { value,done } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.length;
    if (size>262_144) { await reader.cancel(); throw new Error(); }
    text += decoder.decode(value,{stream:true});
  }
}

export async function verifiedEvent(request: Request, key: string) {
  const id = request.headers.get("webhook-id");
  const signature = request.headers.get("webhook-signature");
  const timestamp = request.headers.get("webhook-timestamp");
  if (!id || !/^[A-Za-z0-9_-]{3,160}$/.test(id) || !signature || signature.length>2048 ||
    !timestamp || !/^\d{10}$/.test(timestamp) || Math.abs(Date.now()/1000-Number(timestamp))>300) {
    throw new BillingError("INVALID_SIGNATURE",401);
  }
  try {
    const raw = await rawPayload(request);
    const event = new Webhook(key).verify(raw,{
      "webhook-id":id,"webhook-signature":signature,"webhook-timestamp":timestamp,
    }) as Data;
    return { event,id,raw };
  } catch { throw new BillingError("INVALID_SIGNATURE",401); }
}
