// node --test tests/ : the Mexico pages name Guido Yañez, never Luis Uriarte,
// and offer Guido's HubSpot booking page (2026-12-07).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const pages = ['index.html', 'paso-2.html'].map((p) => [p, readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')]);

for (const [name, html] of pages) {
  test(`${name} has no Luis`, () => {
    assert.equal((html.match(/luis|uriarte/gi) || []).length, 0);
    assert.match(html, /Guido Yañez/);
    assert.match(html, /de 07:00 a 08:00 \(hora de la Ciudad de México\), los lunes también de 08:00 a 10:00/);
    assert.doesNotMatch(html, /09:00 a 11:00/);
  });
}

test('paso-2 books Guido', () => {
  const html = pages[1][1];
  assert.equal((html.match(/https:\/\/meetings\.hubspot\.com\/guido-yanez"/g) || []).length, 2);
  assert.doesNotMatch(html, /meetings\.hubspot\.com\/(luis|gustavo)/);
});
