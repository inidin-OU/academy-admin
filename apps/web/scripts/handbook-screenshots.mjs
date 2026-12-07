// The platform handbook's pictures (docs/handbooks/platform/en/images/*.jpg), taken from a console on
// this machine with made-up data (apps/api/scripts/handbook-db.ts and handbook-seed/), in English.
//
//   CONSOLE_URL=http://localhost:3021 HANDBOOK_EMAIL=… HANDBOOK_START_PASSWORD=… \
//     node apps/web/scripts/handbook-screenshots.mjs [textDir]
//
// The first run signs in with the start password the staff CLI printed
// (`pnpm --filter @academy-admin/api staff add <email> "<name>" admin`), chooses a password, sets up
// the second step and keeps both in .local/handbook-account.json (never committed), which later runs use.
// What to take is in scripts/handbook-shots/<area>.json: [{ name, path, steps?, full?, height? }], with
// steps { tab | click | link | text: label }, { scrollTo: heading }, { wait: ms }, { press: key }.
// ONLY=name,name or AREA=lab takes only those; HANDBOOK_AS=<role> the pictures of what that role sees. With textDir, each picture's visible text is saved too.
// Needs Chrome (or CHROME_PATH) and playwright-core (the portal's web app has it; PLAYWRIGHT_CORE names it).

import { createHmac, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../..");
const OUT = join(root, "docs/handbooks/platform/en/images");
const SHOTS = join(here, "handbook-shots");
// A picture of what one role sees ({ "as": "accounting" } in its list) is taken by an account of that role:
// HANDBOOK_AS=accounting takes only those, with its own account file; without it they are left out.
const AS = process.env.HANDBOOK_AS ?? null;
const ACCOUNT_FILE = join(root, `.local/handbook-account${AS ? `-${AS}` : ""}.json`);
const BASE = process.env.CONSOLE_URL ?? "http://localhost:3021";
const CHROME = process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";
const TEXT = process.argv[2] ?? null;
const ONLY = process.env.ONLY ? new Set(process.env.ONLY.split(",")) : null;
const AREA = process.env.AREA ?? null;

const require = createRequire(import.meta.url);
let playwright;
try {
  playwright = require("playwright-core");
} catch {
  // The console doesn't depend on playwright-core; a checkout that has it (the portal's) can lend it.
  const from = process.env.PLAYWRIGHT_CORE;
  if (!from)
    throw new Error("playwright-core not found: set PLAYWRIGHT_CORE to its folder, e.g. in the portal's node_modules");
  playwright = await import(pathToFileURL(join(from, "index.mjs")).href);
}

/** The six digits of an authenticator app for a base32 key (RFC 6238, SHA-1, 30 s). */
export function totp(key, now = Date.now()) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const ch of key.replace(/[\s=]/g, "").toUpperCase()) bits += alphabet.indexOf(ch).toString(2).padStart(5, "0");
  const bytes = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(now / 30000)));
  const mac = createHmac("sha1", bytes).update(counter).digest();
  const at = mac[mac.length - 1] & 15;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

async function signIn(page) {
  const saved = existsSync(ACCOUNT_FILE) ? JSON.parse(readFileSync(ACCOUNT_FILE, "utf8")) : null;
  const email = saved?.email ?? process.env.HANDBOOK_EMAIL;
  if (!email) throw new Error("HANDBOOK_EMAIL and HANDBOOK_START_PASSWORD for the first run");
  await page.goto(`${BASE}/login`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(saved?.password ?? process.env.HANDBOOK_START_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  if (!saved) {
    const password = randomBytes(18).toString("base64url");
    await page.getByLabel("New password").fill(password);
    await page.getByRole("button", { name: "Save and continue" }).click();
    const keyText = await page.locator('code[aria-label="Key"]').textContent();
    const key = keyText.replace(/\s/g, "");
    await page.locator('input[name="code"]').fill(totp(key));
    await page.getByRole("button", { name: "Confirm" }).click();
    mkdirSync(dirname(ACCOUNT_FILE), { recursive: true });
    writeFileSync(ACCOUNT_FILE, JSON.stringify({ email, password, key }, null, 2));
  } else {
    // The console takes each code once: after a run that signed in within this 30 seconds, wait for the next.
    const step = () => Math.floor(Date.now() / 30000);
    while (saved.lastStep && step() <= saved.lastStep) await page.waitForTimeout(1000);
    await page.locator('input[name="code"]').fill(totp(saved.key));
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    writeFileSync(ACCOUNT_FILE, JSON.stringify({ ...saved, lastStep: step() }, null, 2));
  }
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 15000 });
}

async function step(page, s) {
  if (s.wait) return page.waitForTimeout(s.wait);
  if (s.press) return page.keyboard.press(s.press);
  if (s.scrollTo)
    return page
      .getByRole("heading", { name: s.scrollTo })
      .first()
      .evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 90));
  const [role, name] = s.tab
    ? ["tab", s.tab]
    : s.link
      ? ["link", s.link]
      : s.click
        ? ["button", s.click]
        : [null, s.text];
  const target = role
    ? page.getByRole(role, { name, exact: s.exact ?? false })
    : page.getByText(name, { exact: false });
  await target.nth(s.nth ?? 0).click();
  await page.waitForTimeout(s.after ?? 700);
}

const files = readdirSync(SHOTS).filter((f) => f.endsWith(".json") && (!AREA || f === `${AREA}.json`));
const shots = files.flatMap((f) => JSON.parse(readFileSync(join(SHOTS, f), "utf8")).map((s) => ({ ...s, area: f })));
const names = new Set();
for (const s of shots) {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(s.name)) throw new Error(`${s.area}: bad name ${s.name}`);
  if (names.has(s.name)) throw new Error(`${s.area}: ${s.name} twice`);
  names.add(s.name);
}

const browser = await playwright.chromium.launch({ executablePath: CHROME, headless: true, args: ["--lang=en-GB"] });
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  locale: "en-GB",
  timezoneId: "UTC",
});
const page = await context.newPage();
mkdirSync(OUT, { recursive: true });
if (TEXT) mkdirSync(TEXT, { recursive: true });
let failed = 0;
try {
  await signIn(page);
  for (const s of shots) {
    if (ONLY && !ONLY.has(s.name)) continue;
    if ((s.as ?? null) !== AS) continue;
    try {
      await page.setViewportSize({ width: 1440, height: s.height ?? 900 });
      await page.goto(`${BASE}${s.path}`, { waitUntil: "networkidle" });
      if (page.url().includes("/login")) {
        await signIn(page);
        await page.goto(`${BASE}${s.path}`, { waitUntil: "networkidle" });
      }
      // Next's development badge stays out of the picture.
      await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
      await page.waitForTimeout(600);
      for (const st of s.steps ?? []) await step(page, st);
      await page.waitForLoadState("networkidle");
      await page.waitForTimeout(400);
      // The page search's shortcut hint and the cursor stay out of the picture.
      await page.mouse.move(0, 0);
      await page.screenshot({ path: join(OUT, `${s.name}.jpg`), type: "jpeg", quality: 82, fullPage: !!s.full });
      if (TEXT)
        writeFileSync(
          join(TEXT, `${s.name}.txt`),
          await page
            .locator("main")
            .innerText()
            .catch(() => ""),
        );
      console.log(`ok ${s.name}`);
    } catch (e) {
      failed++;
      console.error(`!! ${s.name} (${s.area}): ${e.message.split("\n")[0]}`);
    }
  }
} finally {
  await browser.close();
}
if (failed) process.exitCode = 1;
