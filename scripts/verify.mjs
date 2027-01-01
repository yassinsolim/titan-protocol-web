// Plays the game in a real browser with real mouse, keyboard and touch input, and reads the results off the HUD.
//   node scripts/verify.mjs [--smoke] [--shots <dir>] [--url <live site>]
// Without --url it serves dist/. --smoke is for software-rendered CI machines: no frame rate check, no fights to the end.
import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { chromium } from 'playwright';

const args = process.argv.slice(2);
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const smoke = args.includes('--smoke');
const shots = option('--shots') ?? 'shots';
await mkdir(shots, { recursive: true });

let url = option('--url');
let server;
if (!url) {
  const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
  server = createServer(async (req, res) => {
    const path = normalize(new URL(req.url, 'http://x').pathname).replace(/^[\\/]+/, '') || 'index.html';
    try {
      res.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' }).end(await readFile(join('dist', path)));
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${server.address().port}/`;
}

const browser = await chromium.launch({
  channel: 'chromium',
  args: smoke ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : ['--enable-gpu', '--ignore-gpu-blocklist'],
});
const errors = [];
const report = {};
let failed = 0;
const check = (name, ok, detail = '') => {
  report[name] = { ok: Boolean(ok), detail };
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail === '' ? '' : `  (${detail})`}`);
};

async function open(options, hash = '') {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  page.setDefaultTimeout(smoke ? 120_000 : 30_000);
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    // Software rendering reports every screenshot as a stall; that is this script, not the game.
    if (smoke && m.text().includes('GPU stall due to ReadPixels')) return;
    if (['error', 'warning'].includes(m.type())) errors.push(`${m.type()}: ${m.text()}`);
  });
  page.on('response', (r) => r.status() >= 400 && errors.push(`http ${r.status()}: ${r.url()}`));
  page.on('requestfailed', (r) => errors.push(`failed: ${r.url()}`));
  await page.goto(url + hash);
  await page.locator('#hangar').waitFor({ state: 'visible' });
  return page;
}

/** Reads the HUD in one go. */
const hud = (page) => page.evaluate(() => {
  const text = (id) => document.getElementById(id).textContent;
  const num = (id) => Number(text(id).replace(/[^\d.]/g, '') || NaN);
  const seen = (id) => document.getElementById(id).checkVisibility();
  return {
    ap: num('ap'), en: num('en'), stagger: num('stagger'), kits: num('kits'), speed: num('speed'), fps: num('fps'),
    enemy: text('target-name'), enemyAp: num('target-ap'), enemyStagger: num('target-stagger'),
    left: text('slot-left-count'), right: text('slot-right-count'), podLeft: text('slot-pod-left-count'), podRight: text('slot-pod-right-count'),
    banner: document.getElementById('banner').classList.contains('on') ? text('banner') : '',
    warning: document.getElementById('warning').classList.contains('on') ? text('warning') : '',
    wave: text('wave'), fighting: seen('hud') && !seen('pause'), results: seen('results'), paused: seen('pause'), hangar: seen('hangar'),
  };
});
const until = async (page, test, ms = 15_000) => {
  const end = Date.now() + ms * (smoke ? 8 : 1);
  for (;;) {
    const s = await hud(page);
    if (test(s)) return s;
    if (Date.now() > end) return null;
    await page.waitForTimeout(40);
  }
};

/** Saves a picture and counts its distinct colours: a dead canvas has next to none. */
async function shot(page, name) {
  const png = await page.screenshot({ path: join(shots, `${name}.png`) });
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = new OffscreenCanvas(160, 90).getContext('2d');
    c.drawImage(img, 0, 0, 160, 90);
    const { data } = c.getImageData(0, 0, 160, 90);
    const colours = new Set();
    for (let i = 0; i < data.length; i += 4) colours.add(((data[i] >> 3) << 10) | ((data[i + 1] >> 3) << 5) | (data[i + 2] >> 3));
    return colours.size;
  }, png.toString('base64'));
}

/** Picture of the canvas region with the mech, to tell whether it changed. */
const mechPicture = async (page) => {
  const v = page.viewportSize();
  return (await page.screenshot({ clip: { x: v.width * 0.32, y: v.height * 0.12, width: v.width * 0.4, height: v.height * 0.7 } })).toString('base64');
};
const difference = (page, a, b) => page.evaluate(async ([x, y]) => {
  const pixels = async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = new OffscreenCanvas(48, 80).getContext('2d');
    c.drawImage(img, 0, 0, 48, 80);
    return c.getImageData(0, 0, 48, 80).data;
  };
  const [p, q] = [await pixels(x), await pixels(y)];
  let sum = 0;
  for (let i = 0; i < p.length; i++) sum += Math.abs(p[i] - q[i]);
  return sum / p.length;
}, [a, b]);

const size = smoke ? { width: 960, height: 540 } : { width: 1920, height: 1080 };

// Garage, with reduced motion: the platform stands still, so a change in the picture comes from the parts.
const garage = await open({ viewport: size, reducedMotion: 'reduce' });
await garage.waitForTimeout(1500);
const stats = () => garage.evaluate(() => Object.fromEntries(
  ['armor', 'energy', 'speed', 'weight', 'stability'].map((k) => [k, Number(document.getElementById(`stat-${k}`).textContent)]),
));
const part = (slot, id) => garage.locator(`[data-slot="${slot}"][data-part="${id}"]`).click();
const settle = smoke ? 2500 : 600;
// The resolution adapts in the first seconds, so wait until the picture holds still.
let noise = Infinity;
for (let i = 0, last = await mechPicture(garage); i < 20 && noise > 0.05; i++) {
  await garage.waitForTimeout(settle);
  const next = await mechPicture(garage);
  noise = await difference(garage, last, next);
  last = next;
}
check('garage holds still with reduced motion', noise <= 0.05, noise.toFixed(2));
const SWAPS = [
  ['frame', 'valkyrie'], ['left', 'blade'], ['right', 'rifle'], ['podLeft', 'ion'], ['podRight', 'aegis'],
  ['frame', 'colossus'], ['left', 'railgun'], ['right', 'laser'], ['podLeft', 'missiles'],
];
for (const [slot, id] of SWAPS) {
  const before = await stats();
  const old = await mechPicture(garage);
  await part(slot, id);
  await garage.waitForTimeout(settle);
  const after = await stats();
  const moved = Object.keys(after).filter((k) => after[k] !== before[k]);
  const change = await difference(garage, old, await mechPicture(garage));
  check(`garage: ${slot} ${id}`, moved.length >= 3 && change > 0.25, `${moved.join(', ')}; picture ${change.toFixed(2)}`);
  if (id === 'aegis') await shot(garage, '02-valkyrie');
}
await part('paint', 'cobalt');
await garage.waitForTimeout(900);
await shot(garage, '03-colossus');
await garage.reload();
await garage.locator('#hangar').waitFor({ state: 'visible' });
check('loadout survives a reload', await garage.locator('[data-part="colossus"]').getAttribute('aria-pressed') === 'true');

// Accent livery and a shared link, opened by someone without a save
const pressed = (p) => p.evaluate(() => [...document.querySelectorAll('#parts [aria-pressed="true"]')].map((b) => b.dataset.part).join('.'));
const plain = await mechPicture(garage);
await part('accent', 'amber');
await garage.waitForTimeout(settle + 900);
const livery = await difference(garage, plain, await mechPicture(garage));
check('accent changes the livery', livery > 0.25, `picture ${livery.toFixed(2)}`);
await shot(garage, '20-accent');
await garage.context().grantPermissions(['clipboard-read', 'clipboard-write']);
await garage.locator('#share').click();
await garage.waitForFunction(() => document.getElementById('share').textContent !== 'Share this mech');
const link = await garage.evaluate(() => navigator.clipboard.readText());
const shared = new URL(link).hash;
check('share copies a link with the mech', link === garage.url() && shared === `#m=${await pressed(garage)}`, shared);
await garage.close();
const friend = await open({ viewport: size, reducedMotion: 'reduce' }, shared);
check('shared link opens the same mech', `#m=${await pressed(friend)}` === shared, await pressed(friend));
await friend.waitForTimeout(settle + 900);
await shot(friend, '21-shared-link');
await friend.close();

const page = await open({ viewport: size });
await page.waitForTimeout(1500);
check('hangar draws', (await shot(page, '01-hangar')) > 60);
await page.locator('#open-controls').click();
check('controls dialog opens', await page.locator('#controls').isVisible());
await page.keyboard.press('Escape');

// Duel
await page.mouse.move(size.width / 2, size.height / 2);
await page.locator('[data-rival="bastion"]').click();
let s = await until(page, (v) => v.fighting && v.enemyAp > 0);
check('duel starts', s?.enemy === 'BASTION-04', s?.enemy);
const first = s;
await page.mouse.move(size.width / 2, size.height / 2);
await page.keyboard.down('KeyW');
s = await until(page, (v) => v.speed > 60);
check('W drives forward', s, `${s?.speed} km/h`);
const cruise = s?.speed ?? 0;
await page.keyboard.press('ShiftLeft', { delay: 60 });
s = await until(page, (v) => v.speed > cruise * 1.4 && v.en < first.en, 2500);
check('quick boost: faster, costs energy', s, `${cruise} to ${s?.speed} km/h, energy ${first.en} to ${s?.en}`);
await shot(page, '04-boost');
await page.keyboard.up('KeyW');
await page.keyboard.down('Space');
await page.waitForTimeout(smoke ? 2500 : 700);
const climb = await hud(page);
await shot(page, '05-jump');
await page.keyboard.up('Space');
check('jump-jets use energy', climb.en < first.en, `${climb.en} of ${first.en}`);
await page.mouse.down({ button: 'left' });
s = await until(page, (v) => v.left !== first.left);
check('left click fires the gatling', s, `${first.left} to ${s?.left}`);
await page.mouse.down({ button: 'right' });
s = await until(page, (v) => v.right !== first.right);
check('right click fires the bazooka', s, `${first.right} to ${s?.right}`);
await page.keyboard.press('KeyQ', { delay: 60 });
s = await until(page, (v) => v.podLeft !== first.podLeft);
check('Q launches the left pod', s, s?.podLeft);
await page.waitForTimeout(smoke ? 1500 : 420);
check('duel draws', (await shot(page, '06-missiles')) > 60);
await page.keyboard.press('KeyE', { delay: 60 });
s = await until(page, (v) => v.podRight !== first.podRight);
check('E launches the right pod', s, s?.podRight);
s = await until(page, (v) => v.enemyAp < first.enemyAp && v.enemyStagger > 0);
check('hits lower enemy AP and raise stagger', s, `AP ${first.enemyAp} to ${s?.enemyAp}, stagger ${s?.enemyStagger}%`);
await page.mouse.up({ button: 'left' });
await page.mouse.up({ button: 'right' });

// Pause and photo mode
await page.keyboard.press('KeyP', { delay: 60 });
await page.locator('#photo').waitFor({ state: 'visible' });
await shot(page, '07-photo');
const download = page.waitForEvent('download');
await page.keyboard.press('KeyF', { delay: 60 });
check('photo mode saves a picture', (await download).suggestedFilename() === 'titan-protocol.png');
await page.keyboard.press('KeyP', { delay: 60 });
await page.locator('#photo').waitFor({ state: 'hidden' });
await page.keyboard.press('Escape', { delay: 60 });
s = await until(page, (v) => v.paused, 4000);
if (!s) {
  // Headless Chromium does not always release the pointer on Escape.
  await page.evaluate(() => document.exitPointerLock());
  s = await until(page, (v) => v.paused, 4000);
}
check('Escape pauses', s);
await shot(page, '08-pause');
await page.locator('#resume').click();
check('resume goes back to the fight', await until(page, (v) => v.fighting));

/** Fights like a plain player: everything fires, with a strafe, a boost now and then, and repairs when low. */
async function fight(page, ms, watch) {
  const end = Date.now() + ms;
  const seen = { breaks: 0, fps: [], warnings: new Set(), best: 0 };
  await page.mouse.down({ button: 'left' });
  await page.mouse.down({ button: 'right' });
  let key = 'KeyD';
  await page.keyboard.down(key);
  let turn = Date.now() + 1700;
  let pod = 0;
  let previous = '';
  while (Date.now() < end) {
    const v = await hud(page);
    if (v.results) break;
    if (v.fps) seen.fps.push(v.fps);
    if (v.warning) seen.warnings.add(v.warning);
    if (v.banner !== previous && /break/i.test(v.banner)) seen.breaks++;
    previous = v.banner;
    if (await watch?.(v)) break;
    if (Date.now() > pod) {
      pod = Date.now() + 900;
      await page.keyboard.press('KeyQ', { delay: 30 });
      await page.keyboard.press('KeyE', { delay: 30 });
    }
    if (v.ap < first.ap * 0.5 && v.kits > 0) await page.keyboard.press('KeyR', { delay: 40 });
    if (Date.now() > turn) {
      await page.keyboard.up(key);
      key = key === 'KeyD' ? 'KeyA' : 'KeyD';
      await page.keyboard.down(key);
      await page.keyboard.press('ShiftLeft', { delay: 40 });
      turn = Date.now() + 1700;
    }
    if (/blade/i.test(v.warning)) {
      // The boost has to come when the dive is nearly there.
      await page.waitForTimeout(1050);
      await page.keyboard.press('ShiftLeft', { delay: 40 });
    }
    if (/sweep|shock/i.test(v.warning)) {
      await page.waitForTimeout(450);
      await page.keyboard.press('Space', { delay: 750 });
    }
    await page.waitForTimeout(50);
  }
  await page.keyboard.up(key);
  await page.mouse.up({ button: 'left' });
  await page.mouse.up({ button: 'right' });
  seen.end = await hud(page);
  return seen;
}
const once = (name, test) => {
  let taken = false;
  return async (v) => {
    if (taken || !test(v)) return;
    taken = true;
    await shot(page, name);
  };
};
const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
const leave = async () => {
  if (!(await hud(page)).results) {
    await page.evaluate(() => document.exitPointerLock());
    await page.keyboard.press('Escape', { delay: 60 });
    await until(page, (v) => v.paused, 3000);
    await page.locator('#leave').click();
  } else await page.locator('#to-hangar').click();
  await until(page, (v) => v.hangar);
};

if (smoke) {
  await leave();
} else {
  const picture = once('09-stagger-break', (v) => /break/i.test(v.banner));
  const duel = await fight(page, 150_000, picture);
  check('a stagger break happens', duel.breaks > 0, duel.breaks);
  check('duel runs at 60 FPS', median(duel.fps) >= 58, `median ${median(duel.fps)}, lowest ${Math.min(...duel.fps)}`);
  check('duel reaches its results', duel.end.results, await page.locator('#result-title').textContent());
  await shot(page, '10-results');
  await leave();
}

// Boss raids
const RAIDS = [
  { boss: 'goliath', name: 'GOLIATH-09', first: 11 },
  { boss: 'seraph', name: 'SERAPH-X', first: 22 },
];
for (const { boss, name, first: number } of RAIDS) {
  const file = (i, what) => `${number + i}-${what}`;
  await page.locator(`[data-boss="${boss}"]`).click();
  s = await until(page, (v) => v.fighting && v.enemy === name);
  check(`${name}: raid starts`, s?.enemy === name, s?.enemy);
  await page.waitForTimeout(600);
  check(`${name}: raid draws`, (await shot(page, file(0, boss))) > 60);
  if (smoke) {
    check(`${name}: announces an attack`, await until(page, (v) => v.warning, 20_000));
    await shot(page, file(1, `${boss}-attack`));
    await leave();
    continue;
  }
  let won = false;
  let overdrive = false;
  let downSince = 0;
  let staleWarning = false;
  const raids = [];
  const pictures = [
    once(file(1, `${boss}-attack`), (v) => (boss === 'seraph' ? /blade/i.test(v.warning) : v.warning)),
    once(file(2, `${boss}-overdrive`), (v) => /overdrive/i.test(v.banner)),
    once(file(3, `${boss}-takedown`), (v) => v.ap > 0 && v.enemyAp === 0 && Date.now() - (downSince ||= Date.now()) > 3500),
  ];
  if (boss === 'seraph') pictures.push(once('27-seraph-funnels', (v) => /funnel/i.test(v.warning)));
  for (let attempt = 0; attempt < 5 && !won; attempt++) {
    if (attempt > 0) await page.locator('#again').click();
    const raid = await fight(page, 240_000, async (v) => {
      if (v.enemyAp > 0) downSince = 0;
      staleWarning ||= v.enemyAp === 0 && v.ap > 0 && v.warning !== '';
      overdrive ||= /overdrive/i.test(v.banner);
      for (const p of pictures) await p(v);
    });
    raids.push(raid);
    won = (await page.locator('#result-title').textContent()) === 'Victory';
  }
  const warnings = new Set(raids.flatMap((r) => [...r.warnings]));
  check(`${name}: announces its attacks`, warnings.size >= 2, [...warnings].join(', '));
  check(`${name}: goes into overdrive`, overdrive);
  check(`${name}: no warning once it is down`, !staleWarning);
  check(`${name}: can be won`, won, `attempt ${raids.length}`);
  const fps = raids.flatMap((r) => r.fps);
  check(`${name}: runs at 60 FPS`, median(fps) >= 58, `median ${median(fps)}, lowest ${Math.min(...fps)}`);
  await shot(page, file(4, `${boss}-results`));
  await leave();
}

// Backed against the arena wall
await page.locator('[data-rival="spectre"]').click();
await until(page, (v) => v.fighting && v.enemyAp > 0);
await page.keyboard.down('KeyS');
s = await until(page, (v) => v.speed > 60);
check('S backs away', s, `${s?.speed} km/h`);
await page.waitForTimeout(smoke ? 12_000 : 2600);
await shot(page, '28-wall-camera');
await page.keyboard.up('KeyS');
await leave();

// Gauntlet
await page.locator('[data-mode="gauntlet"]').click();
s = await until(page, (v) => v.fighting && v.wave === '1' && v.enemy.startsWith('DRIFTER'));
check('gauntlet starts at wave 1', s?.wave === '1');
const firstName = s?.enemy;
await page.keyboard.press('Tab', { delay: 60 });
s = await until(page, (v) => v.enemy !== firstName, 3000);
check('Tab takes the next target', s, `${firstName} to ${s?.enemy}`);
if (!smoke) {
  const picture = once('16-gauntlet', (v) => v.wave === '2');
  const run = await fight(page, 300_000, picture);
  check('gauntlet reaches later waves', Number(run.end.wave) >= 2, `wave ${run.end.wave}`);
  check('gauntlet keeps its high score', JSON.parse(await page.evaluate(() => localStorage.getItem('titan-protocol'))).gauntlet.score > 0);
}
await leave();
await page.close();

// Touch
const phone = await open({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: smoke ? 1 : 2 });
await phone.waitForTimeout(800);
await shot(phone, '17-phone-hangar');
await phone.locator('[data-rival="viper"]').tap();
s = await until(phone, (v) => v.fighting && v.enemyAp > 0);
check('touch buttons show', await phone.locator('#touch').isVisible());
const cdp = await phone.context().newCDPSession(phone);
const middle = async (sel) => {
  const b = await phone.locator(sel).boundingBox();
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};
const stick = await middle('.stick');
const gun = await middle('.t-left');
const fingers = (type, list) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: list.map((p, id) => ({ ...p, id })) });
await fingers('touchStart', [stick]);
await fingers('touchMove', [{ x: stick.x, y: stick.y - 48 }]);
await fingers('touchStart', [{ x: stick.x, y: stick.y - 48 }, gun]);
const moved = await until(phone, (v) => v.speed > 60 && v.left !== s.left, 6000);
check('stick and fire button work together', moved, `${moved?.speed} km/h, rounds ${s?.left} to ${moved?.left}`);
await shot(phone, '18-phone-fight');
await fingers('touchEnd', []);
await phone.locator('[data-action="pause"]').tap();
check('pause button pauses', await until(phone, (v) => v.paused, 4000));

const tall = await open({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
await tall.waitForTimeout(800);
await shot(tall, '19-phone-portrait');

check('no console, page or network errors', errors.length === 0, [...new Set(errors)].join(' | '));
await writeFile(join(shots, 'report.json'), JSON.stringify({ url, failed, report }, null, 2));
console.log(failed ? `${failed} failed` : `all ${Object.keys(report).length} passed`);
await browser.close();
server?.close();
process.exit(failed ? 1 : 0);
