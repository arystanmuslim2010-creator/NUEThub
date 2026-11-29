import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { browserQa, localQa, workspacePage } from "./local-qa.mjs";

const app = "http://127.0.0.1:55174";
const students = [
  ["dashboard", "Dashboard", "Prepare with purpose."],
  ["practice-path", "Practice Path"],
  ["question-bank", "Question Bank"],
  ["mock-tests", "Mock Tests"],
  ["analytics", "Analytics"],
  ["vocabulary", "Vocabulary"],
  ["profile", "Profile"],
];
const admins = [
  ["overview", "Overview"], ["question-bank", "Question Bank"], ["practice-path", "Practice Path"],
  ["mock-tests", "Mock Tests"], ["vocabulary", "Vocabulary"], ["students", "Students"],
  ["archive", "Archive"], ["settings", "Settings"],
];
const { makeAccount } = await localQa();
const [student, admin, editor] = await Promise.all([makeAccount(), makeAccount("admin"), makeAccount("editor")]);
const browser = await browserQa();
const evidence = { student: [], admin: [] };

function expectSection(view, pageName) {
  return view.page.getByRole("main").getByRole("heading", { name: pageName, level: 1, exact: true }).waitFor();
}

async function traverse(view, base, sections, report) {
  for (const [slug, label, heading = label] of sections) {
    const target = app + base + slug;
    await view.nav.getByRole("button", { name: label, exact: true }).click();
    await view.page.waitForURL(target);
    await expectSection(view, heading);
    await view.page.reload();
    await expectSection(view, heading);
    assert.equal(view.page.url(), target);
    assert.equal(await view.nav.locator('[aria-current="page"]').textContent(), label);
    const response = await view.page.goto(target);
    assert.equal(response.status(), 200);
    await expectSection(view, heading);
    report.push(slug);
  }
}

try {
  const learner = await workspacePage(browser, app, student, 1440, 900);
  await expectSection(learner, "Prepare with purpose.");
  await traverse(learner, "/workspace/", students, evidence.student);
  await learner.nav.getByRole("button", { name: "Vocabulary", exact: true }).click();
  await expectSection(learner, "Vocabulary");
  await learner.nav.getByRole("button", { name: "Mock Tests", exact: true }).click();
  await expectSection(learner, "Mock Tests");
  await learner.page.goBack();
  await expectSection(learner, "Vocabulary");
  await learner.page.goForward();
  await expectSection(learner, "Mock Tests");
  for (const slug of ["/workspace/not-a-section", "/workspace/mock-tests?session=invalid"]) {
    await learner.page.goto(app + slug);
    await expectSection(learner, "Page not found");
  }
  await learner.page.goto(app + "/workspace/admin/students");
  await expectSection(learner, "Access denied");
  assert.equal(await learner.page.getByLabel("Support reason").count(), 0);
  await learner.context.close();

  const staff = await workspacePage(browser, app, admin, 390, 844, "/workspace/admin/students");
  await expectSection(staff, "Students");
  await staff.page.getByLabel("Support reason").waitFor();
  await traverse(staff, "/workspace/admin/", admins, evidence.admin);
  await staff.page.getByRole("heading", { name: "Security" }).waitFor();
  await staff.nav.getByRole("button", { name: "Vocabulary", exact: true }).click();
  await expectSection(staff, "Vocabulary");
  await staff.button("Student ↗").click();
  await expectSection(staff, "Prepare with purpose.");
  await staff.page.goBack();
  await expectSection(staff, "Vocabulary");
  assert.equal(staff.page.url(), app + "/workspace/admin/vocabulary");
  await staff.page.goForward();
  await expectSection(staff, "Prepare with purpose.");
  await staff.context.close();

  const readOnlyStaff = await workspacePage(browser, app, editor, 1440, 900, "/workspace/admin/students");
  await expectSection(readOnlyStaff, "Access denied");
  assert.equal(await readOnlyStaff.page.getByLabel("Support reason").count(), 0);
  await readOnlyStaff.page.goto(app + "/workspace/admin/question-bank");
  await expectSection(readOnlyStaff, "Question Bank");
  await readOnlyStaff.context.close();

  const deepLink = await workspacePage(browser, app, student, 390, 844, "/workspace/analytics");
  await expectSection(deepLink, "Analytics");
  await deepLink.page.goto(app + "/");
  await deepLink.page.getByRole("button", { name: "Explore the app", exact: true }).click();
  await expectSection(deepLink, "Prepare with purpose.");
  await deepLink.page.goBack();
  await deepLink.page.locator(".nh-landing").waitFor();
  await deepLink.page.goForward();
  await expectSection(deepLink, "Prepare with purpose.");
  await deepLink.context.close();
  Object.assign(evidence, { browserHistory: true, landingHistory: true, adminSwitch: true, signedOutDeepLinks: true, restrictedRoutes: true });
  await mkdir("coverage/workspace-routing", { recursive: true });
  await writeFile("coverage/workspace-routing/sections.json", JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify(evidence));
} finally { await browser.close(); }
