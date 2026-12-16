import { chromium, webkit } from "playwright";
import fs from "node:fs";
import path from "node:path";

const URL = process.env.SHIPSITE_URL;
const BROWSER = process.env.SHIPSITE_BROWSER || "chromium";
if (!URL) { console.error("SHIPSITE_URL missing"); process.exit(1); }

const fixtures = process.env.SHIPSITE_FIXTURES ? JSON.parse(fs.readFileSync(process.env.SHIPSITE_FIXTURES, "utf8")) : null;
const fixtureAssignment = fixtures?.assignments?.find((a) => a.tool === "local-upscaler");
const fixtureFile = fixtureAssignment ? path.join(process.cwd(), fixtures.dir, fixtures.fixtures[fixtureAssignment.fixture].file) : null;

const controls = [];
const downloads = [];
const overflow = [];
const consoleErrors = [];
const failedRequests = [];
const realInput = [];
let share = null;
let ok = true;
const fail = (name, detail) => { ok = false; controls.push({ name, ok: false, detail }); };

function watch(page) {
  page.on("console", (m) => {
    const t = m.text();
    if (m.type() === "error" && !/Report Only|report-only/.test(t)) consoleErrors.push(t.slice(0, 200));
  });
  page.on("requestfailed", (r) => {
    if (r.url().includes(new URL(URL).host)) failedRequests.push(r.url().slice(0, 160));
  });
  page.on("response", (r) => {
    if (r.url().includes(new URL(URL).host) && r.status() >= 400) failedRequests.push(`${r.status()} ${r.url().slice(0, 140)}`);
  });
}

async function checkOverflow(page, route) {
  const w = await page.evaluate(() => document.documentElement.scrollWidth);
  if (w > 392) { overflow.push(`${route}: ${w}px`); ok = false; }
}

async function runTool(page, { src, label, size = "720p", timeoutMs = 480000, expectAudio = null }) {
  const t0 = Date.now();
  await page.setInputFiles("#uv-video-input", src);
  await page.waitForSelector('[data-capability="local-upscaler"][data-state="idle"]', { timeout: 20000 });
  await page.waitForFunction(() => {
    const el = document.querySelector('[data-capability="local-upscaler"]');
    return !!el && el.getAttribute("data-state") !== "loading";
  }, { timeout: 20000 }).catch(() => {});
  // real metadata wait: status text should mention the file
  await page.waitForFunction((n) => document.body.textContent.includes(n), src.split("/").pop(), { timeout: 20000 }).catch(() => {});
  // play/pause preview
  const toggle = page.locator("[data-preview-toggle]");
  if (await toggle.count()) {
    const before = (await toggle.textContent()) || "";
    await toggle.click();
    await page.waitForTimeout(600);
    const playing = (await toggle.textContent()) || "";
    const statePlay = await page.evaluate(() => {
      const v = document.querySelector("video");
      return v ? { paused: v.paused, t: v.currentTime } : null;
    });
    if (!(playing.toLowerCase().includes("pause")) || !(statePlay && !statePlay.paused)) fail("preview-play", `label "${playing.slice(0, 30)}" state ${JSON.stringify(statePlay)}`);
    else controls.push({ name: "preview-play", ok: true, detail: `label "${before.trim().slice(0, 20)}" -> "${playing.trim().slice(0, 20)}", video playing` });
    await page.waitForTimeout(800);
    await toggle.click();
    const paused = await page.evaluate(() => { const v = document.querySelector("video"); return v ? v.paused : null; });
    if (paused !== true) fail("preview-pause", `paused=${paused}`);
    else controls.push({ name: "preview-pause", ok: true, detail: "paused after second click" });
  } else {
    fail("preview-toggle", "no preview toggle after file load");
  }
  // split handle keyboard
  const split = page.locator("[data-split-handle]");
  if (await split.count()) {
    await split.focus();
    const v0 = await split.getAttribute("aria-valuenow");
    await page.keyboard.press("ArrowRight");
    await page.waitForTimeout(150);
    const v1 = await split.getAttribute("aria-valuenow");
    if (v0 === v1) fail("split-slider", `value stuck at ${v0}`);
    else controls.push({ name: "split-slider", ok: true, detail: `${v0} -> ${v1}` });
    // pointer drag
    const box = await split.boundingBox();
    if (box) {
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2, { steps: 5 });
      await page.mouse.up();
      const v2 = await split.getAttribute("aria-valuenow");
      controls.push({ name: "split-drag", ok: v2 !== v1, detail: `${v1} -> ${v2}` });
      if (v2 === v1) fail("split-drag", "pointer drag did not move handle");
    }
  } else if (label === "real") {
    fail("split-handle", "no split handle on real input");
  }
  // output size select
  await page.selectOption("[data-output-size]", size);
  const sel = await page.inputValue("[data-output-size]");
  if (sel !== size) fail("output-size-select", `value ${sel}`);
  else controls.push({ name: "output-size-select", ok: true, detail: `set ${size}` });
  // sharpen slider: keyboard + visible value
  const out0 = await page.textContent(".uv-sharpval");
  await page.focus("#uv-sharp");
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(150);
  const out1 = await page.textContent(".uv-sharpval");
  if (out0 === out1) fail("sharpen-slider-keyboard", `output stuck ${out0}`);
  else controls.push({ name: "sharpen-slider-keyboard", ok: true, detail: `${out0} -> ${out1}` });
  const slider = page.locator("#uv-sharp");
  const sbox = await slider.boundingBox();
  if (sbox) {
    await page.mouse.click(sbox.x + sbox.width * 0.7, sbox.y + sbox.height / 2);
    const out2 = await page.textContent(".uv-sharpval");
    controls.push({ name: "sharpen-slider-mouse", ok: true, detail: `-> ${out2}` });
  }
  // start
  const startBtn = page.locator(".uv-start");
  const disabled = await startBtn.getAttribute("aria-disabled");
  if (disabled === "true") fail("start-button", "aria-disabled with a loaded file");
  await startBtn.click();
  await page.waitForSelector('[data-capability="local-upscaler"][data-state="working"]', { timeout: 10000 });
  await page.waitForSelector('[data-tool-output][data-state="done"]', { timeout: timeoutMs });
  const seconds = Math.round((Date.now() - t0) / 1000);
  const dl = page.waitForEvent("download", { timeout: 60000 });
  await page.click(".uv-download");
  const d = await dl;
  const fp = await d.path();
  const buf = fs.readFileSync(fp);
  const head = buf.subarray(0, 12).toString("latin1");
  const isMp4 = buf.subarray(4, 8).toString("latin1") === "ftyp";
  const isWebm = buf[0] === 0x1a && buf[1] === 0x45;
  if (!isMp4 && !isWebm) { fail("download-type", `head=${JSON.stringify(head)}`); downloads.push({ name: label, ok: false, type: head, bytes: buf.length }); }
  else {
    downloads.push({ name: label, ok: true, type: isMp4 ? "MP4 (ftyp)" : "WebM (EBML)", bytes: buf.length });
    controls.push({ name: "download", ok: true, detail: `${isMp4 ? "mp4" : "webm"} ${(buf.length / 1048576).toFixed(1)}MB` });
  }
  // first screen: after result, input + start + result within viewport at 1440x900
  const rects = await page.evaluate(() => {
    const g = (s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return Math.round(r.bottom); };
    return { input: g(".uv-dropzone, #uv-video-input"), start: g(".uv-start"), result: g('[data-tool-output]') };
  });
  const vh = await page.evaluate(() => window.innerHeight);
  if (rects.input === null || rects.start === null || rects.input > vh || rects.start > vh) fail("first-screen", JSON.stringify(rects));
  else controls.push({ name: "first-screen", ok: true, detail: `input btm ${rects.input}, start btm ${rects.start}, vh ${vh}` });
  return { seconds, bytes: buf.length, audio: await page.evaluate(() => document.querySelector(".uv-resultmeta")?.textContent || "") };
}

async function main() {
  const browser = BROWSER === "webkit" ? await webkit.launch() : await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  watch(page);

  // --- real input first (chromium only) ---
  if (BROWSER === "chromium" && fixtureFile) {
    try {
      const r = await runTool(page, { src: fixtureFile, label: "real-sintel", size: "720p", timeoutMs: 480000 });
      realInput.push({ tool: "local-upscaler", fixtures: [fixtureAssignment.fixture], ok: true, finished: true, seconds: r.seconds, detail: `${r.audio.trim().slice(0, 60)} · export ${(r.bytes / 1048576).toFixed(1)}MB` });
    } catch (e) {
      realInput.push({ tool: "local-upscaler", fixtures: [fixtureAssignment?.fixture], ok: false, finished: false, detail: String(e).slice(0, 160) });
      ok = false;
    }
  }

  // --- error path: notes.txt ---
  try {
    const txt = path.join(process.cwd(), ".cache", "fixtures", "notes.txt");
    fs.mkdirSync(path.dirname(txt), { recursive: true });
    fs.writeFileSync(txt, "hello");
    await page.setInputFiles("#uv-video-input", txt);
    await page.waitForSelector('[data-capability="local-upscaler"][data-state="error"]', { timeout: 10000 });
    const err = await page.textContent("[data-tool-error], [role=alert]");
    if (!err || !err.includes("not a video file this browser can decode") || !err.includes("MP4 or WebM")) fail("error-not-a-video", `msg: ${(err || "").slice(0, 80)}`);
    else controls.push({ name: "error-not-a-video", ok: true, detail: "error message shown" });
  } catch (e) { fail("error-not-a-video", String(e).slice(0, 140)); }

  // --- visit every page at 390 for overflow ---
  const routes = ["/", "/pricing/", "/about/", "/contact/", "/privacy/", "/terms/", "/refund-policy/", "/cookies/", "/refund/"];
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const mpage = await mobile.newPage();
  watch(mpage);
  for (const r of routes) {
    try { await mpage.goto(URL + r, { waitUntil: "load", timeout: 30000 }); await mpage.waitForTimeout(400); await checkOverflow(mpage, r); }
    catch (e) { overflow.push(`${r}: goto failed ${String(e).slice(0, 80)}`); ok = false; }
  }

  // --- contact form ---
  try {
    await page.goto(URL + "/contact/", { waitUntil: "load" });
    await page.fill('input[name="email"]', "visitor@example.com");
    await page.fill('textarea[name="message"]', "Verify-live test message — please ignore.");
    await page.click('form[data-shipsite-contact] button[type="submit"]');
    await page.waitForFunction(() => {
      const s = document.querySelector('[data-shipsite-status]');
      return s && s.textContent.trim().length > 0;
    }, { timeout: 20000 });
    const status = await page.textContent("[data-shipsite-status]");
    controls.push({ name: "contact-form", ok: /stored|sent|received|thank/i.test(status), detail: status.trim().slice(0, 60) });
    if (!/stored|sent|received|thank/i.test(status)) fail("contact-form", status.slice(0, 80));
  } catch (e) { fail("contact-form", String(e).slice(0, 140)); }

  // --- phone: core job without WebGPU (chromium only) ---
  if (BROWSER === "chromium") {
    const pctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await pctx.addInitScript(() => { delete Navigator.prototype.gpu; });
    const pp = await pctx.newPage();
    watch(pp);
    try {
      await pp.goto(URL + "/", { waitUntil: "load" });
      if (fixtureFile) {
        const r = await runTool(pp, { src: fixtureFile, label: "phone-sintel", size: "720p", timeoutMs: 480000 });
        realInput.push({ tool: "local-upscaler-phone", fixtures: [fixtureAssignment.fixture], ok: true, finished: true, seconds: r.seconds, detail: "core job without WebGPU at 390px" });
      }
    } catch (e) {
      realInput.push({ tool: "local-upscaler-phone", ok: false, finished: false, detail: String(e).slice(0, 160) });
      fail("phone-run", String(e).slice(0, 140));
    }
    await pctx.close();
  }

  await browser.close();
  console.log("VERIFY_LIVE " + JSON.stringify({ controls, downloads, share, realInput, overflow, consoleErrors, failedRequests }));
  process.exit(ok ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
