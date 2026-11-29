import { Webhook } from "npm:standardwebhooks@1.0.0";
import { verifiedEvent } from "./dodo-signature.ts";

const key = "whsec_" + btoa("coverage-only-standard-webhook-key");
const event = '{ "type": "payment.succeeded", "data": { "sample": "✓" } }';
const id = "msg_verified_fixture";

function signed(timestamp: Date, raw = event, override: Record<string,string> = {}) {
  return new Request("http://localhost/webhook",{method:"POST",body:raw,headers:{
    "webhook-id":id,
    "webhook-signature":new Webhook(key).sign(id,timestamp,event),
    "webhook-timestamp":String(Math.floor(timestamp.getTime()/1000)),
    ...override,
  }});
}

Deno.test("verifies the exact body with Standard Webhooks",async ()=>{
  const valid=await verifiedEvent(signed(new Date()),key);
  if (valid.id!==id || valid.raw!==event || valid.event.type!=="payment.succeeded") throw new Error("Webhook proof differs.");
});

for (const [name,invalid] of Object.entries({
  "reserialized payload":()=>signed(new Date(),JSON.stringify(JSON.parse(event))),
  "wrong signature":()=>signed(new Date(),event,{"webhook-signature":"v1,invalid"}),
  "replayed old timestamp":()=>signed(new Date(Date.now()-301_000)),
  "future timestamp":()=>signed(new Date(Date.now()+360_000)),
  "wrong ID":()=>signed(new Date(),event,{"webhook-id":"msg_another_fixture"}),
  "oversize request":()=>signed(new Date(),"x".repeat(262_145)),
})) Deno.test("rejects "+name,async ()=>{
  try { await verifiedEvent(invalid(),key); }
  catch(error) {
    if (error instanceof Error && error.message==="INVALID_SIGNATURE") return;
    throw error;
  }
  throw new Error("Unexpected webhook acceptance.");
});
