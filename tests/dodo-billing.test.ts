import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BillingSummary } from "../src/features/BillingControls";
import { amountMinor, checkoutInput, config, DodoProvider, hostedUrl, productId } from "../supabase/functions/_shared/dodo";
import { eventResource } from "../supabase/functions/_shared/dodo-reconcile";
import { testHostedUrl } from "../src/services/supabase/dodoBilling";
import { isDodoTestOrigin } from "../src/services/supabase/dodoTestOrigin";

const actor = "01f00000-0000-4000-8000-000000000001";
const attempt = "01f00000-0000-4000-8000-000000000002";
const key = ["dodo","test","fixture"].join("_");
const origin = "http://127.0.0.1:55179";
const input = checkoutInput(actor,"learner@example.invalid",origin,attempt);
const product = { product_id:productId,business_id:"bus_fixture",is_recurring:true,
  price:{ currency:"KZT",price:amountMinor,tax_inclusive:true,payment_frequency_count:1,payment_frequency_interval:"month",
    subscription_period_count:20,subscription_period_interval:"year" } };
const quote = { currency:"KZT",total_price:amountMinor,current_breakup:{total_amount:amountMinor},
  recurring_breakup:{total_amount:amountMinor},payment_method_required:true };

describe("Dodo TEST provider adapter",()=>{
  it("keeps both learner and staff TEST entry points on the approved loopback origins",()=>{
    expect(isDodoTestOrigin(origin)).toBe(true);
    expect(isDodoTestOrigin("http://127.0.0.1:5173")).toBe(true);
    for (const candidate of ["https://nuethub.pages.dev", "https://preview.nuethub.pages.dev", "http://localhost:5173"]) {
      expect(isDodoTestOrigin(candidate)).toBe(false);
    }
  });
  it("pins the product, country and return origin to server state",()=>{
    expect(input).toMatchObject({
      product_cart:[{product_id:productId,quantity:1}],billing_currency:"KZT",
      subscription_data:{trial_period_days:0},feature_flags:{allow_discount_code:false,allow_currency_selection:false},
      metadata:{nuet_account_id:actor,nuet_checkout_id:attempt,nuet_mode:"test_mode"},
      return_url:origin+"/workspace/profile?billing=return",
    });
  });
  it("checks the product and both provider totals",async()=>{
    const send=vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(product)).mockResolvedValueOnce(Response.json(quote));
    const provider=new DodoProvider(key,send);
    await expect(provider.product()).resolves.toBe("bus_fixture");
    await expect(provider.quote(input)).resolves.toBeUndefined();
    expect(send.mock.calls.map(([url])=>new URL(String(url)).origin)).toEqual(Array(2).fill("https://test.dodopayments.com"));
  });
  it.each([{currency:"USD"},{total_price:499999},{recurring_breakup:{total_amount:600000}}])("rejects a conflicting preview %#", async (override)=>{
    const provider=new DodoProvider(key,vi.fn().mockResolvedValue(Response.json({...quote,...override})));
    await expect(provider.quote(input)).rejects.toMatchObject({code:"BILLING_OFFER_MISMATCH"});
  });
  it("rejects a product expiring at the end of the first month",async()=>{
    const provider=new DodoProvider(key,vi.fn().mockResolvedValue(Response.json({
      ...product,price:{...product.price,subscription_period_interval:"month",subscription_period_count:1},
    })));
    await expect(provider.product()).rejects.toMatchObject({code:"BILLING_OFFER_MISMATCH"});
  });
  it("does not retry an ambiguous checkout POST",async()=>{
    const send=vi.fn<typeof fetch>().mockRejectedValue(new TypeError("network timeout"));
    const provider=new DodoProvider(key,send);
    await expect(provider.checkout(input)).rejects.toMatchObject({code:"PROVIDER_UNAVAILABLE",definitive:false});
    expect(send).toHaveBeenCalledTimes(1);
  });
  it.each(["https://checkout.dodopayments.com/session/1","https://test.checkout.dodopayments.com.example.org/",
    "https://user@test.checkout.dodopayments.com/","javascript:alert(1)"])("rejects unapproved checkout origin %s",(candidate)=>{
    expect(()=>hostedUrl(candidate,"checkout")).toThrow();
    expect(testHostedUrl(candidate)).toBeNull();
  });
  it("rejects both live mode and an unrelated Supabase project",()=>{
    const values:Record<string,string>={SUPABASE_URL:"https://zugrtquwhgtmksbcmnzd.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY:"server fixture",SUPABASE_ANON_KEY:"anon fixture",
      DODO_PAYMENTS_API_KEY:key,DODO_PAYMENTS_ENVIRONMENT:"test_mode",DODO_PAYMENTS_PRODUCT_ID:productId,
      NUETHUB_DODO_MODE:"staging"};
    vi.stubGlobal("Deno",{env:{get:(k:string)=>values[k]}});
    try {
      expect(config()).toMatchObject({appOrigin:origin});
      values.DODO_PAYMENTS_ENVIRONMENT="live_mode";
      expect(config()).toBeNull();
      values.DODO_PAYMENTS_ENVIRONMENT="test_mode";
      values.SUPABASE_URL="https://another.example.invalid";
      expect(config()).toBeNull();
    } finally { vi.unstubAllGlobals(); }
  });
  it("verifies the resource shape independently of the webhook event type",()=>{
    expect(eventResource({type:"subscription.renewed",data:{payload_type:"Subscription",subscription_id:"sub_fixture"}}))
      .toEqual({kind:"subscription",id:"sub_fixture"});
    expect(()=>eventResource({type:"subscription.renewed",data:{payload_type:"Payment",subscription_id:"sub_fixture"}})).toThrow();
    expect(eventResource({type:"constructor.active",data:{}})).toBeNull();
    expect(eventResource({type:"payment.unrecognized",data:{}})).toBeNull();
  });
  it("shows scheduled cancellation after reloading an on-hold subscription",()=>{
    const profile=renderToStaticMarkup(createElement(BillingSummary,{data:{enabled:true,checkout:null,payments:[],subscription:{
      status:"on_hold",paidThrough:"2026-12-29T13:22:39.921Z",cancelScheduled:true,accessState:"active",
      nextBilling:"2026-12-29T13:34:49.672Z",
    }}}));
    expect(profile).toContain("Cancellation scheduled");
    expect(profile).toContain("Last paid period ends");
    expect(profile).toContain(">Off<");
    expect(profile).not.toContain("Next billing date");
  });
});
