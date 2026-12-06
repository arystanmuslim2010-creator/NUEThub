import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { extname, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

const [buildDirectory, phase, captureDirectory = "docs/redesign/evidence", devOrigin, handoffDirectory] = process.argv.slice(2);
assert(buildDirectory && ["before", "after"].includes(phase), "Pass a build directory and before|after.");
const require = createRequire(import.meta.url);
const playwright = require(process.env.NUETHUB_PLAYWRIGHT_MODULE ?? process.env.USERPROFILE + "/node_modules/playwright-core");
const root = resolve(buildDirectory);
await mkdir(captureDirectory, { recursive: true });
const headers = Object.fromEntries((await readFile(resolve(root, "_headers"), "utf8")).trim().split(/\r?\n/).slice(1)
  .map((line) => line.trim().split(/: (.*)/).slice(0, 2)));
const contentTypes = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html",
  ".webp": "image/webp", ".woff2": "font/woff2", ".woff": "font/woff" };
const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const file = resolve(root, "." + (extname(url.pathname) ? url.pathname : "/index.html"));
  if (!file.startsWith(root + sep)) { res.writeHead(404).end(); return; }
  try {
    const body = await readFile(file);
    res.writeHead(200, { ...headers, "Content-Type": contentTypes[extname(file)] ?? "application/octet-stream" }).end(body);
  } catch { res.writeHead(404).end(); }
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const origin = "http://127.0.0.1:" + server.address().port;
const widths = [320, 390, 768, 1440, 1920];
const captureWidths = [390, 1440];
const browsers = (process.env.NUETHUB_BROWSERS ?? "chromium,firefox,webkit").split(",");
const brand = ".brand-wordmark, .brand-image img";
const axe = process.env.NUETHUB_AXE_PATH ? await readFile(process.env.NUETHUB_AXE_PATH, "utf8") : null;

async function checkWidth(page, label) {
  const [scroll, client] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  assert(scroll <= client, label + " exceeds viewport: " + scroll + " > " + client);
}

async function capture(page, name) {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: resolve(captureDirectory, name + ".jpg"), type: "jpeg", quality: 86 });
}

async function accessibility(page, label) {
  if (!axe) return;
  await page.evaluate(axe);
  const issues = await page.evaluate(async () => {
    const result = await window.axe.run({ runOnly: ["wcag2a", "wcag2aa", "wcag21aa"] });
    return result.violations.map((item) => [item.id, item.nodes.map((node) => node.target.join(" "))]);
  });
  console.log("axe", label, JSON.stringify(issues));
}

async function publicSurface(page, engine) {
  for (const width of widths) {
    await page.setViewportSize({ width, height: width <= 390 ? 844 : 900 });
    for (const [name, path] of [["landing", "/"], ["auth", "/workspace/question-bank"]]) {
      const response = await page.goto(origin + path);
      assert.equal(response.status(), 200);
      await page.locator("h1").first().waitFor();
      await checkWidth(page, engine + " " + name + " " + width);
      if (engine === "chromium" && width === 390 && phase === "after") await accessibility(page, name + " light 390");
      if (engine === "chromium" && captureWidths.includes(width)) await capture(page, phase + "-" + name + "-" + width);
      if (phase === "before") continue;
      const logo = page.locator(brand).first();
      await logo.waitFor();
      if (await logo.evaluate((element) => element.tagName === "IMG")) {
        await logo.evaluate((element) => element.decode());
      }
      await page.evaluate(() => {
        const probe = document.createElement("script");
        probe.textContent = "window.__redesignProbe = true";
        document.head.append(probe);
      });
      assert.equal(await page.evaluate(() => window.__redesignProbe), undefined, "CSP must block inline script");
      await page.getByRole("button", { name: "Dark mode" }).click();
      await page.locator("html.redesign-public-dark").waitFor({ state: "attached" });
      await checkWidth(page, engine + " dark " + name + " " + width);
      if (engine === "chromium" && width === 390) await accessibility(page, name + " dark 390");
      if (engine === "chromium" && captureWidths.includes(width)) await capture(page, phase + "-" + name + "-dark-" + width);
      await page.reload();
      await page.locator("h1").first().waitFor();
      assert.equal(await page.getByRole("button", { name: "Dark mode" }).getAttribute("aria-pressed"), "true",
        engine + " persisted appearance on " + path + " at " + width);
      await page.getByRole("button", { name: "Dark mode" }).click();
      await page.locator("html.redesign-public-dark").waitFor({ state: "detached" });
      if (name === "auth" && width === 390 && await page.getByLabel("Email", { exact: true }).count()) {
        await page.getByRole("button", { name: "Show password" }).click();
        assert.equal(await page.getByLabel("Password", { exact: true }).getAttribute("type"), "text");
        await page.getByRole("button", { name: "Hide password" }).click();
        assert.equal(await page.getByLabel("Password", { exact: true }).getAttribute("type"), "password");
        await page.getByRole("button", { name: "Create an account" }).click();
        await page.getByRole("heading", { name: "Create your account" }).waitFor();
        if (engine === "chromium") await capture(page, "after-auth-signup-390");
        await page.getByRole("button", { name: "Sign in", exact: true }).click();
        await page.getByRole("button", { name: "Forgot password?" }).click();
        await page.getByRole("heading", { name: "Reset your password" }).waitFor();
        assert.equal(await page.getByLabel("Password", { exact: true }).count(), 0);
        if (engine === "chromium") await capture(page, "after-auth-recovery-390");
      }
    }
  }
  if (phase === "before") return;
  if (engine === "chromium") await page.addInitScript(() => {
    const draw = WebGL2RenderingContext.prototype.drawArrays;
    const clear = WebGL2RenderingContext.prototype.clear;
    let cleared = false;
    window.diamondDraws = 0;
    WebGL2RenderingContext.prototype.clear = function (mask) {
      if (this.canvas.closest(".hero-stage")) cleared = mask === this.COLOR_BUFFER_BIT;
      return clear.call(this, mask);
    };
    WebGL2RenderingContext.prototype.drawArrays = function (...argumentsList) {
      if (this.canvas.closest(".hero-stage")) {
        window.diamondDraws++;
        window.diamondAlpha = cleared && this.isEnabled(this.BLEND) &&
          this.getParameter(this.BLEND_SRC_RGB) === this.SRC_ALPHA &&
          this.getParameter(this.BLEND_DST_RGB) === this.ONE_MINUS_SRC_ALPHA &&
          this.getParameter(this.BLEND_SRC_ALPHA) === this.ONE &&
          this.getParameter(this.BLEND_DST_ALPHA) === this.ONE_MINUS_SRC_ALPHA &&
          [...this.getParameter(this.COLOR_CLEAR_VALUE)].every((value) => value === 0) &&
          this.getContextAttributes().premultipliedAlpha;
        cleared = false;
      }
      return draw.apply(this, argumentsList);
    };
  });
  await page.goto(origin);
  await page.locator(".hero-copy").getByRole("button", { name: "Start preparing" }).click();
  await page.waitForURL("**/#workspace");
  await page.getByRole("heading", { name: "Sign in", exact: true }).waitFor();
  await page.goBack();
  await page.locator("#landing-title").waitFor();
  if (engine === "chromium") {
    await page.locator('.hero-stage canvas[data-renderer="webgl2"]').waitFor();
    const frame = () => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() =>
      requestAnimationFrame(() => resolve(window.diamondDraws)))));
    await page.waitForFunction(() => window.diamondDraws > 2);
    assert.equal(await page.evaluate(() => window.diamondAlpha), true, "WebGL composites as the source landing shader");
    await page.getByRole("button", { name: "Pause motion" }).click();
    const paused = await frame();
    assert.equal(await frame(), paused, "Paused Bayer field must stop drawing");
    await page.getByRole("button", { name: "Resume motion" }).click();
    await page.mouse.click(1250, 190);
    await page.waitForFunction((first) => window.diamondDraws > first + 1, paused);
  }
  await page.getByRole("link", { name: "Explore the approach" }).click();
  await page.waitForURL("**/#approach");
  await page.locator("#approach-title").waitFor();
  if (engine === "chromium") await capture(page, "after-landing-approach");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(origin);
  await page.locator("#landing-title").waitFor();
  assert.equal(await page.locator(".hero-stage").evaluate((node) => getComputedStyle(node).position), "relative");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  if (engine === "chromium") await capture(page, "after-landing-reduced");
}

async function signedInShell(page, engine) {
  for (const width of widths) {
    await page.setViewportSize({ width, height: width <= 390 ? 844 : 900 });
    for (const dark of [false, true]) {
      for (const role of ["student", "admin"]) {
        await page.goto(devOrigin + "/scripts/redesign-shell-fixture.html?role=" + role + (dark ? "&dark" : ""));
        await page.locator(".workspace-shell").waitFor();
        if (dark) await page.locator("html.dark").waitFor({ state: "attached" });
        const desktop = width > 720;
        const nav = page.locator(desktop ? "#desktop-navigation" : "#drawer-navigation");
        const menu = page.getByRole("button", { name: "Menu", exact: true });
        const paths = await nav.locator("a").evaluateAll((links) => links.map((link) => link.pathname));
        assert.equal(paths.length, role === "admin" ? 8 : 7);
        if (engine === "chromium" && width === 390) await accessibility(page, role + (dark ? " dark 390" : " light 390"));
        if (role === "student") {
          assert.equal(await page.locator("#workspace").count(), 0);
          await page.locator(".skip-link").focus();
          await page.keyboard.press("Enter");
          assert(new URL(page.url()).hash === "#workspace");
          assert(await page.locator("#app").evaluate((node) => node === document.activeElement));
        }
        if (desktop) {
          await page.getByRole("button", { name: "Expand navigation" }).click();
          await page.getByRole("button", { name: "Collapse navigation" }).click();
        } else {
          await menu.focus();
          await page.keyboard.press("Enter");
          if (engine === "chromium" && dark && width === 390 && role === "admin") await capture(page, "after-admin-drawer-390");
          await page.keyboard.press("Escape");
          await page.locator(".workspace-drawer").waitFor({ state: "hidden" });
          assert(await menu.evaluate((node) => node === document.activeElement));
        }
        for (const path of paths) {
          if (!desktop) await menu.click();
          await nav.locator('a[href="' + path + '"]').click();
          await page.waitForURL("**" + path);
          await page.locator("main h1").waitFor();
          await checkWidth(page, engine + " " + path + " " + width);
          if (engine === "chromium" && captureWidths.includes(width)) {
            await capture(page, ["after-fixture", role, path.split("/").at(-1), dark ? "dark" : "light", width].join("-"));
          }
        }
      }
    }
  }
}

try {
  for (const engine of browsers) {
    const browser = await playwright[engine].launch({ headless: true,
      ...(engine === "chromium" && { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] }) });
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(8000);
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      if (handoffDirectory && engine === "chromium") {
        for (const reference of ["NUEThub_Admin_Complete_Review", "NUEThub_Auth_Design_Comparison",
          "NUEThub_Diamonds_Live_Preview", "NUEThub_Diamonds_V2"]) {
          const url = pathToFileURL(resolve(handoffDirectory, "references/primary", reference + ".html")).href;
          await page.goto(url + (reference.includes("Admin") ? "#admin/overview" : ""));
          console.log("Reference", await page.title());
        }
        errors.length = 0;
      }
      await publicSurface(page, engine);
      if (phase === "after" && devOrigin) await signedInShell(page, engine);
      assert.deepEqual(errors, []);
      console.log(engine, browser.version(), phase, "PASS");
    } finally { await browser.close(); }
  }
} finally { server.close(); }
