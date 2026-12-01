import { Webhook } from "npm:standardwebhooks@1.0.0";
import { productId, type Data } from "./dodo.ts";

Deno.test("isolated dispute webhook verifies signature and reconciles provider state", async () => {
  const key = "whsec_" + btoa("nuethub-coverage-only-dispute-key");
  const actor = "da100000-0000-4000-8000-000000000001";
  const checkout = "da100000-0000-4000-8000-000000000002";
  const createdAt = "2026-11-01T12:00:00.000Z";
  const periodEnd = "2026-12-01T12:00:00.000Z";
  const localOrigin = "http://127.0.0.1:55421";
  const business = "bus_dispute_fixture";
  const receipt = "da100000-0000-4000-8000-000000000003";
  const processingToken = "da100000-0000-4000-8000-000000000004";
  const saved = new Set<string>();
  const work: Promise<unknown>[] = [];
  const snapshots: Data[] = [];
  const expected = {
    SUPABASE_URL: localOrigin, SUPABASE_SERVICE_ROLE_KEY: "fixture_worker", SUPABASE_ANON_KEY: "fixture_anon",
    DODO_PAYMENTS_API_KEY: ["dodo","test","fixture"].join("_"), DODO_PAYMENTS_ENVIRONMENT: "test_mode",
    NUETHUB_DODO_MODE: "local", DODO_PAYMENTS_PRODUCT_ID: productId, DODO_PAYMENTS_WEBHOOK_KEY: key,
  };
  const oldGet = Deno.env.get;
  const oldServe = Deno.serve;
  const oldFetch = globalThis.fetch;
  const oldRuntime = Object.getOwnPropertyDescriptor(globalThis,"EdgeRuntime");
  const ok = (data: unknown) => Response.json({ok:true,data});
  let handler: Deno.ServeHandler | undefined;
  let disputeState = "dispute_opened";
  let claimed = false;
  let providerReads = 0;
  const dispute = () => ({business_id:business, dispute_id:"dis_fixture", payment_id:"pay_fixture",
    dispute_status:disputeState, amount:"500000", currency:"KZT"});
  const assert = (condition: boolean, message: string) => { if (!condition) throw new Error(message); };

  try {
    Deno.env.get = (name) => expected[name as keyof typeof expected];
    Deno.serve = ((callback: Deno.ServeHandler) => { handler = callback; }) as typeof Deno.serve;
    Object.defineProperty(globalThis,"EdgeRuntime",{configurable:true,value:{waitUntil:(task:Promise<unknown>)=>work.push(task)}});
    globalThis.fetch = async (address,options) => {
      const url = new URL(String(address));
      if (url.origin === "https://test.dodopayments.com") {
        providerReads++;
        switch (url.pathname) {
          case "/products/"+productId: return Response.json({product_id:productId,business_id:business,is_recurring:true,price:{
            currency:"KZT",price:500000,tax_inclusive:true,payment_frequency_count:1,payment_frequency_interval:"Month",
            subscription_period_count:20,subscription_period_interval:"Year",
          }});
          case "/disputes/dis_fixture": return Response.json(dispute());
          case "/payments": return Response.json({items:[{payment_id:"pay_fixture"}]});
          case "/payments/pay_fixture": return Response.json({business_id:business,payment_id:"pay_fixture",
            subscription_ids:["sub_fixture"],status:"succeeded",total_amount:500000,currency:"KZT",created_at:createdAt,
            customer:{customer_id:"cus_fixture"},disputes:[dispute()],service_periods:[{
              subscription_id:"sub_fixture",proration_factor:"1",starts_at:createdAt,ends_at:periodEnd,
            }]});
          case "/subscriptions/sub_fixture": return Response.json({subscription_id:"sub_fixture",product_id:productId,
            quantity:1,tax_inclusive:true,payment_frequency_count:1,payment_frequency_interval:"Month",
            customer:{customer_id:"cus_fixture"},metadata:{nuet_mode:"test_mode",nuet_account_id:actor,nuet_checkout_id:checkout},
            status:"active",currency:"USD",previous_billing_date:createdAt,next_billing_date:periodEnd,
            cancel_at_next_billing_date:false});
        }
      }
      if (url.origin === localOrigin) {
        const args = JSON.parse(String(options?.body));
        switch (url.pathname.split("/").at(-1)) {
          case "dodo_enqueue_event": {
            assert(args.object_kind==="dispute" && args.object_ref==="dis_fixture","Incorrect dispute resource");
            const duplicate = saved.has(args.event_ref);
            saved.add(args.event_ref);
            claimed = !duplicate;
            return ok({receipt,duplicate});
          }
          case "dodo_claim_events": {
            const jobs = claimed ? [{id:receipt,processing_token:processingToken,resource_kind:"dispute",resource_ref:"dis_fixture"}] : [];
            claimed = false;
            return ok(jobs);
          }
          case "dodo_apply_snapshot":
            assert(args.receipt===receipt && args.token===processingToken,"Missing durable receipt lease");
            snapshots.push(args.snapshot);
            return ok({state:"applied"});
        }
      }
      return new Response(null,{status:500});
    };
    await import("../billing-dodo-webhook/index.ts");
    if (!handler) throw new Error("Webhook handler did not register");
    const handle = (request: Request) => handler!(request,{} as Deno.ServeHandlerInfo);
    const endpoint = localOrigin + "/functions/v1/billing-dodo-webhook";
    const eventRequest = (state: string, id: string, signed: boolean) => {
      const timestamp = new Date();
      const body = JSON.stringify({business_id:business,timestamp:timestamp.toISOString(),type:"dispute."+state,
        data:{payload_type:"Dispute",...dispute(),dispute_status:"dispute_"+state}});
      return new Request(endpoint,{method:"POST",body,headers:signed ? {
        "webhook-id":id,"webhook-timestamp":String(Math.floor(timestamp.getTime()/1000)),
        "webhook-signature":new Webhook(key).sign(id,timestamp,body),
      } : {}});
    };
    const unsigned = await handle(eventRequest("opened","simulation_unsigned",false));
    assert(unsigned.status===401 && providerReads===0 && saved.size===0,"Unsigned simulation reached the queue");
    for (const state of ["opened","challenged","won","opened","lost"]) {
      disputeState = "dispute_"+state;
      const req = eventRequest(state,"simulation_"+saved.size,true);
      const replay = req.clone();
      const accepted = await handle(req);
      await Promise.all(work.splice(0));
      assert(accepted.status===200 && snapshots.length===saved.size,"Signed fixture was not reconciled");
      const snapshot = snapshots.at(-1);
      assert(snapshot?.currency==="KZT" && snapshot.accountId===actor && snapshot.payments[0].id==="pay_fixture" &&
        snapshot.payments[0].adjustments[0].state===disputeState &&
        snapshot.payments[0].adjustments[0].amount===500000,"Incorrect authoritative dispute snapshot");
      const duplicate = await handle(replay);
      await Promise.all(work.splice(0));
      assert((await duplicate.json()).data.duplicate===true && snapshots.length===saved.size,"Duplicate altered state");
    }
    const stale = await handle(eventRequest("won","simulation_late_win",true));
    await Promise.all(work.splice(0));
    assert(stale.status===200 && snapshots.at(-1)?.payments[0].adjustments[0].state==="dispute_lost",
      "Late notification overwrote the current provider outcome");
  } finally {
    await Promise.all(work);
    Deno.env.get = oldGet;
    Deno.serve = oldServe;
    globalThis.fetch = oldFetch;
    if (oldRuntime) Object.defineProperty(globalThis,"EdgeRuntime",oldRuntime);
    else Reflect.deleteProperty(globalThis,"EdgeRuntime");
  }
});
