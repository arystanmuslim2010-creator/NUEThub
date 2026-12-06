import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir, unlink } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const app = process.env.NUETHUB_TEST_APP ?? "http://127.0.0.1:55184";
assert.equal(new URL(app).hostname, "127.0.0.1");
const output = resolve(process.env.NUETHUB_VISUAL_OUTPUT ?? "docs/redesign/evidence/owner/recovery-motion-current");
const reference = pathToFileURL(resolve("NUEThub_Redesign_Handoff/references/primary/NUEThub_Diamonds_V2.html")).href;
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.NUETHUB_PLAYWRIGHT_MODULE ?? process.env.USERPROFILE + "/node_modules/playwright-core");
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
try {
  for (const [name, url] of [["app", app], ["ref", reference]]) {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      recordVideo: { dir: output, size: { width: 1280, height: 800 } },
    });
    const page = await context.newPage();
    await page.goto(url);
    const motion = page.locator(".hero-footer .motion-button");
    await motion.waitFor();
    await page.locator("canvas").first().waitFor();
    if (name === "app" || await page.locator("html").getAttribute("data-theme") !== "dark") {
      await page.locator(name === "app" ? ".masthead .appearance-button" : ".masthead .theme-toggle").click();
    }
    await page.waitForTimeout(800);
    await page.mouse.click(1000, 350);
    await page.waitForTimeout(750);
    await motion.click();
    assert.equal(await motion.getAttribute("aria-pressed"), "true");
    await page.waitForTimeout(850);
    await motion.click();
    assert.equal(await motion.getAttribute("aria-pressed"), "false");
    await page.mouse.click(1150, 550);
    await page.waitForTimeout(850);
    if (name === "app") await page.getByRole("link", { name: "Explore the approach" }).click();
    else await page.mouse.wheel(0, 690);
    await page.waitForTimeout(1100);
    const video = page.video();
    await context.close();
    await video.saveAs(resolve(output, "diamonds-" + name + ".webm"));
    await unlink(await video.path());
  }
} finally { await browser.close(); }
