// lemoneasy.shop/muster/ and /muster/schritt-2/ (2026-12-10 page fix).
//
//   node --test tests/muster-de.test.mjs
//
// The static half always runs. The browser half needs Chrome and
// puppeteer-core (set PUPPETEER_CORE_DIR to a folder whose node_modules has
// it, and CHROME_PATH if Chrome is not at /usr/bin/google-chrome). It serves
// the repo locally, BLOCKS every request that is not the local server (no
// Meta pixel, no GA4, no Clarity, no fonts) and answers /api/lp-optin with a
// mock, so nothing is ever submitted for real.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { join, extname } from 'node:path';
import vm from 'node:vm';

const ROOT = new URL('..', import.meta.url).pathname;
const PAGE = readFileSync(join(ROOT, 'muster/index.html'), 'utf8');
const STEP2 = readFileSync(join(ROOT, 'muster/schritt-2/index.html'), 'utf8');

function visibleText(html) {
  return html.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<style[\s\S]*?<\/style>/g, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
}

// ---- static ---------------------------------------------------------------

test('copy rules: no em or en dash, no " - " or "--" in visible German copy', () => {
  for (const html of [PAGE, STEP2]) {
    const t = visibleText(html);
    assert.doesNotMatch(t, /[\u2013\u2014]/);
    assert.doesNotMatch(t, / - /);
    assert.doesNotMatch(t, /--/);
    assert.doesNotMatch(t, /explee/i);
  }
});

test('step 1 has exactly the six items, all required', () => {
  const form = PAGE.match(/<form id="lead-form"[\s\S]*?<\/form>/)[0];
  const names = [...form.matchAll(/<(?:input|select|textarea)[^>]*name="([^"]+)"/g)].map((m) => m[1]).filter((n) => n !== 'website');
  assert.deepEqual(names, ['firstName', 'lastName', 'haus', 'rolle', 'ort', 'telefon', 'email']);
  for (const n of names) assert.match(form, new RegExp(`name="${n}"[^>]*required|required[^>]*name="${n}"`), n);
  for (const moved of ['art', 'sitzplaetze', 'zitronenProWoche', 'ersteBestellung', 'grund']) {
    assert.doesNotMatch(form, new RegExp(`name="${moved}"`));
    assert.match(STEP2, new RegExp(`name="${moved}"`));
  }
  assert.match(form, />Musterstück anfragen<\/button>/);
  assert.match(form, /Nur für Gastronomie und Gewerbe\. Mindestbestellung 10 Stück\.<br>Bitte nur ausfüllen, wenn Sie ernsthaft am Kauf interessiert sind\./);
  assert.match(form, /Datenschutzerklärung/);
  assert.match(form, /name="website"/);
});

test('keeps pixel, Clarity, GA4, the Lead dedup and the lead POST contract', () => {
  for (const html of [PAGE, STEP2]) {
    assert.match(html, /fbq\('init', '1130970149777816'\);\s*fbq\('track', 'PageView'\);/);
    assert.match(html, /"clarity","script","y4jlwestdp"/);
    assert.match(html, /gtag\('config', 'G-18X7J9MPBW'\)/);
  }
  assert.match(PAGE, /if \(saved\) \{\s*try \{ if \(window\.fbq\) window\.fbq\('track', 'Lead', \{\}, \{ eventID: eventId \}\); \}/);
  assert.match(PAGE, /saved = !!\(data && data\.saved === true\);/);
  assert.match(PAGE, /'generate_lead'/);
  for (const k of ["asset: 'de-hotel-callback'", 'hotel: lead.haus', 'eventId: eventId', 'fbc: fbc', 'fbp: fbp', 'sourceUrl: window.location.href', 'heroVariant: heroVariant']) {
    assert.ok(PAGE.includes(k), k);
  }
  for (const k of ['lemoneasy_de_saved', 'lemoneasy_de_name', 'lemoneasy_de_contact', 'lemoneasy_de_booking']) assert.ok(PAGE.includes(k), k);
  assert.ok(PAGE.includes("'schritt-2/?name='"));
  // Step 2 never fires a Lead or generate_lead and sends no eventId.
  const step2Js = STEP2.match(/Schritt 2: optional details[\s\S]*<\/script>/)[0];
  assert.doesNotMatch(step2Js.replace(/\/\/.*$/gm, ''), /fbq\(|generate_lead|eventId/);
  assert.match(step2Js, /step: 'details'/);
});

function loadPhoneJunk() {
  const src = PAGE.match(/function isStraightRun[\s\S]*?window\.lePhoneJunkReason = phoneJunkReason;/)[0];
  const ctx = { window: {} };
  vm.runInNewContext(src, ctx);
  return ctx.window.lePhoneJunkReason;
}

test('phone hard block matches the spec examples', () => {
  const junk = loadPhoneJunk();
  for (const n of ['0000', '111111', '123456', '+44 20 1234 5678', '1234567890', '0711 12']) assert.ok(junk(n), `${n} should block`);
  for (const n of ['0711 123456', '0151 12345678', '+43 1 2345678', '+41 44 123 45 67', 'Tel: 030 123456 (Küche)', '030 1234567 oder 0170 1234567', '0711 1234567890123']) {
    assert.equal(junk(n), '', `${n} should submit`);
  }
});

// ---- browser --------------------------------------------------------------

const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';
let puppeteer = null;
try {
  const dir = process.env.PUPPETEER_CORE_DIR || ROOT;
  puppeteer = createRequire(join(dir, 'package.json'))('puppeteer-core');
} catch { puppeteer = null; }
const browserReady = Boolean(puppeteer) && existsSync(CHROME);
const MIME = { '.html': 'text/html; charset=utf-8', '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.mp4': 'video/mp4' };

async function withPage(fn, { apiResponse = { ok: true, saved: true }, apiThrows = false } = {}) {
  const server = createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p.endsWith('/')) p += 'index.html';
    const f = join(ROOT, p);
    if (!existsSync(f)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': MIME[extname(f)] || 'application/octet-stream' });
    res.end(readFileSync(f));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  const posts = [];
  await page.setRequestInterception(true);
  page.on('request', (r) => {
    const u = r.url();
    if (u.startsWith('https://www.founderscale.ceo/api/lp-optin')) {
      if (r.method() === 'OPTIONS') return r.respond({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'POST' } });
      posts.push(JSON.parse(r.postData() || '{}'));
      if (apiThrows) return r.abort();
      return r.respond({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(apiResponse) });
    }
    if (u.startsWith(base)) return r.continue();
    return r.abort(); // pixel, GA4, Clarity, fonts: never leave the box
  });
  try {
    await fn({ page, base, posts });
  } finally {
    await browser.close();
    server.close();
  }
}

const events = (page) => page.evaluate(() => (window.dataLayer || [])
  .filter((a) => a && a[0] === 'event').map((a) => ({ name: a[1], params: a[2] || {} })));

// Lazy images below the form have no height until they load. Load them all
// (scroll through, wait for every image), so the page height is the real one.
async function settle(page) {
  await page.evaluate(async () => {
    for (let y = 0; y < document.documentElement.scrollHeight; y += 600) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 30)); }
    document.querySelectorAll('img[loading="lazy"]').forEach((img) => { img.loading = 'eager'; });
    const wait = Promise.all([...document.images].map((img) => (img.complete ? null : new Promise((r) => { img.addEventListener('load', r); img.addEventListener('error', r); }))));
    await Promise.race([wait, new Promise((r) => setTimeout(r, 5000))]);
    window.scrollTo(0, 0);
    await new Promise((r) => setTimeout(r, 100));
  });
}

async function fill(page, phone) {
  await page.type('[name="firstName"]', 'Test');
  await page.type('[name="lastName"]', 'Person');
  await page.type('[name="haus"]', 'Gasthaus Test');
  await page.select('[name="rolle"]', 'inhaber');
  await page.type('[name="ort"]', 'Stuttgart');
  await page.type('[name="telefon"]', phone);
  await page.type('[name="email"]', 'test@example.test');
}

test('reel variant: image, H1, subline and button above the fold at 390 x 844; control unchanged', { skip: !browserReady }, async () => {
  await withPage(async ({ page, base }) => {
    await page.goto(`${base}/muster/?utm_content=Challenger+IG+reel+DdBXimfv_Lv+2026-12-08`, { waitUntil: 'load' });
    const r = await page.evaluate(() => {
      const hero = document.querySelector('.hero-reel');
      const box = (sel) => hero.querySelector(sel).getBoundingClientRect();
      return {
        cls: document.documentElement.className,
        reelShown: getComputedStyle(hero).display !== 'none',
        controlShown: getComputedStyle(document.querySelector('.hero-control')).display !== 'none',
        img: box('.reel-img').bottom, h1: box('h1').bottom, btn: box('a.btn').bottom, sub: box('p:nth-of-type(2)').bottom,
        h1Text: hero.querySelector('h1').textContent,
      };
    });
    assert.match(r.cls, /hv-reel/);
    assert.ok(r.reelShown && !r.controlShown);
    assert.equal(r.h1Text, 'Mehr Saft.Weniger Aufwand.');
    for (const k of ['img', 'h1', 'sub', 'btn']) assert.ok(r[k] <= 844, `${k} bottom ${r[k]} must be within 844`);
    for (const uc of ['C3-02+KontrolleLiveBody', '%7B%7Bad.name%7D%7D', '']) {
      await page.goto(`${base}/muster/${uc ? `?utm_content=${uc}` : ''}`, { waitUntil: 'load' });
      const c = await page.evaluate(() => ({
        cls: document.documentElement.className,
        h1: document.querySelector('.hero-control h1').textContent,
        reel: getComputedStyle(document.querySelector('.hero-reel')).display,
      }));
      assert.match(c.cls, /hv-control/);
      assert.equal(c.h1, 'Zitronensaft schieben statt pressen.');
      assert.equal(c.reel, 'none');
    }
  });
});

test('the form starts within the top 35% of the page at 390 px, both variants', { skip: !browserReady }, async () => {
  await withPage(async ({ page, base }) => {
    for (const q of ['', '?utm_content=reel']) {
      await page.goto(`${base}/muster/${q}`, { waitUntil: 'load' });
      await settle(page);
      const r = await page.evaluate(() => ({
        top: document.getElementById('anfrage').getBoundingClientRect().top + window.scrollY,
        formTop: document.getElementById('lead-form').getBoundingClientRect().top + window.scrollY,
        h: document.documentElement.scrollHeight,
      }));
      console.log(`${q || 'control'}: #anfrage at ${Math.round(r.top)} px, form at ${Math.round(r.formTop)} px, page ${r.h} px (${Math.round((r.top / r.h) * 100)}% / ${Math.round((r.formTop / r.h) * 100)}%)`);
      assert.ok(r.top / r.h <= 0.35, `${q || 'control'}: #anfrage at ${r.top} of ${r.h} (${Math.round((r.top / r.h) * 100)}%)`);
    }
  });
});

test('#anfrage jump keeps the first field below the sticky header', { skip: !browserReady }, async () => {
  await withPage(async ({ page, base }) => {
    await page.goto(`${base}/muster/`, { waitUntil: 'load' });
    await page.click('header a.btn');
    await new Promise((r) => setTimeout(r, 900));
    const r = await page.evaluate(() => ({
      header: document.querySelector('header').getBoundingClientRect().bottom,
      field: document.querySelector('[name="firstName"]').getBoundingClientRect().top,
    }));
    assert.ok(r.field >= r.header, `first field ${r.field} under header ${r.header}`);
    const ev = await events(page);
    assert.ok(ev.some((e) => e.name === 'cta_click' && e.params.location === 'nav' && e.params.hero_variant === 'control' && e.params.page === 'muster'));
  });
});

test('junk phones are blocked at the field, scrolled into view, with phone_junk', { skip: !browserReady }, async () => {
  for (const phone of ['0000', '111111', '123456', '+44 20 1234 5678']) {
    await withPage(async ({ page, base, posts }) => {
      await page.goto(`${base}/muster/`, { waitUntil: 'load' });
      await fill(page, phone);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.click('#lead-form button[type="submit"]');
      await new Promise((r) => setTimeout(r, 300));
      const r = await page.evaluate(() => {
        const err = document.getElementById('telefon-error');
        const b = err.getBoundingClientRect();
        return { hidden: err.hidden, top: b.top, bottom: b.bottom, invalid: document.getElementById('telefon').getAttribute('aria-invalid'), active: document.activeElement && document.activeElement.id };
      });
      assert.equal(r.hidden, false, phone);
      assert.ok(r.top >= 0 && r.bottom <= 844, `${phone}: error visible (${r.top}..${r.bottom})`);
      assert.equal(r.invalid, 'true');
      assert.equal(r.active, 'telefon');
      assert.equal(posts.length, 0, `${phone}: nothing posted`);
      const ev = await events(page);
      assert.ok(ev.some((e) => e.name === 'form_submit_error' && e.params.reason === 'phone_junk'));
      assert.ok(ev.some((e) => e.name === 'form_submit_attempt'));
    });
  }
});

test('real DE, AT, CH numbers submit with only the six items; Lead + generate_lead once on saved', { skip: !browserReady }, async () => {
  for (const phone of ['0711 123456', '0151 12345678', '+43 1 2345678', '+41 44 123 45 67', 'Tel: 030 123456 (Küche)', '030 1234567 oder 0170 1234567']) {
    await withPage(async ({ page, base, posts }) => {
      await page.goto(`${base}/muster/?utm_source=facebook&utm_medium=paid&utm_campaign=de&utm_content=reel+x&utm_term=t&fbclid=IwAR0abc`, { waitUntil: 'load' });
      await fill(page, phone);
      await Promise.all([
        page.waitForNavigation({ waitUntil: 'load' }),
        page.click('#lead-form button[type="submit"]'),
      ]);
      assert.equal(posts.length, 1, phone);
      const b = posts[0];
      assert.equal(b.telefon, phone);
      assert.equal(b.asset, 'de-hotel-callback');
      assert.equal(b.hotel, 'Gasthaus Test');
      assert.equal(b.heroVariant, 'reel');
      assert.deepEqual(b.utm, { utm_source: 'facebook', utm_medium: 'paid', utm_campaign: 'de', utm_content: 'reel x', utm_term: 't', fbclid: 'IwAR0abc' });
      assert.match(b.fbc, /^fb\.1\.\d+\.IwAR0abc$/);
      assert.ok(b.eventId && b.sourceUrl.includes('/muster/'));
      for (const moved of ['art', 'sitzplaetze', 'zitronenProWoche', 'ersteBestellung', 'grund']) assert.equal(b[moved], undefined);
      assert.match(page.url(), /\/muster\/schritt-2\/\?name=Test$/);
      const ss = await page.evaluate(() => ({ saved: sessionStorage.getItem('lemoneasy_de_saved'), contact: sessionStorage.getItem('lemoneasy_de_contact'), hero: sessionStorage.getItem('lemoneasy_de_hero') }));
      assert.equal(ss.saved, '1');
      assert.equal(JSON.parse(ss.contact).email, 'test@example.test');
      assert.equal(ss.hero, 'reel');
    });
  }
});

test('the browser Lead fires once, with the eventId the server got, only on saved === true', { skip: !browserReady }, async () => {
  await withPage(async ({ page, base, posts }) => {
    await page.goto(`${base}/muster/`, { waitUntil: 'load' });
    await page.evaluate(() => { window.__nav = false; });
    await fill(page, '0711 123456');
    // Hold the redirect so the queues can be read.
    await page.evaluate(() => { window.__realSetTimeout = window.setTimeout; window.setTimeout = () => 0; });
    await page.click('#lead-form button[type="submit"]');
    await new Promise((r) => setTimeout(r, 500));
    const r = await page.evaluate(() => ({
      leads: (window.fbq.queue || []).filter((a) => a[0] === 'track' && a[1] === 'Lead').map((a) => a[3] && a[3].eventID),
      gl: (window.dataLayer || []).filter((a) => a[0] === 'event' && a[1] === 'generate_lead').length,
    }));
    assert.deepEqual(r.leads, [posts[0].eventId]);
    assert.equal(r.gl, 1);
  });
  await withPage(async ({ page, base }) => {
    await page.goto(`${base}/muster/`, { waitUntil: 'load' });
    await fill(page, '0711 123456');
    await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.click('#lead-form button[type="submit"]')]);
    const r = await page.evaluate(() => ({ saved: sessionStorage.getItem('lemoneasy_de_saved'), notsaved: document.getElementById('notsaved-block').hidden, details: document.getElementById('details-block').hidden }));
    assert.equal(r.saved, '0');
    assert.equal(r.notsaved, false, 'failure block shown');
    assert.equal(r.details, true, 'step 2 form hidden in the failure state');
  }, { apiResponse: { ok: true } });
});

test('measurement events carry hero_variant and page; js_error is capped at 3', { skip: !browserReady }, async () => {
  await withPage(async ({ page, base }) => {
    await page.goto(`${base}/muster/?utm_content=reel`, { waitUntil: 'load' });
    await page.evaluate(async () => {
      const h = document.documentElement.scrollHeight;
      for (const f of [0.3, 0.55, 0.95]) { window.scrollTo(0, (h - innerHeight) * f); await new Promise((r) => setTimeout(r, 80)); }
      document.getElementById('lead-form').scrollIntoView({ block: 'center' });
      await new Promise((r) => setTimeout(r, 300));
    });
    await page.focus('[name="haus"]');
    await page.focus('[name="ort"]');
    await page.focus('[name="haus"]');
    await page.click('#lead-form button[type="submit"]');
    // An inline page script, not page.evaluate: errors from DevTools-injected
    // code reach window.onerror muted as "Script error.", page code does not.
    for (let i = 0; i < 5; i += 1) await page.addScriptTag({ content: `setTimeout(function () { throw new Error('forced test error ${i}'); }, 0);` });
    await new Promise((r) => setTimeout(r, 300));
    const ev = await events(page);
    const names = ev.map((e) => e.name);
    for (const n of ['scroll_depth', 'form_visible', 'form_first_focus', 'form_field_focus', 'form_submit_attempt', 'form_submit_error', 'js_error']) assert.ok(names.includes(n), n);
    for (const e of ev.filter((x) => x.name !== 'generate_lead')) {
      assert.equal(e.params.hero_variant, 'reel', e.name);
      assert.equal(e.params.page, 'muster', e.name);
    }
    assert.deepEqual(ev.filter((e) => e.name === 'scroll_depth').map((e) => e.params.percent), [25, 50, 75]);
    assert.equal(ev.filter((e) => e.name === 'form_visible').length, 1);
    assert.deepEqual(ev.filter((e) => e.name === 'form_field_focus').map((e) => e.params.field), ['haus', 'ort', 'firstName']);
    assert.equal(ev.find((e) => e.name === 'form_first_focus').params.field, 'haus');
    assert.equal(ev.find((e) => e.name === 'form_submit_error').params.reason, 'validation_firstName');
    const js = ev.filter((e) => e.name === 'js_error');
    assert.equal(js.length, 3);
    assert.match(js[0].params.message, /forced test error 0/);
    assert.ok('source_host' in js[0].params && 'line' in js[0].params);
    const clarity = await page.evaluate(() => (window.clarity.q || []).map((a) => [...a]));
    assert.ok(clarity.some((a) => a[0] === 'set' && a[1] === 'hero_variant' && a[2] === 'reel'));
    assert.ok(clarity.some((a) => a[0] === 'event' && a[1] === 'form_submit_error'));
    assert.equal(clarity.filter((a) => a[0] === 'event' && a[1] === 'js_error').length, 3);
    const up = await page.evaluate(() => (window.dataLayer || []).find((a) => a[0] === 'set' && a[1] === 'user_properties'));
    assert.deepEqual(up[2], { hero_variant: 'reel' });
  });
});

async function openStep2(page, base, { saved = '1', contact = { firstName: 'Test', lastName: 'Person', email: 'test@example.test' } } = {}) {
  await page.goto(`${base}/muster/schritt-2/`, { waitUntil: 'load' });
  await page.evaluate((s, c) => {
    sessionStorage.clear();
    if (s !== null) sessionStorage.setItem('lemoneasy_de_saved', s);
    if (c) sessionStorage.setItem('lemoneasy_de_contact', JSON.stringify(c));
    sessionStorage.setItem('lemoneasy_de_hero', 'reel');
  }, saved, contact);
  await page.goto(`${base}/muster/schritt-2/?name=Test`, { waitUntil: 'load' });
}

test('step 2: posts the answers with step details, no Lead, then says thanks', { skip: !browserReady }, async () => {
  await withPage(async ({ page, base, posts }) => {
    await openStep2(page, base);
    assert.equal(await page.$eval('#details-block', (e) => e.hidden), false);
    await page.select('[name="art"]', 'restaurant');
    await page.select('[name="sitzplaetze"]', '50_150');
    await page.type('[name="grund"]', 'Fisch am Tisch');
    await page.click('#details-form button[type="submit"]');
    await page.waitForSelector('#details-thanks:not([hidden])');
    assert.equal(posts.length, 1);
    assert.deepEqual(posts[0], {
      client: 'lemoneasy', asset: 'de-hotel-callback', email: 'test@example.test', firstName: 'Test', lastName: 'Person',
      step: 'details', art: 'restaurant', sitzplaetze: '50_150', grund: 'Fisch am Tisch',
    });
    assert.equal(await page.$eval('#details-thanks', (e) => e.textContent), 'Danke, das hilft uns beim Gespräch.');
    const ev = await events(page);
    assert.ok(ev.some((e) => e.name === 'step2_view' && e.params.hero_variant === 'reel'));
    assert.ok(ev.some((e) => e.name === 'step2_submit' && e.params.fields_filled === 3));
    assert.ok(!ev.some((e) => e.name === 'generate_lead'));
    const leads = await page.evaluate(() => (window.fbq.queue || []).filter((a) => a[1] === 'Lead').length);
    assert.equal(leads, 0);
  });
});

test('step 2: skip, failure state and missing contact', { skip: !browserReady }, async () => {
  await withPage(async ({ page, base, posts }) => {
    await openStep2(page, base);
    await page.click('#details-skip');
    assert.equal(await page.$eval('#details-block', (e) => e.hidden), true);
    assert.ok((await events(page)).some((e) => e.name === 'step2_skip'));
    await openStep2(page, base, { saved: '0' });
    assert.equal(await page.$eval('#details-block', (e) => e.hidden), true);
    assert.equal(await page.$eval('#notsaved-block', (e) => e.hidden), false);
    await openStep2(page, base, { saved: '1', contact: null });
    assert.equal(await page.$eval('#details-block', (e) => e.hidden), true);
    assert.equal(await page.$eval('#callback-block', (e) => e.hidden), false);
    assert.equal(posts.length, 0);
  });
});
