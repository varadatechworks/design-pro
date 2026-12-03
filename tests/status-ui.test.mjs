import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../apps/web/app.js', import.meta.url), 'utf8');
const styles = await readFile(new URL('../apps/web/styles.css', import.meta.url), 'utf8');
const match = source.match(/function status\\(v\\)\\s*\\{[\\s\\S]*?\\n\\}/);
assert.ok(match, 'status renderer must remain present in the storefront');

const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[char]));
const renderStatus = vm.runInNewContext(`${match[0]}; status`, { esc });

test('workflow statuses use explicit, non-overlapping severity states', () => {
  assert.match(renderStatus('active'), /status-positive/);
  assert.match(renderStatus('inactive'), /status-neutral/);
  assert.match(renderStatus('suspended'), /status-negative/);
  assert.match(renderStatus('technical_review'), /status-pending/);
  assert.match(renderStatus('ready_to_ship'), /status-pending/);
});

test('workflow statuses show readable labels rather than internal enum values', () => {
  assert.match(renderStatus('production_ready'), />Ready for production</);
  assert.match(renderStatus('in_review'), />Under review</);
  assert.match(renderStatus('delivery_exception'), />Delivery issue</);
  assert.match(renderStatus('unknown_new_state'), />Unknown New State</);
});

test('status labels are safely escaped and empty values have a useful fallback', () => {
  const rendered = renderStatus('<img src=x onerror=alert(1)>');
  assert.match(rendered, /&lt;img/i, 'untrusted markup must be HTML-escaped');
  assert.doesNotMatch(rendered, /<img/i, 'untrusted markup must never become an HTML element');
  assert.match(renderStatus(''), />Status unavailable</);
});

test('status and toast variants have dedicated accessible visual styling', () => {
  for (const selector of ['.status-positive', '.status-negative', '.status-pending', '.status-neutral', '.toast-v2', '.toast-success', '.toast-error', '.toast-dismiss:focus-visible']) {
    assert.ok(styles.includes(selector), `missing style: ${selector}`);
  }
});
