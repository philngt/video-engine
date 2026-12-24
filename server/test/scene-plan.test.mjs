import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fallbackDirection, parseDirection } from '../profile.mjs';
import { resolveScenes } from '../scene-plan.mjs';

const all = { forma: true, bonedry: true, blender: true, three: true };
const scenes = [
  { shot: 'Bản đồ', mode: '2D', tools: [], reason: 'Nét đường cần rõ.' },
  { shot: 'Hai người trò chuyện', mode: '2.5D', tools: [], reason: 'Tách nền để đọc nét mặt.' },
  { shot: 'Trao bình', mode: '3D', tools: ['forma', 'bonedry', 'blender'], reason: 'Máy quay qua tay cầm.' },
];
const parse = (scenes, options) => parseDirection(JSON.stringify({ ...fallbackDirection(), scenes }), options);

test('each shot can have a different technique under one fixed style, reused on edits', () => {
  const previousDirection = parse(scenes, { profile: 'paper-cutout' });
  assert.equal(previousDirection.profile, 'paper-cutout');
  assert.deepEqual(previousDirection.scenes, scenes);
  assert.deepEqual(resolveScenes(previousDirection.scenes, all), scenes.map((s, i) =>
    ({ ...s, number: i + 1, omitted: [] })));
  const edit = { previousDirection, profile: 'paper-cutout' };
  assert.deepEqual(fallbackDirection(edit).scenes, scenes);
  assert.deepEqual(parse(undefined, edit).scenes, scenes);
  assert.deepEqual(parse([], edit).scenes, []);
  assert.deepEqual(parse(undefined).scenes, []);
  assert.deepEqual(resolveScenes(), []);
});

test('only affected shots fall back, without claiming a staged GLB pipeline in the SVG renderer', () => {
  const base = resolveScenes(scenes, all);
  for (const caps of [{}, { forma: true, bonedry: true }, { three: true },
    { forma: true, bonedry: true, three: true }, { blender: true }]) {
    const result = resolveScenes(scenes, caps);
    assert.deepEqual(result.slice(0, 2), base.slice(0, 2));
    const last = result[2];
    assert.deepEqual(last.tools, caps.blender ? ['blender'] : caps.three ? ['three'] : []);
    assert.equal(last.mode, caps.blender || caps.three ? '3D' : '2.5D');
    assert.equal(last.requestedMode, last.mode === '3D' ? undefined : '3D');
    // Omit both generators as well if there's no GLB renderer, even if installed.
    assert.deepEqual(last.omitted, caps.blender ? ['forma', 'bonedry'] : ['forma', 'bonedry', 'blender']);
  }
  const layer = [{ ...scenes[1], tools: ['forma', 'blender'] }];
  assert.deepEqual(resolveScenes(layer, all)[0].tools, ['forma', 'blender']);
  assert.deepEqual(resolveScenes(layer)[0].tools, []);
  assert.deepEqual(resolveScenes([{ ...scenes[2], tools: ['three'] }], all)[0].tools, ['three']);
  assert.deepEqual(resolveScenes([{ ...scenes[0], tools: ['blender'] }], all)[0].tools, []);
  assert.deepEqual(resolveScenes(scenes, { blender: true, bonedry: true })[2].tools, ['bonedry', 'blender']);
});

test('reject malformed scene plans and unrecognized tool requests', () => {
  const one = scenes[0];
  for (const value of [null, {}, [null], Array(65).fill(one), ...[
    { mode: '4D' }, { shot: '  ' }, { shot: 'a'.repeat(181) }, { reason: 'a'.repeat(201) },
    { tools: 'blender' }, { tools: ['exec'] }, { tools: ['forma','forma'] }, { command: 'x' },
    { reason: '\0' }, { reason: undefined },
  ].map(part => [{ ...one, ...part }])]) assert.throws(() => parse(value), /Invalid creative direction/);
});
