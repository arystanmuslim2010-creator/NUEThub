import { BillingError, checkoutInput, DodoProvider, productId } from "./dodo.ts";
import { paymentMethodAuthorization, refundCoverage } from "./dodo-reconcile.ts";

const input = checkoutInput("actor","fixture@example.invalid","http://127.0.0.1:55179");
const sample = { currency:"KZT",total_price:500000,current_breakup:{total_amount:500000},
  recurring_breakup:{total_amount:500000},payment_method_required:true };

async function fails(run: () => Promise<unknown>, code: string, definitive: boolean) {
  try { await run(); }
  catch (error) {
    if (error instanceof BillingError && error.code===code && error.definitive===definitive) return;
    throw error;
  }
  throw new Error("Expected billing error " + code);
}

Deno.test("uses only Dodo TEST and validates the initial and recurring checkout totals",async ()=>{
  const provider = new DodoProvider("fixture",async (address,options)=>{
    if (String(address)!=="https://test.dodopayments.com/checkouts/preview" || options?.redirect!=="error")
      throw new Error("Unexpected provider destination");
    return Response.json(sample);
  });
  await provider.quote(input);
  await fails(()=>provider.call("https://live.dodopayments.com/checkouts"),"PAYMENT_NOT_CONFIGURED",false);
  if (input.product_cart[0].product_id!==productId || input.billing_currency!=="KZT")
    throw new Error("Unexpected checkout input");
});

Deno.test("rejects a discounted renewal or a wrong checkout currency",async ()=>{
  const discounted = new DodoProvider("fixture",async ()=>Response.json({...sample,recurring_breakup:{total_amount:499999}}));
  const wrongCurrency = new DodoProvider("fixture",async ()=>Response.json({...sample,currency:"USD"}));
  await fails(()=>discounted.quote(input),"BILLING_OFFER_MISMATCH",true);
  await fails(()=>wrongCurrency.quote(input),"BILLING_OFFER_MISMATCH",true);
});

Deno.test("accepts the live TEST catalog's title-cased interval names",async ()=>{
  const product = {product_id:productId,business_id:"bus_fixture",is_recurring:true,archived:false,price:{
    currency:"KZT",price:500000,tax_inclusive:true,payment_frequency_count:1,payment_frequency_interval:"Month",
    subscription_period_count:20,subscription_period_interval:"Year",trial_period_days:0,discount:0,
  }};
  const provider = new DodoProvider("fixture",async ()=>Response.json(product));
  if (await provider.product()!==product.business_id) throw new Error("Monthly catalog product was not validated");
});

Deno.test("treats timeout and provider failures as ambiguous checkout creation",async ()=>{
  const timeout = new DodoProvider("fixture",async ()=>{ throw new DOMException("Timeout","TimeoutError"); });
  const unavailable = new DodoProvider("fixture",async ()=>new Response(null,{status:502}));
  const rejected = new DodoProvider("fixture",async ()=>new Response(null,{status:422}));
  await fails(()=>timeout.checkout(input),"PROVIDER_UNAVAILABLE",false);
  await fails(()=>unavailable.checkout(input),"PROVIDER_UNAVAILABLE",false);
  await fails(()=>rejected.checkout(input),"PROVIDER_REJECTED",true);
});

Deno.test("an explicit zero-amount card authorization is not a charge",()=>{
  const authorization={is_update_payment_method:true,total_amount:0,service_periods:[]};
  if (!paymentMethodAuthorization(authorization) ||
      paymentMethodAuthorization({...authorization,is_update_payment_method:false}) ||
      paymentMethodAuthorization({...authorization,total_amount:500000}) ||
      paymentMethodAuthorization({...authorization,service_periods:[{}]})) throw new Error("Invalid authorization classification");
});

Deno.test("uses the original charge for a full refund and preserves partial refund currency",()=>{
  const payment={currency:"KZT",total_amount:500000};
  const complete=refundCoverage({is_partial:false,currency:"USD",amount:1000},payment);
  const partial=refundCoverage({is_partial:true,currency:"USD",amount:1000},payment);
  if (complete.amount!==500000 || complete.currency!=="KZT" || partial.amount!==1000 || partial.currency!=="USD")
    throw new Error("Refund coverage is not in the verified payment amount and currency");
});

Deno.test("a dashboard full refund of the remainder preserves its exact KZT amount",()=>{
  const payment={currency:"KZT",total_amount:500000};
  const partial=refundCoverage({is_partial:true,currency:"KZT",amount:100000},payment);
  const remaining=refundCoverage({is_partial:false,currency:"KZT",amount:400000},payment);
  if (partial.amount!==100000 || remaining.amount!==400000 || remaining.currency!=="KZT") {
    throw new Error("Dashboard refunds must sum to the original payment without overstating a refund entry");
  }
});
