import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createClient } from "@supabase/supabase-js";
import { otp,rpcData } from "./local-qa.mjs";

export const stagingRef="zugrtquwhgtmksbcmnzd";
const exec=promisify(execFile);
const api="https://"+stagingRef+".supabase.co";
const config={ db:{schema:"nuet_api"},auth:{persistSession:false,autoRefreshToken:false} };
export async function stagingQa() {
  const publicKey=process.env.NUETHUB_QA_STAGING_PUBLISHABLE_KEY;
  const secret=process.env.NUETHUB_QA_STAGING_SECRET_KEY;
  assert(process.env.NUETHUB_QA_STAGING_REF===stagingRef && publicKey?.startsWith("sb_publishable_") &&
    (secret?.startsWith("sb_secret_") || secret?.startsWith("eyJ")), "Existing NUEThub-staging credentials are required");
  const newClient=()=>createClient(api,publicKey,config);
  const worker=createClient(api,secret,config);
  const staff=[];
  async function staffRole(sql) {
    try {
      await exec(process.execPath,["node_modules/supabase/dist/supabase.js","db","query","--remote="+stagingRef,"--yes",sql],
        { windowsHide:true,timeout:30000 });
    } catch { throw new Error("Could not update the synthetic QA role on NUEThub-staging"); }
  }
  async function account(role="student") {
    assert(["student","editor","admin"].includes(role));
    const email="nuethub-isolated-qa-"+crypto.randomUUID()+"@example.com";
    const password=crypto.randomUUID()+"Aa!";
    const created=await worker.auth.admin.createUser({ email,password,email_confirm:true });
    assert.equal(created.error?.code,undefined,"Could not create staging QA account");
    const fixture={ email,password,client:newClient() };
    await signIn(fixture);
    const profile=await rpc(fixture.client,"account_bootstrap",request());
    assert.match(profile.id,/^[0-9a-f-]{36}$/);
    if (role!=="student") {
      staff.push({ id:profile.id,role });
      await staffRole("insert into nuet_private.user_roles(account_id,role) values ('"+profile.id+"','"+role+"')");
    }
    return { ...fixture,id:profile.id };
  }
  async function signIn(fixture) {
    const { error }=await fixture.client.auth.signInWithPassword({ email:fixture.email,password:fixture.password });
    assert.equal(error?.code,undefined,"Could not sign in as synthetic staging account");
  }
  async function newDevice(fixture) {
    const isolated={ ...fixture,client:newClient() };
    await signIn(isolated);
    return isolated.client;
  }
  async function revokeRoles() {
    for (const entry of staff) {
      await staffRole("update nuet_private.user_roles set revoked_at=clock_timestamp() where account_id='"+
        entry.id+"' and role='"+entry.role+"' and revoked_at is null");
    }
  }
  return { account,newDevice,revokeRoles };
}

export const request=()=>({ request_id:crypto.randomUUID() });
export const rpc=async (client,name,args)=>rpcData(await client.rpc(name,args));
export async function verifyMfa(client) {
  const enrollment=await client.auth.mfa.enroll({factorType:"totp"});
  assert.equal(enrollment.error?.code,undefined,"Could not enroll synthetic staging MFA");
  const verified=await client.auth.mfa.challengeAndVerify({ factorId:enrollment.data.id,code:otp(enrollment.data.totp.secret) });
  assert.equal(verified.error?.code,undefined,"Synthetic staging MFA could not be verified");
}
