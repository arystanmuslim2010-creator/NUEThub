import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { browserQa,localQa,otp,rpcData,workspacePage } from "./local-qa.mjs";

const app=process.env.NUETHUB_TEST_APP ?? "http://127.0.0.1:55176";
const output="coverage/m4";
const { makeAccount,sql }=await localQa();
const [admin,learner,premium]=await Promise.all([makeAccount("admin"),makeAccount(),makeAccount()]);
const call=async (actor,name,args) => rpcData(await actor.client.rpc(name,args));
const request=() => ({ request_id: crypto.randomUUID() });
const factor=await admin.client.auth.mfa.enroll({ factorType:"totp" });
assert.equal(factor.error,null);
assert.equal((await admin.client.auth.mfa.challengeAndVerify({
  factorId:factor.data.id,code:otp(factor.data.totp.secret),
})).error,null);
const taxonomy=await call(admin,"admin_taxonomy_list");
const format=taxonomy.formats.find((row)=>row.code==="nuet" && row.version===1);
const stamp=crypto.randomUUID().slice(0,8);
const title="Local examination "+stamp;
const paper=await call(admin,"admin_save_mock",{
  kind:"full",title,description:"Synthetic full-paper QA",difficulty:"medium",access_tier:"premium",preview_enabled:true,
  format_id:format.id,sections:{},expected_revision:0,...request(),
});
const makeBlocks=(data)=>[{type:"text",data}];
const sections=format.sections.map((section)=>{
  const subject=taxonomy.subjects.find((row)=>row.code===(section.code==="math"?"math":"ct")).id;
  return { code:section.code,duration_seconds:section.duration_seconds,rows:Array.from({ length:section.required_count },(_,index)=>{
    const correct=crypto.randomUUID();
    return { question_ref:section.code+"-"+(index+1),draft:{
      subject_id:subject,topic_id:null,difficulty:"easy",access_tier:"premium",rights_confirmed:true,
      source:"Local test",license:"Local synthetic fixture",correct_option_id:correct,
      prompt_blocks:makeBlocks((section.code==="math"?"Mathematics":"Thinking")+" item "+(index+1)+" "+stamp),
      option_blocks:[{ id:correct,blocks:makeBlocks("Expected synthetic choice") },
        { id:crypto.randomUUID(),blocks:makeBlocks("Incorrect synthetic choice") }],
      explanation_blocks:makeBlocks("Answer details released after finalization."),
    } };
  }) };
});
await sql("insert into nuet_private.entitlement_grants(account_id,source_type,source_ref,plan_code,valid_from,valid_until) values ('"+
  premium.id+"','manual','qa-exam-"+premium.id+"','premium',now(),now()+interval '1 hour')");
await mkdir(output,{ recursive:true });
const browser=await browserQa();
const result={ browser:browser.version(),viewports:[1440,390],imports:0,fullScore:null,deadlinePreserved:false,
  crossTabConflict:false,repeatSubmit:false,leaseAfterExpiry:false };
try {
  const staff=await workspacePage(browser,app,admin,1440,1000);
  await staff.button("Admin").click();
  await staff.go("Settings");
  await staff.button("Security").click();
  await staff.button("Set up or verify authenticator").click();
  await staff.page.getByLabel("Authenticator code").fill(otp(factor.data.totp.secret));
  await staff.button("Verify").click();
  await staff.page.getByText("Authenticator verified for this session.").waitFor();
  await staff.go("Mock Tests");
  const row=staff.page.getByRole("row").filter({hasText:title});
  await row.locator("summary").click();
  await row.getByRole("button",{name:"Import paper",exact:true}).click();
  await staff.page.getByLabel("CSV or JSON file").setInputFiles({
    name:"full-mock.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify({sections})),
  });
  await staff.button("Preview import").click();
  await staff.page.getByRole("heading",{name:"Mathematics · 30 / 30"}).waitFor();
  await staff.page.getByRole("heading",{name:"Critical Thinking & Problem Solving · 30 / 30"}).waitFor();
  await staff.button("Create mock draft").click();
  await staff.page.getByText("Mock draft imported.").waitFor();
  result.imports=60;
  await row.locator("summary").click();
  await row.getByRole("button",{name:"Publish",exact:true}).click();
  const dialog=staff.page.getByRole("dialog",{name:"Publish mock"});
  await staff.snapshot(output+"/1440-staff-review.png");
  await dialog.getByRole("button",{name:"Publish",exact:true}).click();
  await staff.page.getByText("Mock published.").waitFor();
  await staff.context.close();

  const desktop=await workspacePage(browser,app,learner,1440,1000);
  await desktop.go("Mock Tests");
  await desktop.page.locator(".exam-feature, .exam-ledger-row")
    .filter({has:desktop.page.getByRole("heading",{name:title,exact:true})})
    .getByRole("button",{name:"Start test",exact:true}).click();
  await desktop.page.getByRole("dialog",{name:"Ready to begin?"}).getByRole("button",{name:"Begin test",exact:true}).click();
  await desktop.page.getByRole("heading",{name:"Mathematics",exact:true}).waitFor();
  assert.equal(await desktop.page.getByText("Thinking item 1 "+stamp).count(),0);
  assert.equal(await desktop.page.getByText("Answer details released after finalization.").count(),0);
  const first=await call(learner,"resume_mock");
  assert.equal(first.section.items.length,30);
  assert.equal(Date.parse(first.section.deadline)-Date.parse(first.section.startedAt),3600000);
  await desktop.page.getByRole("button",{name:/Expected synthetic choice/}).click();
  await desktop.page.locator(".answer.selected").waitFor();
  await desktop.button("Mark for review").click();
  await desktop.button("Marked").waitFor();
  const examLink = app + "/workspace/mock-tests?session=" + first.attemptId;
  await desktop.page.waitForURL(examLink);
  await desktop.page.reload();
  await desktop.button("Marked").waitFor();
  await desktop.page.locator(".answer.selected").waitFor();
  await desktop.page.goBack();
  await desktop.button("Resume exam").waitFor();
  await desktop.page.goForward();
  await desktop.button("Marked").waitFor();
  result.attemptUrlRecovery = true;
  await desktop.snapshot(output+"/1440-exam.png");
  await desktop.context.close();

  const mobile=await workspacePage(browser,app,learner,390,844);
  await mobile.go("Mock Tests");
  await mobile.button("Resume exam").click();
  await mobile.page.getByRole("heading",{name:"Mathematics",exact:true}).waitFor();
  await mobile.page.evaluate(()=>{ Date.now=()=>0; });
  await mobile.button("Marked").waitFor();
  const restored=await call(learner,"resume_mock");
  assert.equal(restored.section.deadline,first.section.deadline);
  assert.equal(restored.section.items[0].flagged,true);
  assert.equal(restored.section.items[0].chosenOptionId,sections[0].rows[0].draft.correct_option_id);
  result.deadlinePreserved=true;
  await mobile.snapshot(output+"/390-exam.png");
  await mobile.button("Submit section").click();
  await mobile.button("Confirm").click();
  await mobile.page.getByRole("heading",{name:"Section complete."}).waitFor();
  assert.equal(await mobile.page.getByText("Answer details released after finalization.").count(),0);
  await mobile.button("Start next section").click();
  await mobile.page.getByRole("heading",{name:"Critical Thinking & Problem Solving",exact:true}).waitFor();
  await mobile.page.getByRole("button",{name:/Expected synthetic choice/}).click();
  await mobile.page.locator(".answer.selected").waitFor();
  await mobile.button("Submit section").click();
  await mobile.button("Confirm").click();
  await mobile.page.getByRole("heading",{name:"Your results",exact:true}).waitFor();
  await mobile.page.getByText("2 answered · 58 unanswered",{exact:true}).waitFor();
  await mobile.page.getByLabel("Review filter").selectOption("flagged");
  await mobile.page.getByText("Answer details released after finalization.",{exact:true}).waitFor();
  await mobile.snapshot(output+"/390-result.png");
  const score=await call(learner,"get_mock_result",{ attempt_id:first.attemptId });
  assert.equal(score.correct,2);
  assert.equal(score.total,60);
  result.fullScore=score.correct+"/"+score.total;
  await mobile.context.close();

  const paid=(await call(premium,"start_mock",{ paper_id:paper.id,...request() })).exam;
  const item=paid.section.items[0];
  const params={ attempt_id:paid.attemptId,section_id:paid.section.id,item_id:item.itemId,expected_item_revision:item.itemRevision };
  const racers=await Promise.all([
    premium.client.rpc("save_exam_answer",{ ...params,option_id:sections[0].rows[0].draft.correct_option_id,...request() }),
    premium.client.rpc("set_exam_flag",{ ...params,flagged:true,...request() }),
  ]);
  assert.equal(racers.filter(({data})=>data?.ok).length,1);
  assert.equal(racers.filter(({data})=>data?.error?.code==="REVISION_CONFLICT").length,1);
  result.crossTabConflict=true;
  await sql("update nuet_private.entitlement_grants set valid_until=clock_timestamp() where account_id='"+premium.id+"'");
  assert.equal((await call(premium,"resume_mock",{attempt_id:paid.attemptId})).section.deadline,paid.section.deadline);
  result.leaseAfterExpiry=true;
  const submit={ attempt_id:paid.attemptId,section_id:paid.section.id,expected_section_revision:paid.section.revision,...request() };
  const replays=await Promise.all([call(premium,"submit_exam_section",submit),call(premium,"submit_exam_section",submit)]);
  assert(replays.every((data)=>data.status==="between"));
  assert.equal(await sql("select count(*) from nuet_private.exam_section_results where mock_attempt_id='"+paid.attemptId+"'"),"1");
  result.repeatSubmit=true;
  await writeFile(output+"/browser.json",JSON.stringify(result,null,2)+"\n");
  console.log(JSON.stringify(result));
} finally {
  await browser.close();
}
