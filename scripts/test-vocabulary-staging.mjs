import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { request, rpc, stagingQa, stagingRef, verifyMfa } from "./staging-qa.mjs";

const qa=await stagingQa();
const report={ target:stagingRef, synthetic:true };
const stamp=crypto.randomUUID().slice(0,8);
const blocks=(data)=>[{type:"text",data}];
const right=crypto.randomUUID();
const term="QA vocabulary "+stamp;
const paidTerm="QA premium vocabulary "+stamp;
const draft={
  term, definition:"Verified QA definition", translation:"Verified QA translation", examples:blocks("Synthetic example"),
  topic_id:null, level:"medium", access_tier:"free", source:"Isolated staging smoke test", license:"Synthetic",
  rights_confirmed:true,
  contexts:[{ prompt_blocks:blocks("Choose the ___ for this isolated fixture."), options:[
    {id:right,blocks:blocks("Expected")},{id:crypto.randomUUID(),blocks:blocks("Alternative")},
  ], key:right, explanation:blocks("Explanation after the grade.") }],
};
const published=[];
let premium,admin;

async function error(client,name,args,code) {
  const result=await client.rpc(name,args);
  assert.equal(result.error,null);
  assert.equal(result.data?.error?.code,code);
}
async function publish(word_id,expected_revision,operation) {
  const review=await rpc(admin.client,"admin_review_word",{word_id,expected_revision,operation,
    reason:"M5 synthetic staging fixture "+operation});
  return rpc(admin.client,"admin_apply_word_review",{review_id:review.review_id,manifest_hash:review.manifest_hash,...request()});
}

try {
  admin=await qa.account("admin");
  const editor=await qa.account("editor");
  const free=await qa.account();
  premium=await qa.account();
  const batch=await rpc(editor.client,"admin_stage_vocab_import",
    {rows_json:[draft,{...draft,term:paidTerm,access_tier:"premium"}],...request()});
  assert.equal(batch.valid,true);
  const commit={batch_id:batch.id,manifest_hash:batch.hash,...request()};
  const {word_ids:ids}=await rpc(editor.client,"admin_commit_vocab_import",commit);
  assert.deepEqual((await rpc(editor.client,"admin_commit_vocab_import",commit)).word_ids,ids);
  assert.equal((await rpc(free.client,"vocab_page",{search:stamp})).items.length,0);
  await error(editor.client,"admin_review_word",{word_id:ids[0],expected_revision:1,operation:"publish",reason:"QA publication"},"PERMISSION_DENIED");
  await error(admin.client,"admin_review_word",{word_id:ids[0],expected_revision:1,operation:"publish",reason:"QA publication"},"MFA_REQUIRED");
  await verifyMfa(admin.client);
  for (const word_id of ids) published.push(await publish(word_id,1,"publish"));
  report.importMfaAndRoleScope=true;

  assert.deepEqual((await rpc(free.client,"vocab_page",{search:stamp})).items.map((word)=>word.term),[term]);
  await error(free.client,"start_vocab",{mode:"mixed",minutes:10,...request()},"PLAN_REQUIRED");
  const start={ mode:"mixed",minutes:5,...request() };
  const opened=await rpc(free.client,"start_vocab",start);
  const item=opened.items[0];
  assert.equal(item.term,term,"Staging fixture expects this isolated catalog to contain only its QA words");
  assert.equal(item.checked,null);
  assert.equal(item.revealed,null);
  const device=await qa.newDevice(free);
  assert.equal((await rpc(device,"start_vocab",start)).id,opened.id);
  assert.equal((await rpc(device,"resume_vocab",{session_id:opened.id})).deadline,opened.deadline);
  await error(premium.client,"resume_vocab",{session_id:opened.id},"NOT_FOUND");
  const target={ session_id:opened.id,item_id:item.itemId };
  await rpc(device,"reveal_word",{...target,...request()});
  const recalled=await rpc(device,"rate_recall",{...target,known:true,...request()});
  assert.equal(recalled.progress.mastered,false);
  const args={...target,context_item_id:item.context.id,option_id:right,...request()};
  const duplicate=await Promise.all([rpc(device,"check_context",args),rpc(free.client,"check_context",args)]);
  assert.deepEqual(duplicate[0],duplicate[1]);
  assert.equal(duplicate[0].progress.consecutiveDueSuccesses,1);
  await error(device,"check_context",{...args,...request()},"ALREADY_CHECKED");
  const finished=await rpc(free.client,"finish_vocab",{session_id:opened.id,...request()});
  assert.equal(finished.result.contextAnswered,1);
  await error(free.client,"start_vocab",{...start,...request()},"QUOTA_EXCEEDED");
  report.freeScopeResumeConcurrentGradeAndQuota=true;
  const dashboard=await rpc(free.client,"get_dashboard",{});
  assert.equal(dashboard.practice.firstAccuracy,null);
  assert.equal(dashboard.vocab.mastered,1);
  await error(free.client,"get_analytics",{period:30},"PLAN_REQUIRED");

  await qa.temporaryPremium(premium,true);
  assert.equal((await rpc(premium.client,"get_analytics",{period:30})).days,30);
  assert.equal((await rpc(premium.client,"vocab_page",{search:stamp})).items.length,2);
  const extended=await rpc(premium.client,"start_vocab",{mode:"context",minutes:10,...request()});
  assert.equal(Date.parse(extended.deadline)-Date.parse(extended.startedAt),600000);
  assert.equal(extended.items[0].term,null);
  await qa.temporaryPremium(premium,false);
  assert.equal((await rpc(premium.client,"resume_vocab",{session_id:extended.id})).status,"open");
  await rpc(premium.client,"finish_vocab",{session_id:extended.id,...request()});
  await error(premium.client,"start_vocab",{mode:"mixed",minutes:10,...request()},"PLAN_REQUIRED");
  await error(premium.client,"get_analytics",{period:30},"PLAN_REQUIRED");
  assert.equal((await rpc(premium.client,"get_analytics",{})).days,7);
  report.premiumDurationLeaseAndDowngrade=true;
} finally {
  try {
    for (const word of published) await publish(word.id,word.revision,"archive");
    report.fixturesArchived=true;
  } finally {
    if (premium) await qa.temporaryPremium(premium,false);
    await qa.revokeRoles();
    report.temporaryGrantsRevoked=true;
  }
}
await mkdir("coverage/m5",{recursive:true});
await writeFile("coverage/m5/staging-vocabulary.json",JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify(report));
