import assert from 'node:assert/strict';
import test from 'node:test';
import { modelPicker } from '../picker.mjs';

test('capabilities are scoped to a model and persist across restart until refreshed or reset', async () => {
  let calls = 0;
  const state = {};
  const discover = async () => {
    calls++;
    return [
      { model: 'writer', inputModalities: ['text'], supportedReasoningEfforts: [{ reasoningEffort: 'medium' }] },
      { id: 'vision', images: true, efforts: ['low', 'high'] },
      'legacy',
    ];
  };
  const picker = modelPicker({}, state, undefined, discover);
  assert.equal(picker.capabilities('writer'), undefined);
  assert.equal(calls, 0);
  await picker.choose('writer');
  assert.deepEqual(picker.capabilities('writer'), { images: false, efforts: ['medium'] });
  assert.deepEqual(picker.capabilities('vision'), { images: true, efforts: ['low', 'high'] });
  assert.equal(picker.capabilities('legacy'), undefined);
  await picker.choose('vision');
  const restored = JSON.parse(JSON.stringify(state));
  const next = modelPicker({}, restored, undefined, async () => [{ id: 'vision', images: false }]);
  assert.deepEqual(next.capabilities(next.active()), { images: true, efforts: ['low', 'high'] });
  assert.equal(next.capabilities('writer'), undefined);
  assert.equal(calls, 1);
  await next.choose('');
  assert.deepEqual(next.capabilities('vision'), { images: false });
  await next.choose('default');
  assert.equal(restored.selectedModelInfo, undefined);
  assert.equal(next.capabilities(next.active()), undefined);
});

test('allowlisted model picker avoids discovery and ignores stale or unrelated capabilities', async () => {
  let calls = 0;
  const state = { selectedModel: 'fast', selectedModelInfo: { id: 'fast', images: false, expires: Date.now() - 1 } };
  const picker = modelPicker({ models: ['fast', 'large'] }, state, undefined, () => { calls++; return []; });
  assert.equal(picker.capabilities('fast'), undefined);
  state.selectedModelInfo = { id: 'other', images: false, expires: Date.now() + 1000 };
  assert.equal(picker.capabilities('other'), undefined);
  assert.equal(picker.capabilities('fast'), undefined);
  await picker.choose('large');
  assert.equal(picker.active(), 'large');
  assert.equal(picker.capabilities('large'), undefined);
  assert.equal(state.selectedModelInfo, undefined);
  assert.equal(calls, 0);
});
