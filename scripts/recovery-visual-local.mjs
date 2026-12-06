import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { browserQa, localQa, otp, rpcData, workspacePage } from "./local-qa.mjs";
import { populateRecovery } from "./recovery-populated-fixtures.mjs";

const app = process.env.NUETHUB_TEST_APP ?? "http://127.0.0.1:55173";
const handoff = resolve(process.argv[2] ?? "NUEThub_Redesign_Handoff", "references/primary");
const output = resolve(process.env.NUETHUB_VISUAL_OUTPUT ?? "docs/redesign/evidence/owner/recovery-matrix");
const allScreens = [
  ["dashboard", "dashboard"], ["practice", "practice-path"], ["bank", "question-bank"],
  ["mock", "mock-tests"], ["vocabulary", "vocabulary"], ["analytics", "analytics"], ["profile", "profile"],
  ["admin/overview", "admin/overview"], ["admin/bank", "admin/question-bank"],
  ["admin/path", "admin/practice-path"], ["admin/mock", "admin/mock-tests"],
  ["admin/vocabulary", "admin/vocabulary"], ["admin/students", "admin/students"],
  ["admin/archive", "admin/archive"], ["admin/settings", "admin/settings"],
];
const requested = process.env.NUETHUB_VISUAL_ROUTES?.split(",");
const matchStudentPlan = process.env.NUETHUB_VISUAL_MATCH_PLAN === "1";
const populated = process.env.NUETHUB_VISUAL_POPULATED === "1";
const fullPages = process.env.NUETHUB_VISUAL_FULL_PAGE === "1";
const requestedWidths = process.env.NUETHUB_VISUAL_WIDTHS?.split(",").map(Number);
const sizes = [[320, 740], [390, 844], [768, 1024], [1440, 900], [1920, 1080]];
const viewports = sizes.filter(([width]) => requestedWidths ? requestedWidths.includes(width) : width === 1440 || width === 390);
assert(!(matchStudentPlan && populated), "The expanded visual fixture uses the Premium plan");
if (populated) assert.equal(process.env.NUETHUB_QA_ISOLATE, "final");
const screens = requested ? allScreens.filter(([, slug]) => requested.includes(slug)) : allScreens;
const reviewRef = resolve(handoff, "NUEThub_Admin_Complete_Review.html");
const landmarks = {
  dashboard: [".desk-lead", ".desk-tray", ".desk-bottom"],
  "practice-path": [[".route-map", ".route-map-sheet"], ".stage-inspector"],
  "question-bank": [".bank-filters", ".bank-overview", ".number-grid"],
  "mock-tests": [".mock-feature", ".mock-outline"],
  vocabulary: [".vocab-feature", ".vocab-figures"],
  analytics: [".analytics-hero", ".analytics-trend", ".analytics-focus"],
  profile: [".profile-hero", ".profile-plan", ".profile-main-grid"],
  "admin/overview": [".admin-feature", ".admin-queue-aside", ".admin-figures", ".admin-content-grid"],
  "admin/question-bank": [[".ad-head", ".ad-head"], [".ad-list-row", ".ad-list tbody tr"]],
  "admin/practice-path": [[".ad-head", ".ad-head"], [".ad-list-row", ".ad-list tbody tr"]],
  "admin/mock-tests": [[".ad-head", ".ad-head"], [".ad-list-row", ".ad-list tbody tr"]],
  "admin/vocabulary": [[".ad-head", ".ad-head"], [".ad-list-row", ".ad-list tbody tr"]],
  "admin/students": [[".ad-head", ".ad-head"], [".ad-list-row", ".ad-student-row"]],
  "admin/archive": [[".ad-head", ".admin-catalogue"], [".ad-list-row", ".ad-list tbody tr"]],
  "admin/settings": [[".ad-head", ".admin-settings"], [".ad-tabs", ".admin-settings nav"]],
};

async function positions(page, selectors) {
  return page.evaluate((choices) => Object.fromEntries(choices.map((selector) => {
    const node = [...document.querySelectorAll(selector)].find((item) => item.getClientRects().length > 0);
    if (!node) return [selector, null];
    const { x, y, width, height } = node.getBoundingClientRect();
    return [selector, [x, y, width, height].map(Math.round)];
  })), selectors);
}

await mkdir(output, { recursive: true });
const { makeAccount, sql } = await localQa();
const [learner, staff] = await Promise.all([makeAccount(), makeAccount("owner")]);
const call = async (actor, name, args = {}) => rpcData(await actor.client.rpc(name, args));
const request = () => ({ request_id: crypto.randomUUID() });
const profile = await call(learner, "get_me");
await call(learner, "update_profile", {
  patch: { display_name: "Review learner", exam_date: new Date(Date.now() + 30 * 86400000).toISOString().slice(0,10),
    raw_goal_correct: 45, raw_goal_total: 60 },
  expected_revision: profile.profile.revision, ...request(),
});
const { data: enrollment, error: mfaError } = await staff.client.auth.mfa.enroll({ factorType: "totp" });
assert.equal(mfaError, null);
assert.equal((await staff.client.auth.mfa.challengeAndVerify({
  factorId: enrollment.id, code: otp(enrollment.totp.secret),
})).error, null);
const term = "Review draft " + crypto.randomUUID().slice(0, 8);
const textBlock = (data) => [{ type: "text", data }];
const correct = crypto.randomUUID();
const word = {
  term, definition: "Synthetic definition", translation: "Synthetic translation", examples: textBlock("A synthetic example."),
  topic_id: null, level: "easy", access_tier: "free", source: "Local browser review", license: "Synthetic",
  rights_confirmed: true, contexts: [{
    prompt_blocks: textBlock("Select the matching term."), key: correct, explanation: textBlock("Synthetic explanation"),
    options: [{ id: correct, blocks: textBlock(term) }, { id: crypto.randomUUID(), blocks: textBlock("Another term") }],
  }],
};
const draft = await call(staff, "admin_save_word", { expected_revision: 0, ...request(), draft: word });
if (populated) {
  const fixture = await call(staff, "admin_save_word", { expected_revision: 0, ...request(),
    draft: { ...word, term: "Assumption", definition: "Something accepted as true without proof." } });
  await call(staff, "publish_content", { kind: "word", entity_id: fixture.id, expected_revision: fixture.revision, ...request() });
}
let archiveTerm;
if (screens.some(([, slug]) => slug === "admin/archive")) {
  archiveTerm = "Archived review word " + crypto.randomUUID().slice(0, 8);
  let entry = await call(staff, "admin_save_word", { expected_revision: 0, ...request(), draft: { ...word, term: archiveTerm } });
  for (const operation of ["publish", "archive"]) {
    const review = await call(staff, "admin_review_word", { word_id: entry.id, expected_revision: entry.revision,
      operation, reason: "Synthetic editorial visual review" });
    entry = await call(staff, "admin_apply_word_review", { review_id: review.review_id, manifest_hash: review.manifest_hash, ...request() });
  }
}
const populatedState = populated ? await populateRecovery({ staff, learner, sql }) : null;
const prototype = populatedState ? await readFile(reviewRef, "utf8") : "";
const sampleMock = populatedState ? JSON.parse(prototype.match(/const mockPapers\s*=\s*(\[.*?\]);\s*const mockStorage/s)[1])[0] : null;
const bankKeys = populatedState ? Object.fromEntries(JSON.parse(prototype
  .match(/const bankQuestions\s*=\s*(\[.*?\]);\s*const bankById/s)[1]).map((item) => [item.n, item.key])) : {};
const questionIds = populated ? [] : (await sql("select id from nuet_private.questions where owner_kind='bank' and status='published' and " +
  "live_revision_id in (select id from nuet_private.question_versions where access_tier='free') order by id limit 4"))
  .split(/\r?\n/).filter(Boolean);
if (questionIds.length) {
  const { session } = await call(learner, "start_practice", { mode: "bank", ordered_question_ids: questionIds, ...request() });
  const [item] = session.items;
  await call(learner, "check_practice_answer", { session_id: session.sessionId, item_id: item.itemId,
    question_revision_id: item.question.revisionId, selected_option_id: item.question.options[0].id,
    expected_item_revision: item.itemRevision, ...request() });
  await call(learner, "set_bookmark", { question_id: item.question.id, desired: true, ...request() });
  await call(learner, "report_question", { item_id: item.itemId, revision_id: item.question.revisionId, reason_code: "unclear",
    detail: "Synthetic visual-review report", ...request() });
}
const browser = await browserQa();
const records = [];
const setVisualReview = (status, note) => { records.at(-1).review = { status, note }; };
async function captureFullPage(reference, appPage, key, record) {
  if (!fullPages) return;
  record.fullRef = key + "-full-ref.png";
  record.fullApp = key + "-full-app.png";
  await reference.screenshot({ path: resolve(output, record.fullRef), fullPage: true });
  await appPage.screenshot({ path: resolve(output, record.fullApp), fullPage: true });
}
async function capturePair(route, width, height, theme, reference, view, selectors) {
  const key = [route.replaceAll("/", "-"), width, theme].join("-");
  await reference.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await view.page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await reference.evaluate(() => document.fonts.ready);
  await view.page.evaluate(() => document.fonts.ready);
  await reference.screenshot({ path: resolve(output, key + "-ref.png") });
  await view.snapshot(resolve(output, key + "-app.png"));
  records.push({ route, width, height, theme, ref: key + "-ref.png", app: key + "-app.png",
    referenceBoxes: await positions(reference, selectors), appBoxes: await positions(view.page, selectors) });
  await captureFullPage(reference, view.page, key, records.at(-1));
}

try {
  for (const [width, height] of viewports.toSorted(([first], [second]) => second - first)) {
    const student = await workspacePage(browser, app, learner, width, height);
    const admin = await workspacePage(browser, app, staff, width, height, "/workspace/admin/overview");
    await admin.button("Verify with authenticator").click();
    await admin.page.getByLabel("Authenticator code").fill(otp(enrollment.totp.secret));
    await admin.button("Verify").click();
    await admin.page.getByRole("alert").first().waitFor({ state: "hidden" });
    await admin.page.locator(".admin-queue-list").getByText(term, { exact: true }).click();
    await admin.page.waitForURL("**/workspace/admin/vocabulary?draft=" + draft.id);
    await admin.page.getByRole("dialog", { name: "Edit vocabulary word" }).waitFor();
    await admin.page.keyboard.press("Escape");
    await admin.go("Settings");
    await admin.button("Load policy").click();
    await admin.page.getByRole("heading", { name: /free · version/i }).waitFor();
    await admin.snapshot(resolve(output, "settings-policy-" + width + ".png"));
    for (const theme of ["light", "dark"]) {
      const ref = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce" });
      const reference = await ref.newPage();
      reference.setDefaultTimeout(9000);
      for (const view of [student, admin]) {
        const themeToggle = view.button("Dark mode");
        if (await themeToggle.getAttribute("aria-pressed") !== String(theme === "dark")) await themeToggle.click();
        await view.page.waitForFunction((dark) => document.documentElement.classList.contains("dark") === dark, theme === "dark");
      }
      if (requested?.includes("landing") || !requested) {
        await reference.goto(pathToFileURL(resolve(handoff, "NUEThub_Diamonds_V2.html")).href);
        const themeButton = reference.locator(".masthead .theme-toggle");
        if (await reference.locator("html").getAttribute("data-theme") !== theme) await themeButton.click();
        assert.equal(await reference.locator("html").getAttribute("data-theme"), theme);
        const key = "landing-" + width + "-" + theme;
        await reference.evaluate(() => document.fonts.ready);
        await reference.screenshot({ path: resolve(output, key + "-ref.png") });
        const review = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce" });
        const landing = await review.newPage();
        await landing.goto(app);
        if (theme === "dark") await landing.getByRole("button", { name: "Dark mode" }).click();
        await landing.locator(".masthead .brand-image img").evaluate((element) => element.decode());
        await landing.evaluate(() => document.fonts.ready);
        await landing.screenshot({ path: resolve(output, key + "-app.png") });
        const heroSelectors = [".hero-stage", ".masthead", ".hero-copy h1", ".hero-copy p", ".hero-footer"];
        records.push({ route: "landing", width, height, theme, ref: key + "-ref.png", app: key + "-app.png",
          referenceBoxes: await positions(reference, heroSelectors), appBoxes: await positions(landing, heroSelectors) });
        await captureFullPage(reference, landing, key, records.at(-1));
        await review.close();
      }
      if (requested?.includes("auth") || !requested) {
        await reference.goto(pathToFileURL(resolve(handoff, "NUEThub_Auth_Design_Comparison.html")).href);
        await reference.locator('.variant[data-layout="quiet"]').click();
        if (theme === "dark") await reference.locator("#theme").click();
        const key = "auth-" + width + "-" + theme;
        await reference.evaluate(() => document.fonts.ready);
        await reference.screenshot({ path: resolve(output, key + "-ref.png") });
        const review = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce" });
        const auth = await review.newPage();
        await auth.goto(app + "/workspace/question-bank");
        if (theme === "dark") await auth.getByRole("button", { name: "Dark mode" }).click();
        await auth.locator(".quiet-auth-header .brand-image img").evaluate((element) => element.decode());
        await auth.getByRole("heading", { name: "Sign in" }).waitFor();
        await auth.evaluate(() => document.fonts.ready);
        await auth.screenshot({ path: resolve(output, key + "-app.png") });
        records.push({ route: "auth", width, height, theme, ref: key + "-ref.png", app: key + "-app.png",
          referenceBoxes: await positions(reference, ["h1", "#form-region"]),
          appBoxes: await positions(auth, ["h1", ".auth-panel"]) });
        await captureFullPage(reference, auth, key, records.at(-1));
        const authView = { page: auth, snapshot: (path) => auth.screenshot({ path }) };
        for (const [state, button, heading] of [
          ["signup", "Create an account", "Create your account"],
          ["recovery", "Forgot password?", "Reset your password"],
        ]) {
          await auth.goto(app + "/workspace/question-bank");
          if (theme === "dark" && await auth.getByRole("button", { name: "Dark mode" }).getAttribute("aria-pressed") !== "true") {
            await auth.getByRole("button", { name: "Dark mode" }).click();
          }
          await auth.getByText(button, { exact: true }).click();
          await auth.getByRole("heading", { name: heading, exact: true }).waitFor();
          await reference.locator("#state").selectOption(state);
          await capturePair("auth/" + state, width, height, theme, reference, authView, ["h1"]);
        }
        await review.close();
      }
      for (const [source, slug] of screens) {
        const key = slug.replaceAll("/", "-") + "-" + width + "-" + theme;
        const url = pathToFileURL(reviewRef);
        url.hash = source;
        await reference.goto(url.href);
        if (matchStudentPlan && !slug.startsWith("admin/")) {
          await reference.locator('[data-preview-plan="Free"]').evaluate((button) => button.click());
          assert.equal(await reference.locator('[data-preview-plan="Free"]').getAttribute("aria-pressed"), "true");
        }
        if (theme === "dark") {
          await reference.locator("#theme").evaluate((button) => button.click());
          // The Admin preview intercepts navigation controls and does not expose its own theme button.
          await reference.locator("html").evaluate((root) => { root.dataset.theme = "dark"; });
        }
        assert.equal(await reference.locator("html").getAttribute("data-theme"), theme);
        await reference.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
        await reference.evaluate(() => document.fonts.ready);
        await reference.screenshot({ path: resolve(output, key + "-ref.png") });

        const view = slug.startsWith("admin/") ? admin : student;
        await view.page.goto(app + "/workspace/" + slug);
        try { await view.page.locator("main h1").waitFor({ timeout: 10000 }); }
        catch {
          await view.page.reload();
          try { await view.page.locator("main h1").waitFor({ timeout: 10000 }); }
          catch {
            const status = await view.page.getByRole("alert").allTextContents();
            await view.page.screenshot({ path: resolve(output, key + "-app.png") });
            records.push({ route: slug, width, height, theme, ref: key + "-ref.png", app: key + "-app.png",
              appIssue: "The workspace heading did not render after one retry.", alerts: status });
            continue;
          }
        }
        await view.page.locator(".rail-brand .brand-image img").evaluate((element) => element.decode());
        if (slug === "admin/students") {
          await view.page.getByLabel("Support reason").fill("Synthetic local visual review");
          await view.page.getByLabel("Search by name or email").fill("Review learner");
          await view.button("Find students").click();
          await view.page.locator(".ad-student-row").first().waitFor();
        }
        if (slug === "admin/settings") {
          await view.button("Load policy").click();
          await view.page.getByRole("heading", { name: /free · version/i }).waitFor();
        }
        try {
        if (populatedState && slug === "analytics") {
          await view.button("30 days").click();
          await view.page.locator(".accuracy-trend svg circle").nth(5).waitFor();
        }
        if (slug === "admin/archive" && archiveTerm) {
          await view.page.getByRole("navigation", { name: "Archived collections" }).getByRole("button", { name: "Vocabulary" }).click();
          await view.page.getByLabel("Search archived titles").fill(archiveTerm);
          await view.button("Search").click();
          await view.page.getByText(archiveTerm, { exact: true }).waitFor();
        }
        await view.page.waitForLoadState("networkidle");
        assert.equal(await view.page.locator("html").evaluate((root) => root.classList.contains("dark")), theme === "dark");
        await view.page.evaluate(() => document.fonts.ready);
        let appIssue = null;
        try {
          await view.snapshot(resolve(output, key + "-app.png"));
        } catch (cause) {
          appIssue = cause.message;
          await view.page.screenshot({ path: resolve(output, key + "-app.png") });
        }
        records.push({
          route: slug, width, height, theme, ref: key + "-ref.png", app: key + "-app.png", appIssue,
          referencePlan: matchStudentPlan && !slug.startsWith("admin/") ? "Free" : undefined,
          heading: await view.page.locator("main h1").first().innerText(),
          alerts: await view.page.locator("main [role=alert]").allTextContents(),
          referenceBoxes: await positions(reference, landmarks[slug].map((mark) => Array.isArray(mark) ? mark[0] : mark)),
          appBoxes: await positions(view.page, landmarks[slug].map((mark) => Array.isArray(mark) ? mark[1] : mark)),
        });
        await captureFullPage(reference, view.page, key, records.at(-1));
        if (populatedState && slug === "analytics") {
          await reference.locator('[data-analytics-metric="activity"]').evaluate((button) => button.click());
          await view.button("Activity").click();
          await capturePair("analytics/activity", width, height, theme, reference, view, [".analytics-trend", ".analytics-focus"]);
        }
        if (populatedState && slug === "question-bank") {
          await reference.evaluate((keys) => {
            document.querySelector('[data-bank-action="selection"]').click();
            const ids = [...document.querySelectorAll('[data-bank-number][data-locked="false"]')]
              .slice(0, 30).map((button) => button.dataset.bankNumber);
            if (ids.length !== 30) throw Error("The reference must allow selection of 30 questions.");
            ids.forEach((number) => document.querySelector('[data-bank-number="' + number + '"]').click());
            document.querySelector('[data-bank-action="selected-start"]').click();
            ids.forEach((number, index) => {
              const correct = index % 5 < [3, 4, 3, 4, 4, 5][Math.floor(index / 5)];
              document.querySelector('[data-bank-question="' + index + '"]').click();
              const key = keys[number];
              const chosen = correct ? key : (key + 1) % document.querySelectorAll("[data-bank-choice]").length;
              document.querySelector('[data-bank-choice="' + chosen + '"]').click();
              document.querySelector('[data-bank-action="check"]').click();
            });
            document.querySelector('[data-bank-question="0"]').click();
          }, bankKeys);
          await view.page.goto(app + "/workspace/question-bank?session=" + populatedState.practice);
          await view.page.locator(".practice-interior .quiz-sheet").waitFor();
          await capturePair("question-bank/checked", width, height, theme, reference, view, [".quiz-sheet", ".quiz-aside"]);
          setVisualReview("legitimate server difference", "30 checked questions and five options. APP uses synthetic locally graded content and its assigned IDs.");
          await reference.locator('[data-bank-question="3"]').evaluate((button) => button.click());
          if (width <= 720) await view.page.locator(".quiz-progress-toggle").click();
          await view.page.locator(".q-numbers button").nth(3).click();
          await view.page.locator(".answer.wrong").waitFor();
          await capturePair("question-bank/incorrect", width, height, theme, reference, view, [".quiz-sheet", ".quiz-aside"]);
          setVisualReview("legitimate server difference", "An incorrect answer within a 30-question session. APP uses server-assigned option order.");
        }
        if (populatedState && slug === "mock-tests") {
          await reference.locator(".mock-feature [data-mock-start]").evaluate((button) => button.click());
          await reference.locator("[data-mock-confirm]").evaluate((button) => button.click());
          for (const [sectionIndex, section] of sampleMock.sections.entries()) {
            await reference.evaluate((answers) => {
              for (const [index, key] of answers.entries()) {
                document.querySelector('[data-mock-choice="' + key + '"]').click();
                if (index < answers.length - 1) document.querySelector('[data-mock-action="next"]').click();
              }
              document.querySelector('.exam-progress [data-mock-action="submit"]').click();
              document.querySelector('[data-mock-action="confirm-submit"]').click();
            }, section.questions.slice(0, sectionIndex ? 24 : 17).map((question) => question.key));
            if (sectionIndex === 0) await reference.locator('[data-mock-action="next-section"]').evaluate((button) => button.click());
          }
          await view.page.goto(app + "/workspace/mock-tests?session=" + populatedState.result);
          await view.page.locator(".mock-result-lead").waitFor();
          await capturePair("mock-tests/result", width, height, theme, reference, view, [".mock-result-lead", ".mock-review-grid"]);
        }
        if (populatedState && slug === "vocabulary") {
          await reference.locator('[data-vocab-mode="cards"]').evaluate((button) => button.click());
          await reference.locator('[data-vocab-action="start"]').evaluate((button) => button.click());
          const deckLearner = await makeAccount();
          await call(deckLearner, "start_vocab", { minutes: 5, mode: "cards", ...request() });
          const deck = await call(deckLearner, "resume_vocab");
          const deckView = await workspacePage(browser, app, deckLearner, width, height, "/workspace/vocabulary?session=" + deck.id);
          try {
            if (theme === "dark") await deckView.button("Dark mode").click();
            await deckView.page.locator('.vocab-card[data-revealed="false"]').waitFor();
            await capturePair("vocabulary/flashcard", width, height, theme, reference, deckView, [".vocab-card"]);
            await reference.locator('[data-vocab-action="reveal"]').evaluate((button) => button.click());
            await deckView.button("Show meaning").click();
            await deckView.page.locator('.vocab-card[data-revealed="true"]').waitFor();
            await capturePair("vocabulary/revealed", width, height, theme, reference, deckView, [".vocab-card", ".vocab-recall-actions"]);
          } finally { await deckView.context.close(); }
        }
        } catch (cause) {
          console.error("Supplementary REF/APP state unavailable", slug, width, theme, cause.message.split("\n")[0]);
        }
      }
      await ref.close();
    }
    await student.context.close();
    await admin.context.close();
  }
} finally {
  await writeFile(resolve(output, "index.json"), JSON.stringify(records, null, 2));
  await browser.close();
}
console.log("Captured reference and application screenshots for", records.length, "review cases.");
