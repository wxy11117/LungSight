import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

test('the homepage opens on a visible lung model even before its scripts run', () => {
  const page = new URL('../docs/index.html', import.meta.url);
  const html = readFileSync(page, 'utf8');
  const hero = html.match(/<section\b[^>]*\bid="top"[^>]*>([\s\S]*?)<\/section>/)?.[1];
  assert.ok(hero, 'missing homepage hero');

  const tabs = [...hero.matchAll(/<button\b[^>]*\brole="tab"[^>]*>/g)].map(match => match[0]);
  const selected = tabs.filter(tab => tab.includes('aria-selected="true"'));
  assert.equal(selected.length, 1);
  assert.match(selected[0], /aria-controls="preview-lung"/);

  const panel = hero.match(/<div\b([^>]*\bid="preview-lung"[^>]*)>([\s\S]*?)<\/figure>/);
  assert.ok(panel, 'missing lung model panel');
  assert.doesNotMatch(panel[1], /\bhidden\b/);
  assert.match(panel[2], /<canvas\b/);
  const still = panel[2].match(/<img\b[^>]*\bsrc="([^"]+\.webp)"/)?.[1];
  assert.ok(still, 'missing first-paint anatomical image');
  const header = readFileSync(new URL(still, page)).subarray(8, 12).toString('ascii');
  assert.equal(header, 'WEBP');
});
