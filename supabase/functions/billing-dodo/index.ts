import { BillingError, checkoutInput, config, cors, DodoProvider, failure, hostedUrl, learner, readPayload,
  remoteId, response, rpc, uuid } from "../_shared/dodo.ts";
import { inBackground, scheduleReconciliation } from "../_shared/dodo-reconcile.ts";

Deno.serve(async (request) => {
  const cfg = config();
  if (!cfg) return failure("PAYMENT_NOT_CONFIGURED",503);
  let headers = {};
  try {
    headers = cors(request,cfg);
    if (request.method === "OPTIONS") return new Response(null,{status:204,headers});
    if (request.method !== "POST") return failure("VALIDATION_ERROR",405,headers);
    const user = await learner(request,cfg);
    const body = JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(await readPayload(request)));
    if (!body || typeof body !== "object" || Array.isArray(body)) return failure("VALIDATION_ERROR",422,headers);
    const billing = await rpc(cfg,"dodo_my_billing",{},user.authorization);
    const provider = new DodoProvider(cfg.key);
    if (body.action === "owner_cancel") {
      if (typeof body.target !== "string" || !uuid.test(body.target) || typeof body.reason !== "string" ||
        Object.keys(body).some((key)=>!["action","target","reason"].includes(key))) return failure("VALIDATION_ERROR",422,headers);
      await rpc(cfg,"dodo_owner_action",{target:body.target,purpose:body.reason},user.authorization);
      const managed = await rpc(cfg,"dodo_manage_target",{actor:body.target});
      await provider.product();
      await provider.call("/subscriptions/"+remoteId(managed.subscription,"sub_"),"PATCH",{cancel_at_next_billing_date:true});
      inBackground(scheduleReconciliation(cfg,body.target));
      return response({state:"processing"},headers);
    }
    if (!billing.enabled) return failure("PERMISSION_DENIED",403,headers);
    if (body.action === "checkout") {
      if (!uuid.test(body.requestId) || Object.keys(body).some((key)=>!["action","requestId"].includes(key))) {
        return failure("VALIDATION_ERROR",422,headers);
      }
      if (!cfg.webhookKey) return failure("PAYMENT_NOT_CONFIGURED",503,headers);
      await provider.product();
      await provider.quote(checkoutInput(user.id,user.email,cfg.appOrigin));
      const reserved = await rpc(cfg,"dodo_reserve_checkout",{actor:user.id,request_id:body.requestId});
      if (!reserved.create) return response({state:reserved.state,url:reserved.url},headers);
      try {
        const quote = checkoutInput(user.id,user.email,cfg.appOrigin,reserved.id,reserved.customer);
        const made = await provider.checkout(quote);
        const saved = await rpc(cfg,"dodo_checkout_result",{
          checkout_id:reserved.id,outcome:"pending",external_session:made.session,checkout_url:made.url,
        });
        return response({state:saved.state,url:saved.url},headers);
      } catch (error) {
        const outcome = error instanceof BillingError && error.code === "PROVIDER_REJECTED" && error.definitive ? "failed" : "uncertain";
        await rpc(cfg,"dodo_checkout_result",{checkout_id:reserved.id,outcome}).catch(()=>null);
        if (outcome === "uncertain") return response({state:outcome,url:null},headers,202);
        throw error;
      }
    }
    if (Object.keys(body).some((key)=>key!=="action")) return failure("VALIDATION_ERROR",422,headers);
    switch (body.action) {
      case "quote":
        await provider.product();
        await provider.quote(checkoutInput(user.id,user.email,cfg.appOrigin));
        return response({currency:"KZT",amountMinor:500000,billingInterval:"month",checkoutReady:Boolean(cfg.webhookKey)},headers);
      case "refresh":
        inBackground(scheduleReconciliation(cfg,user.id));
        return response({state:"processing"},headers,202);
      case "portal": {
        const managed = await rpc(cfg,"dodo_manage_target",{actor:user.id});
        await provider.product();
        const params = new URLSearchParams({return_url:cfg.appOrigin+"/workspace/profile"});
        const portal = await provider.call("/customers/"+remoteId(managed.customer,"cus_")+"/customer-portal/session?"+params,"POST");
        return response({url:hostedUrl(portal.link,"portal")},headers);
      }
      case "cancel": {
        const managed = await rpc(cfg,"dodo_manage_target",{actor:user.id});
        await provider.product();
        await provider.call("/subscriptions/"+remoteId(managed.subscription,"sub_"),"PATCH",{cancel_at_next_billing_date:true});
        inBackground(scheduleReconciliation(cfg,user.id));
        return response({state:"processing"},headers,202);
      }
      default:return failure("VALIDATION_ERROR",422,headers);
    }
  } catch (error) {
    return error instanceof BillingError ? failure(error.code,error.status,headers) :
      error instanceof SyntaxError ? failure("VALIDATION_ERROR",422,headers) : failure("TEMPORARY_UNAVAILABLE",503,headers);
  }
});
