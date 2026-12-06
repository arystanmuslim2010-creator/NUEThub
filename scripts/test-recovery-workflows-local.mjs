import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { browserQa, localQa, otp, rpcData, workspacePage } from "./local-qa.mjs";

assert.equal(process.env.NUETHUB_QA_ISOLATE, "final", "Use the disposable, populated Recovery QA stack");
const app = process.env.NUETHUB_TEST_APP ?? "http://127.0.0.1:55184";
const output = resolve(process.env.NUETHUB_VISUAL_OUTPUT ?? "docs/redesign/evidence/owner/recovery-workflows");
const { makeAccount, sql } = await localQa();
const [owner, student] = await Promise.all([makeAccount("owner"), makeAccount()]);
const call = async (actor, name, args = {}) => rpcData(await actor.client.rpc(name, args));
const request = () => ({ request_id: crypto.randomUUID() });
const factor = await owner.client.auth.mfa.enroll({ factorType: "totp" });
assert.equal(factor.error, null);
assert.equal((await owner.client.auth.mfa.challengeAndVerify({
  factorId: factor.data.id, code: otp(factor.data.totp.secret),
})).error, null);
const note = "Synthetic preview acceptance check";
const archiveFamilies = [
  ["path", "Practice Path", "Archived practice stage", "stages"],
  ["mocks", "Mock Tests", "Archived Mathematics · Section 02", "mock_papers"],
  ["vocab", "Vocabulary", "Archived review word", "words"],
];
await mkdir(output, { recursive: true });
const browser = await browserQa();
const verified = { archives: [], bank: false, settings: false, browser: browser.version() };
try {
  for (const [width, height] of [[1440,900],[390,844]]) {
    const staff = await workspacePage(browser,app,owner,width,height,"/workspace/admin/overview");
    await staff.button("Verify with authenticator").click();
    await staff.page.getByLabel("Authenticator code").fill(otp(factor.data.totp.secret));
    await staff.button("Verify").click();
    await staff.page.getByRole("alert").first().waitFor({ state: "hidden" });
    for (const theme of ["light","dark"]) {
      const switchTheme = staff.button("Dark mode");
      if (await switchTheme.getAttribute("aria-pressed") !== String(theme === "dark")) await switchTheme.click();
      await staff.page.waitForFunction((dark) => document.documentElement.classList.contains("dark") === dark, theme === "dark");
      await staff.go("Archive");
      for (const [family, label, search, table] of archiveFamilies) {
        const available = await call(owner,"admin_catalog_archive",{ collection: family, search });
        const archived = available.find((item) => item.status === "archived");
        assert(archived, "Run the populated visual fixtures before testing " + family);
        const archiveTabs = staff.page.getByRole("navigation",{ name: "Archived collections" });
        await archiveTabs.getByRole("button",{ name:label, exact:true }).click();
        await staff.page.getByLabel("Search archived titles").fill(archived.title);
        await staff.button("Search").click();
        let row = staff.page.getByRole("row").filter({ hasText: archived.title }).first();
        await row.getByRole("button",{ name:"Restore ↗", exact:true }).click();
        let dialog = staff.page.getByRole("dialog",{ name:"Restore as draft" });
        await dialog.getByLabel("Restoration note").fill(note);
        await staff.snapshot(resolve(output,["archive",family,width,theme,"restore"].join("-")+".png"));
        await dialog.getByRole("button",{ name:"Restore draft",exact:true }).click();
        await row.getByText("Restored draft",{ exact:true }).waitFor();
        assert.match(await row.getByRole("link",{name:"Open draft"}).getAttribute("href"), /\?draft=/);
        assert.equal(await sql("select status from nuet_private." + table + " where id='" + archived.id + "'"), "draft");
        if (family === "mocks") {
          const denied = await student.client.rpc("start_mock",{ paper_id:archived.id,...request() });
          assert.equal(denied.data?.error?.code,"NOT_FOUND");
        }
        await staff.page.reload();
        await archiveTabs.getByRole("button",{ name:label,exact:true }).click();
        await staff.page.getByLabel("Search archived titles").fill(archived.title);
        await staff.button("Search").click();
        row = staff.page.getByRole("row").filter({ hasText: archived.title }).filter({ hasText:"Restored draft" });
        await row.getByRole("button",{ name:"Discard restored draft",exact:true }).click();
        dialog = staff.page.getByRole("dialog",{ name:"Discard restored draft?" });
        await dialog.getByLabel("Reason for discarding").fill(note);
        await dialog.getByRole("button",{ name:"Discard draft",exact:true }).click();
        await staff.page.getByText("The item was returned to the archive.",{ exact:true }).waitFor();
        assert.equal(await sql("select status from nuet_private." + table + " where id='" + archived.id + "'"), "archived");
        verified.archives.push({ width,theme,family });
      }
      await staff.go("Settings");
      await staff.button("Load policy").click();
      const bank = staff.page.getByLabel("Shared Bank + Adaptive daily question budget");
      await bank.waitFor();
      const initial = await bank.inputValue();
      await bank.fill("1");
      await staff.button("Review changes").click();
      await staff.page.getByText("Questions per Adaptive session must fit the shared daily question budget.").waitFor();
      await staff.snapshot(resolve(output,["settings",width,theme,"invalid"].join("-")+".png"));
      await bank.fill(String(Number(initial)+1));
      await staff.button("Review changes").click();
      const policy = staff.page.getByRole("dialog",{ name:"Review Free plan changes" });
      await policy.getByLabel("Reason for change").fill(note);
      await staff.snapshot(resolve(output,["settings",width,theme,"diff"].join("-")+".png"));
      if (width === 1440 && theme === "light") {
        await policy.getByRole("button",{ name:"Confirm new version" }).click();
        await staff.page.getByText(/Free plan version .* is effective/).waitFor();
        await staff.button("Audit log").click();
        await staff.page.getByLabel("Event category").selectOption("access_policy");
        await staff.page.getByText("policy free publish",{ exact:true }).first().waitFor();
        await staff.snapshot(resolve(output,"settings-audit.png"));
        verified.settings = true;
      } else {
        await policy.getByRole("button",{ name:"Cancel" }).click();
      }
    }
    await staff.context.close();
  }
  const taxonomy = await call(owner,"admin_taxonomy_list");
  const topic = taxonomy.topics.find((item) => item.status === "active");
  const blocks = (data) => [{ type:"text",data }];
  const correct = crypto.randomUUID();
  const bank = await call(owner,"admin_create_question",{
    owner_kind:"bank", ...request(), draft: {
      subject_id:topic.subject_id,topic_id:topic.id,difficulty:"easy",access_tier:"free",
      prompt_blocks:blocks("Archive certification fixture"),explanation_blocks:blocks("Synthetic feedback."),
      source:"NUEThub local visual QA",license:"Synthetic",rights_confirmed:true,correct_option_id:correct,
      option_blocks:[{ id:correct,blocks:blocks("One") },{ id:crypto.randomUUID(),blocks:blocks("Two") }],
    },
  });
  let identity = await call(owner,"publish_content",{ kind:"question",entity_id:bank.id,expected_revision:bank.revision,...request() });
  for (const operation of ["archive","restore"]) {
    const review = await call(owner,"admin_review_publish",{
      entity_kind:"question",entity_id:bank.id,expected_revision:identity.revision,operation,reason:note,
    });
    identity = await call(owner,operation === "archive" ? "admin_archive" : "admin_restore",{
      review_id:review.review_id,manifest_hash:review.manifest_hash,expected_revision:identity.revision,...request(),
    });
  }
  assert.equal(identity.status,"archived");
  const discarded = await call(owner,"admin_discard_restored_bank_draft",{
    question_id:bank.id,expected_revision:identity.revision,reason:note,...request(),
  });
  assert.equal(discarded.status,"archived");
  assert.equal(await sql("select (draft_revision_id is null and live_revision_id is not null)::text from nuet_private.questions where id='" + bank.id + "'"),"true");
  verified.bank = true;
} finally {
  await browser.close();
  await writeFile(resolve(output,"workflow-results.json"),JSON.stringify(verified,null,2)+"\n");
}
