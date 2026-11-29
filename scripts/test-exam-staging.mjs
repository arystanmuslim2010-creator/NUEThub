import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { request,rpc,stagingQa,stagingRef,verifyMfa } from "./staging-qa.mjs";

const staging=await stagingQa();
const stamp=crypto.randomUUID().slice(0,10);
const evidence={ target:stagingRef,synthetic:true,importReplay:false,fullScore:null,answersPrivate:true,
  sameDeadlineSecondDevice:false,archivedDuringAttempt:false,rolesRevoked:false };
let admin;
let released;
let archived=false;
async function archive() {
  const review=await rpc(admin,"admin_review_mock",{ paper_id:released.id,expected_revision:released.revision,operation:"archive",
    reason:"Archive synthetic end-to-end exam fixture" });
  await rpc(admin,"admin_archive_mock",{ review_id:review.review_id,manifest_hash:review.manifest_hash,
    expected_revision:released.revision,...request() });
  archived=true;
}
const blocks=(data)=>[{type:"text",data}];
try {
  const staff=await staging.account("admin");
  const learner=await staging.account();
  admin=staff.client;
  const taxonomy=await rpc(admin,"admin_taxonomy_list");
  const format=taxonomy.formats.find((row)=>row.code==="nuet" && row.version===1);
  assert.deepEqual(format.sections.map(({required_count,duration_seconds})=>[required_count,duration_seconds]),[[30,3600],[30,3600]]);
  const metadata={ title:"Staging full mock QA "+stamp,description:"Synthetic isolated fixture",difficulty:"medium",
    access_tier:"premium",preview_enabled:true,format_id:format.id };
  const draft=await rpc(admin,"admin_save_mock",{ ...metadata,kind:"full",sections:{},expected_revision:0,...request() });
  const definition={ ...metadata,sections:format.sections.map((section)=>({
    code:section.code,duration_seconds:3600,rows:Array.from({length:30},(_,index)=>{
      const correct=crypto.randomUUID();
      return { question_ref:section.code+"-"+(index+1),draft:{
        subject_id:taxonomy.subjects.find((row)=>row.code===(section.code==="math"?"math":"ct")).id,
        topic_id:null,difficulty:"easy",access_tier:"premium",rights_confirmed:true,source:"Isolated staging QA",license:"Synthetic QA fixture",
        correct_option_id:correct,prompt_blocks:blocks("QA "+stamp+" "+section.code+" "+(index+1)),
        option_blocks:[{ id:correct,blocks:blocks("Synthetic answer") },
          { id:crypto.randomUUID(),blocks:blocks("Synthetic distractor") }],
        explanation_blocks:blocks("Private explanation "+stamp),
      } };
    }),
  })) };
  const batch=await rpc(admin,"admin_stage_mock_import",{ paper_id:draft.id,definition,expected_revision:draft.revision,...request() });
  assert.equal(batch.valid,true);
  const commit={ batch_id:batch.id,manifest_hash:batch.hash,...request() };
  const imported=await rpc(admin,"admin_commit_mock_import",commit);
  assert.deepEqual(await rpc(admin,"admin_commit_mock_import",commit),imported);
  evidence.importReplay=true;
  await verifyMfa(admin);
  const review=await rpc(admin,"admin_review_mock",{ paper_id:draft.id,expected_revision:imported.revision,
    reason:"Review isolated full mock fixture" });
  released=await rpc(admin,"admin_publish_mock",{ review_id:review.review_id,manifest_hash:review.manifest_hash,
    expected_revision:imported.revision,...request() });

  const client=learner.client;
  const start=(await rpc(client,"start_mock",{ paper_id:draft.id,...request() })).exam;
  assert.equal(start.section.items.length,30);
  assert(!JSON.stringify(start).includes("Private explanation"));
  assert(!JSON.stringify(start).includes("QA "+stamp+" ctps "));
  assert.equal((await client.rpc("get_mock_review",{ attempt_id:start.attemptId })).data.error.code,"NOT_FOUND");
  const item=start.section.items[0];
  const receipt=await rpc(client,"save_exam_answer",{ attempt_id:start.attemptId,section_id:start.section.id,item_id:item.itemId,
    option_id:definition.sections[0].rows[0].draft.correct_option_id,expected_item_revision:item.itemRevision,...request() });
  assert(!Object.hasOwn(receipt,"correct"));
  const device=await staging.newDevice(learner);
  const resumed=await rpc(device,"resume_mock",{ attempt_id:start.attemptId });
  assert.equal(resumed.section.deadline,start.section.deadline);
  assert.equal(resumed.section.items[0].chosenOptionId,receipt.chosenOptionId);
  evidence.sameDeadlineSecondDevice=true;
  assert.equal((await admin.rpc("resume_mock",{attempt_id:start.attemptId})).data.error.code,"NOT_FOUND");
  await archive();
  const between=await rpc(device,"submit_exam_section",{ attempt_id:start.attemptId,section_id:start.section.id,
    expected_section_revision:start.section.revision,...request() });
  assert.equal(between.status,"between");
  assert.equal((await device.rpc("get_mock_result",{attempt_id:start.attemptId})).data.error.code,"NOT_FOUND");
  const second=await rpc(device,"start_next_section",{ attempt_id:start.attemptId,expected_revision:between.revision,...request() });
  assert.equal(second.section.items.length,30);
  evidence.archivedDuringAttempt=true;
  await rpc(device,"submit_exam_section",{ attempt_id:start.attemptId,section_id:second.section.id,
    expected_section_revision:second.section.revision,...request() });
  const score=await rpc(device,"get_mock_result",{ attempt_id:start.attemptId });
  assert.deepEqual([score.correct,score.answered,score.total,score.skipped],[1,1,60,59]);
  const closed=await rpc(device,"get_mock_review",{ attempt_id:start.attemptId });
  assert.equal(closed.items[0].correctOptionId,receipt.chosenOptionId);
  assert.equal((await device.rpc("start_mock",{paper_id:draft.id,...request()})).data.error.code,"NOT_FOUND");
  evidence.fullScore=score.correct+"/"+score.total;
} finally {
  try { if (released && !archived) await archive(); }
  finally { await staging.revokeRoles(); }
  evidence.rolesRevoked=true;
}
await writeFile("coverage/m4/staging-exam.json",JSON.stringify(evidence,null,2)+"\n");
console.log(JSON.stringify(evidence));
