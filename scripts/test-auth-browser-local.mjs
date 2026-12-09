import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { browserQa, localApi, localQa, otp, rpcData } from "./local-qa.mjs";

assert.equal(process.env.NUETHUB_QA_ISOLATE, "auth", "Use the disposable Auth QA stack.");
const app = "http://127.0.0.1:55208";
const mailbox = "http://127.0.0.1:55824";
const { makeAccount, sql } = await localQa();
const workerKey = process.env.NUETHUB_TEST_SECRET_KEY;
const publishable = process.env.NUETHUB_TEST_PUBLISHABLE_KEY;
const api = createClient(localApi, publishable, { db: { schema: "nuet_api" }, auth: { persistSession: false } });
const worker = createClient(localApi, workerKey, { auth: { persistSession: false } });
const suffix = crypto.randomUUID();
const email = "nuethub-auth-" + suffix + "@example.com";
const firstPassword = "First-" + crypto.randomUUID() + "!";
const newPassword = "New-" + crypto.randomUUID() + "!";
const call = async (actor, name, args) => rpcData(await actor.rpc(name, args));
const request = () => ({ request_id: crypto.randomUUID() });

async function emailLink(address, subject, route, excluded = "") {
  const search = new URL("/api/v1/search", mailbox);
  search.searchParams.set("query", "to:" + address);
  for (let count = 0; count < 25; count++) {
    const { messages } = await (await fetch(search)).json();
    for (const message of messages ?? []) {
      if (!message.Subject?.includes(subject)) continue;
      const { HTML } = await (await fetch(mailbox + "/api/v1/message/" + encodeURIComponent(message.ID))).json();
      assert.match(HTML, /\/auth-assets\/nuethub-logo\.png/);
      assert.match(HTML, /width=device-width/);
      for (const href of (HTML ?? "").replaceAll("&amp;", "&").match(/https?:\/\/[^\s"'<>]+/g) ?? []) {
        const url = new URL(href);
        if (url.pathname === route && [app, localApi].includes(url.origin) && url.href !== excluded) return url.href;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 350));
  }
  throw Error("Expected local email did not arrive: " + subject);
}

const browser = await browserQa();
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
  const faults = [];
  page.on("pageerror", (error) => faults.push(error.name));
  const button = (name) => page.getByRole("button", { name, exact: true });
  const input = (label) => page.getByLabel(label, { exact: true });
  async function signIn(password) {
    await input("Email").fill(email);
    await input("Password").fill(password);
    await button("Sign in").click();
    await page.locator(".workspace-shell").waitFor();
  }
  await page.goto(app + "/workspace/analytics");
  await button("Create an account").click();
  await input("Email").fill(email);
  await input("Password").fill(firstPassword);
  await button("Create your account").click();
  await page.getByText("Check your email for the confirmation link.").waitFor();
  const initialLink = await emailLink(email, "Confirm your email", "/workspace/auth/confirm");
  assert.equal((await api.auth.signInWithPassword({ email, password: firstPassword })).error?.code, "email_not_confirmed");

  await button("Resend confirmation").click();
  await button("Resend confirmation").click();
  if (!(await page.getByText("If this address still needs confirmation, a new link is on its way.").isVisible())) {
    await page.getByRole("status").or(page.getByRole("alert")).waitFor();
    if (await page.getByRole("alert").isVisible()) {
      assert.match(await page.getByRole("alert").innerText(), /limit|too many/i);
      await page.waitForTimeout(4000);
      await button("Resend confirmation").click();
    }
  }
  await page.getByText("If this address still needs confirmation, a new link is on its way.").waitFor();
  const freshLink = await emailLink(email, "Confirm your email", "/workspace/auth/confirm", initialLink);
  await page.goto(freshLink);
  await button("Confirm email").waitFor();
  assert.equal(new URL(page.url()).hash, "");
  assert.equal((await api.auth.signInWithPassword({ email, password: firstPassword })).error?.code, "email_not_confirmed");
  await button("Confirm email").click();
  await page.getByRole("heading", { name: "Email confirmed" }).waitFor();
  await button("Continue").click();
  await signIn(firstPassword);
  assert.equal(new URL(page.url()).pathname, "/workspace/analytics");
  await page.reload();
  await page.locator(".workspace-shell").waitFor();
  const signed = await api.auth.signInWithPassword({ email, password: firstPassword });
  assert.equal(signed.error, null);
  const id = signed.data.user.id;
  const original = await call(api, "get_me");
  await call(api, "update_profile", { patch: { display_name: "Auth QA Learner" }, expected_revision: original.profile.revision, ...request() });

  const staff = await makeAccount("owner");
  const factor = await staff.client.auth.mfa.enroll({ factorType: "totp" });
  assert.equal(factor.error, null);
  assert.equal((await staff.client.auth.mfa.challengeAndVerify({ factorId: factor.data.id, code: otp(factor.data.totp.secret) })).error, null);
  const { subjects } = await call(staff.client, "admin_taxonomy_list");
  const subject = subjects.find((row) => row.code === "math");
  const topic = await call(staff.client, "admin_save_taxonomy", { kind: "topic", expected_revision: 0,
    changes: { subject_id: subject.id, title: "Auth test topic", code: "auth-qa-" + suffix }, ...request() });
  const key = crypto.randomUUID();
  const blocks = (data) => [{ type: "text", data }];
  const draft = await call(staff.client, "admin_create_question", { owner_kind: "bank", draft: {
    subject_id: subject.id, topic_id: topic.id, difficulty: "easy", prompt_blocks: blocks("Select the supported answer."),
    option_blocks: [{ id: key, blocks: blocks("A") }, { id: crypto.randomUUID(), blocks: blocks("B") }],
    correct_option_id: key, explanation_blocks: blocks("Synthetic explanation."),
    source: "Local QA", license: "Synthetic", rights_confirmed: true, access_tier: "free",
  }, ...request() });
  await call(staff.client, "publish_content", { kind: "question", entity_id: draft.id, expected_revision: draft.revision, ...request() });
  const { session } = await call(api, "start_practice", { mode: "bank", ordered_question_ids: [draft.id], ...request() });
  const [item] = session.items;
  await call(api, "check_practice_answer", { session_id: session.sessionId, item_id: item.itemId,
    question_revision_id: item.question.revisionId, selected_option_id: key, expected_item_revision: item.itemRevision, ...request() });

  await page.context().clearCookies();
  await page.evaluate(() => localStorage.clear());
  await page.goto(app + "/workspace/analytics");
  await button("Forgot password?").click();
  await input("Email").fill(email);
  await button("Send recovery link").click();
  await page.getByText("If an account exists for this address, a recovery link is on its way.").waitFor();
  const reset = await emailLink(email, "Reset your password", "/auth/v1/verify");
  await page.goto(reset);
  await page.getByRole("heading", { name: "Choose a new password" }).waitFor();
  await page.reload();
  await page.getByRole("heading", { name: "Choose a new password" }).waitFor();
  await input("New password").fill(newPassword);
  await button("Choose a new password").click();
  await input("Email").waitFor();
  await signIn(newPassword);
  assert.equal((await api.auth.signInWithPassword({ email, password: firstPassword })).error?.code, "invalid_credentials");
  const latest = await api.auth.signInWithPassword({ email, password: newPassword });
  assert.equal(latest.data.user.id, id);
  assert.equal((await call(api, "get_me")).profile.display_name, "Auth QA Learner");
  assert.equal((await call(api, "resume_practice")).items[0].checked?.correct, true);
  assert.equal(await sql("select count(*) from nuet_private.profiles where account_id='" + id + "'"), "1");

  const expired = await browser.newPage();
  await expired.goto(freshLink);
  await expired.getByRole("button", { name: "Confirm email", exact: true }).click();
  await expired.getByRole("alert").getByText(/invalid or expired/).waitFor();
  await expired.close();

  const inviteEmail = "nuethub-invite-" + suffix + "@example.com";
  assert.equal((await worker.auth.admin.inviteUserByEmail(inviteEmail)).error, null);
  const invitation = await emailLink(inviteEmail, "invited to NUEThub", "/workspace/auth/confirm");
  const guest = await browser.newPage();
  await guest.goto(invitation);
  await guest.getByRole("button", { name: "Accept invitation", exact: true }).click();
  await guest.getByRole("heading", { name: "Choose a new password" }).waitFor();
  await guest.getByLabel("New password", { exact: true }).fill("Guest-" + crypto.randomUUID() + "!");
  await guest.getByRole("button", { name: "Choose a new password", exact: true }).click();
  await guest.getByLabel("Email").waitFor();
  await guest.close();

  const changedEmail = "nuethub-changed-" + suffix + "@example.com";
  assert.equal((await api.auth.updateUser({ email: changedEmail })).error, null);
  const oldInbox = await emailLink(email, "Confirm your new email address", "/workspace/auth/confirm");
  const newInbox = await emailLink(changedEmail, "Confirm your new email address", "/workspace/auth/confirm");
  const change = await browser.newPage();
  for (const [index, href] of [oldInbox, newInbox].entries()) {
    await change.goto(href);
    await change.getByRole("button", { name: "Confirm email", exact: true }).click();
    await change.getByText("This link was accepted.", { exact: false }).waitFor();
    assert.equal((await worker.auth.admin.getUserById(id)).data.user.email, index === 0 ? email : changedEmail);
  }
  await change.close();
  assert.equal((await api.auth.signInWithPassword({ email: changedEmail, password: newPassword })).data.user.id, id);

  const oauth = await browser.newPage();
  await oauth.goto(app + "/workspace/analytics");
  let authorized;
  await oauth.route(localApi + "/auth/v1/authorize**", (route) => {
    authorized = new URL(route.request().url());
    return route.abort();
  });
  const authorizeRequest = oauth.waitForRequest((req) => req.url().startsWith(localApi + "/auth/v1/authorize"));
  await oauth.getByRole("button", { name: "Continue with Google" }).click();
  await authorizeRequest;
  assert.equal(authorized.searchParams.get("provider"), "google");
  assert.equal(authorized.searchParams.get("redirect_to"), app + "/workspace/auth/callback");
  assert.equal(authorized.searchParams.get("code_challenge_method"), "s256");
  assert.match(authorized.searchParams.get("code_challenge"), /^[A-Za-z0-9_-]{43}$/);
  await oauth.close();

  assert.deepEqual(faults, []);
  console.log("Local Auth PASS: Mailpit signup, resend, explicit confirmation, replay denial, PKCE recovery, reload, UUID and saved practice, invitation, dual email change, Google authorize parameters.");
} finally { await browser.close(); }
