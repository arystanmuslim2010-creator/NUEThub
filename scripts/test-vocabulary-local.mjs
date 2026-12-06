import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { browserQa, localQa, otp, rpcData, workspacePage } from "./local-qa.mjs";

const app = process.env.NUETHUB_TEST_APP ?? "http://127.0.0.1:55177";
const output = "coverage/m5";
const { makeAccount, sql } = await localQa();
const [admin, free, premium] = await Promise.all([makeAccount("admin"), makeAccount(), makeAccount()]);
const factor = await admin.client.auth.mfa.enroll({ factorType: "totp" });
assert.equal(factor.error, null);
assert.equal((await admin.client.auth.mfa.challengeAndVerify({
  factorId: factor.data.id, code: otp(factor.data.totp.secret),
})).error, null);
await sql("insert into nuet_private.entitlement_grants(account_id,source_type,source_ref,plan_code,valid_from,valid_until) values ('"+
  premium.id+"','manual','qa-vocab-"+premium.id+"','premium',now(),now()+interval '1 hour')");
const stamp = crypto.randomUUID().slice(0,8);
const freeTerm = "Synthetic free " + stamp;
const paidTerm = "Synthetic premium " + stamp;
const anotherFreeTerm = "Synthetic second free " + stamp;
const key = crypto.randomUUID();
const request = () => ({ request_id: crypto.randomUUID() });
const blocks = (data) => [{ type: "text", data }];
const draft = {
  term: paidTerm, definition: "Synthetic definition", translation: "Synthetic translation", examples: blocks("Paid example"),
  topic_id: null, level: "medium", access_tier: "premium", source: "Isolated test", license: "Synthetic", rights_confirmed: true,
  contexts: [{ prompt_blocks: blocks("A second ___ synthetic prompt"), options: [
    { id: key, blocks: blocks("Expected answer") }, { id: crypto.randomUUID(), blocks: blocks("Other answer") },
  ], key, explanation: blocks("Reviewed context explanation") }],
};
const call = async (actor, name, args = {}) => rpcData(await actor.client.rpc(name,args));
await mkdir(output,{ recursive: true });
const browser = await browserQa();
const report = { browser: browser.version(), viewports: [1440,768,390] };

async function publish(staff, term) {
  const row = staff.page.getByRole("row").filter({ hasText: term });
  await row.locator("summary").click();
  await row.getByRole("button", { name: "Publish", exact: true }).click();
  const dialog=staff.page.getByRole("dialog",{name:"Publish vocabulary word"});
  assert.equal(await dialog.getByLabel("Reason for sensitive changes").isVisible(),false);
  await dialog.getByRole("button",{name:"Publish",exact:true}).click();
  await staff.page.getByText("Word published.", { exact: true }).waitFor();
}

try {
  const staff = await workspacePage(browser,app,admin,1440,1000);
  await staff.button("Admin").click();
  await staff.go("Settings");
  await staff.button("Security").click();
  await staff.button("Set up or verify authenticator").click();
  await staff.page.getByLabel("Authenticator code").fill(otp(factor.data.totp.secret));
  await staff.button("Verify").click();
  await staff.page.getByText("Authenticator verified for this session.").waitFor();
  await staff.go("Vocabulary");
  await staff.button("Add word").click();
  for (const [field, value] of [
    ["Word",freeTerm], ["Translation","Free translation"], ["Definition","Free definition"], ["Examples","Free example"],
    ["Source","Synthetic QA"], ["License","Synthetic"], ["Prompt","A sample ___ sentence"], ["Option 1","Correct option"],
    ["Option 2","Wrong option"], ["Option 3","Three"], ["Option 4","Four"], ["Explanation","Context feedback from the server."],
  ]) await staff.page.getByLabel(field,{ exact:true }).fill(value);
  await staff.page.getByRole("dialog").locator('select[name="access"]').selectOption("free");
  await staff.page.getByRole("combobox",{name:/Correct option/}).selectOption({ label:"Option 1" });
  await staff.page.getByLabel("Rights confirmed for publication").check();
  await staff.button("Save draft").click();
  await staff.page.getByText("Vocabulary draft saved.",{exact:true}).waitFor();
  const newWord = staff.page.getByRole("row").filter({ hasText: freeTerm });
  await newWord.locator("summary").click();
  await newWord.getByRole("button",{name:"Preview",exact:true}).click();
  await staff.page.getByText("Staff preview · no learner progress is recorded").waitFor();
  await staff.snapshot(output+"/1440-staff-word.png");
  await staff.button("Close").click();
  await publish(staff,freeTerm);
  await staff.button("Import words").click();
  await staff.page.getByLabel("CSV or JSON file").setInputFiles({
    name:"words.json", mimeType:"application/json",
    buffer:Buffer.from(JSON.stringify([draft,{ ...draft,term:anotherFreeTerm,access_tier:"free" }])),
  });
  await staff.button("Preview import").click();
  await staff.page.getByText("2 validated rows").waitFor();
  await staff.button("Create word drafts").click();
  await staff.page.getByText("Word drafts imported.",{exact:true}).waitFor();
  await publish(staff,paidTerm);
  await publish(staff,anotherFreeTerm);
  report.staffDraftImportPublished=true;
  await staff.context.close();

  const desktop=await workspacePage(browser,app,free,1440,1000);
  await desktop.page.getByRole("heading",{name:"Dashboard"}).waitFor();
  await desktop.page.getByRole("heading",{name:"What to work on next"}).waitFor();
  await desktop.snapshot(output+"/1440-dashboard.png");
  await desktop.go("Vocabulary");
  await desktop.page.locator(".vocab-word-row").getByText(freeTerm,{exact:true}).waitFor();
  assert.equal(await desktop.page.getByText(paidTerm,{exact:true}).count(),0);
  assert.equal(await desktop.page.getByRole("radio",{name:"10 minutes"}).isEnabled(),false);
  await desktop.button("Start session").click();
  await desktop.page.getByRole("heading",{name:"Flashcards",level:1,exact:true}).waitFor();
  const opacity=await desktop.page.locator(".flashcard").evaluate((el)=>getComputedStyle(el).opacity);
  assert.equal(await desktop.button("Known").count(),0);
  assert.equal(await desktop.button("Still learning").count(),0);
  await desktop.button("Show meaning").click();
  await desktop.page.locator('.vocab-card[data-revealed="true"]').waitFor();
  assert.equal(await desktop.page.locator(".flashcard").evaluate((el)=>getComputedStyle(el).opacity),opacity);
  await desktop.button("Known").click();
  await desktop.page.getByText(/5-minute session · 2 of 2/).waitFor();
  const before=await call(free,"resume_vocab");
  await desktop.page.waitForURL((url) => url.pathname === "/workspace/vocabulary" && url.searchParams.has("session"));
  const vocabLink=desktop.page.url();
  await desktop.page.reload();
  await desktop.page.getByText(/5-minute session · 2 of 2/).waitFor();
  assert.equal(desktop.page.url(),vocabLink);
  await desktop.page.goBack();
  await desktop.button("Resume session").waitFor();
  await desktop.page.goForward();
  await desktop.page.getByText(/5-minute session · 2 of 2/).waitFor();
  report.vocabularyUrlRecovery=true;
  assert.equal(before.items[0].checked,null);
  assert.equal((await call(free,"vocab_summary")).mastered,0);
  await desktop.context.close();

  const mobile=await workspacePage(browser,app,free,390,844);
  await mobile.go("Profile");
  await mobile.page.getByRole("button",{name:"Dark",exact:true}).click();
  await mobile.page.locator("html.dark").waitFor();
  await mobile.go("Dashboard");
  await mobile.button("Resume vocabulary").click();
  await mobile.page.getByRole("heading",{name:"Flashcards",level:1,exact:true}).waitFor();
  const after=await call(free,"resume_vocab");
  assert.equal(after.deadline,before.deadline);
  assert.equal(after.items[0].known,true);
  assert.equal(after.position,1);
  report.crossDeviceResume=true;
  await mobile.snapshot(output+"/390-vocabulary-dark.png");
  await mobile.button("Show meaning").click();
  await mobile.button("Still learning").click();
  await mobile.page.getByRole("heading",{name:"Session complete",exact:true}).waitFor();
  assert.equal((await call(free,"vocab_summary")).learned,1);
  assert.equal((await call(free,"vocab_summary")).mastered,0);
  await mobile.button("Back to Vocabulary").click();
  await mobile.page.getByText(/Daily session used/).waitFor();
  await mobile.go("Analytics");
  await mobile.page.getByRole("heading",{name:"Weekly activity"}).waitFor();
  assert.equal(await mobile.page.getByRole("combobox",{name:/Period/}).count(),0);
  await mobile.snapshot(output+"/390-analytics-dark.png");
  report.freeScopeQuotaAndAnalytics=true;
  await mobile.context.close();

  const paid=await workspacePage(browser,app,premium,1440,1000);
  await paid.go("Vocabulary");
  await paid.page.locator(".vocab-word-row").getByText(paidTerm,{exact:true}).waitFor();
  assert.equal(await paid.page.getByRole("radio",{name:"10 minutes"}).isEnabled(),true);
  await paid.page.getByRole("radio",{name:"10 minutes"}).check();
  await paid.button("Start session").click();
  await paid.page.getByRole("heading",{name:"Flashcards",level:1,exact:true}).waitFor();
  const premiumSession=await call(premium,"resume_vocab");
  assert.equal(Date.parse(premiumSession.deadline)-Date.parse(premiumSession.startedAt),600000);
  assert.equal(premiumSession.items.length,3);
  for(let index=0;index<3;index++) {
    await paid.page.getByText(new RegExp("10-minute session · "+(index+1)+" of 3")).waitFor();
    assert.equal(await paid.button("Check answer").count(),0);
    await paid.button("Show meaning").click();
    await paid.button(index===0?"Known":"Still learning").click();
  }
  await paid.page.getByRole("heading",{name:"Vocabulary test",exact:true}).waitFor();
  await paid.page.reload();
  await paid.page.getByRole("heading",{name:"Vocabulary test",exact:true}).waitFor();
  for(let index=0;index<3;index++) {
    await paid.page.getByText(new RegExp("10-minute session · "+(index+1)+" of 3")).waitFor();
    await paid.page.getByRole("button",{name:/Correct option|Expected answer/}).click();
    await paid.button("Check answer").click();
    await paid.page.getByRole("button",{name:/^Continue/}).click();
  }
  await paid.page.getByRole("heading",{name:"Session complete",exact:true}).waitFor();
  await paid.page.getByText("Learned",{exact:true}).first().waitFor();
  assert.equal((await call(premium,"vocab_summary")).mastered,0);
  report.phasedTest=true;
  await paid.go("Analytics");
  await paid.button("30 days").click();
  await paid.page.locator(".tag").filter({hasText:"Last 30 days"}).waitFor();
  assert.equal((await call(premium,"get_analytics",{period:30})).days,30);
  await paid.snapshot(output+"/1440-analytics.png");
  report.premiumDurationAndFilters=true;
  const response=await premium.client.rpc("resume_vocab",{session_id:before.id});
  assert.equal(response.data?.error?.code,"NOT_FOUND");
  report.accountIsolation=true;
  const tablet=await workspacePage(browser,app,free,768,950);
  await tablet.page.locator("html.dark").waitFor();
  await tablet.go("Vocabulary");
  await tablet.page.locator(".vocab-word-row").getByText(freeTerm,{exact:true}).waitFor();
  await tablet.page.locator(".vocab-word-list").getByText("Known",{exact:true}).waitFor();
  await tablet.page.locator(".vocab-word-list").getByText("Still learning",{exact:true}).waitFor();
  await tablet.snapshot(output+"/768-vocabulary-dark.png");
  report.themePersisted=true;
} finally {
  await browser.close();
}
await writeFile(output+"/browser.json",JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify(report));
