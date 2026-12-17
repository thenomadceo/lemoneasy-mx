// node --test tests/ : the Mexico pages name Karla Bobbio, never a former rep
// (Luis Uriarte, Guido, Gustavo), and offer Karla's HubSpot booking page and call hours (2026-12-17).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const BOOKING_URL = 'https://meetings.hubspot.com/karla-bobbio/karla-bobbio-exportkontor-15-min-intro';
const HOURS = '09:30 a 18:00, hora de la Ciudad de México';

const pages = ['index.html', 'paso-2.html'].map((p) => [p, readFileSync(new URL('../' + p, import.meta.url), 'utf8')]);

for (const [name, html] of pages) {
  test(name + ' has no former reps', () => {
    assert.deepEqual(html.match(/luis|uriarte|guido|ya[nñ]ez|gustavo/gi) || [], []);
  });
  test(name + ' names Karla Bobbio with her hours', () => {
    assert.match(html, /Karla Bobbio/);
    assert.ok(html.includes(HOURS), 'missing hours: ' + HOURS);
    assert.doesNotMatch(html, /09:00 a 11:00/);
  });
}

test('paso-2 books Karla', () => {
  const html = pages[1][1];
  assert.equal(html.split('href="' + BOOKING_URL + '"').length - 1, 2);
  assert.doesNotMatch(html, /meetings\.hubspot\.com\/(luis|guido|gustavo)/i);
});
