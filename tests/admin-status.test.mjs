import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../apps/web/admin.js', import.meta.url), 'utf8');
const html = await readFile(new URL('../apps/web/admin.html', import.meta.url), 'utf8');

test('admin feedback switches between polite success and assertive error announcements', () => {
  const match = source.match(/function feedback\(msg,error=false\)\s*\{[\s\S]*?\n?\}/);
  assert.ok(match, 'shared admin feedback helper must exist');
  const node = {
    className: '',
    textContent: '',
    attrs: {},
    setAttribute(name, value) { this.attrs[name] = value; }
  };
  const feedback = vm.runInNewContext(match[0] + '; feedback', { $: () => node });
  feedback('Saved successfully');
  assert.equal(node.className, 'feedback');
  assert.equal(node.attrs.role, 'status');
  assert.equal(node.attrs['aria-live'], 'polite');
  assert.equal(node.textContent, 'Saved successfully');
  feedback('Unable to save', true);
  assert.equal(node.className, 'error');
  assert.equal(node.attrs.role, 'alert');
  assert.equal(node.attrs['aria-live'], 'assertive');
  assert.equal(node.textContent, 'Unable to save');
});

test('admin section loading exposes a live loading state and actionable retry error', () => {
  assert.match(source, /class="loading" role="status" aria-live="polite"/);
  assert.match(source, /class="empty error-state" role="alert" aria-live="assertive"/);
  assert.match(source, /id="retrySection"/);
  assert.match(source, /addEventListener\('click',\(\)=>load\(\),\{once:true\}\)/);
  assert.match(html, /id="feedback" role="status" aria-live="polite" aria-atomic="true"/);
});

test('all admin sections have explicit page metadata and loading handlers', () => {
  for (const section of ['overview','content','pages','categories','products','rates','costs','media','settings']) {
    assert.match(source, new RegExp(section + ':\\['), 'missing title and description for ' + section);
    assert.match(source, new RegExp("tab==='"+section+"'"), 'missing section loader for ' + section);
  }
});
