import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../apps/web/app.js', import.meta.url), 'utf8');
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
  assert.match(renderStatus('<img src=x onerror=alert(1)>'), /&lt;img/);
  assert.doesNotMatch(renderStatus('<img src=x onerror=alert(1)>'), /<img/);
  assert.match(renderStatus(''), />Status unavailable</);
});
