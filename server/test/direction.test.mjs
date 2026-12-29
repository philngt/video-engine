import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { allowStill, chooseProfile, fallbackDirection, parseDirection, parseSelection,
  profileBrief, profileId, profileMode, selectionInput, selectionSchema, videoProfile } from '../profile.mjs';

const plan = {
  profile: 'custom', format: 'typography', style: '3D type and 2D ink',
  artDirection: 'Dry ink settles into sculpted words.', camera: 'Follow the ink.',
  acting: 'Slow down on the final word.', characterDesign: 'No people.',
  review: 'Check every letter and the reading time.', brief: 'Show the word changing meaning.',
  referenceSummary: 'A bell on blue paper.', narration: 'auto', motion: 'auto', effort: 'high',
  research: 'history of movable type', assets: ['dry ink texture'], specialists: ['type designer'], cast: [], scenes: [],
};
const parse = (values, options) => parseDirection(JSON.stringify({ ...plan, ...values }), options);

test('the selector sees relevant job data and capabilities, never the process configuration', () => {
  const options = { targetMode: 'video', text: '--silent Make the ink red', history: [], hasImage: true,
    profile: 'custom', storyProfile: 'custom', storyText: 'A long script', previousDirection: plan,
    previousBrief: 'Ink', capabilities: { research: 'web', imageGeneration: true } };
  const input = selectionInput({ ...options, bin: 'private', jobDir: 'private', runtime: { secret: 'private' } });
  const { text, ...other } = options;
  assert.deepEqual(input, { ...other, request: text, switches: { silent: true, still: false },
    editorial: input.editorial, choices: input.choices, fallbackStyle: 'slice-of-life' });
  assert.match(input.editorial.staging, /nét chữ/);
  assert.equal(input.editorial.speech, undefined);
  assert.deepEqual(Object.keys(input.choices), selectionSchema.properties.profile.enum);
  assert.deepEqual([...selectionSchema.required].sort(), Object.keys(plan).sort());
  assert.equal(selectionSchema.additionalProperties, false);
});

test('a custom hybrid direction survives storage and renders only its visual fields', () => {
  assert.deepEqual(parse({}, { hasImage: true }), plan);
  const direction = parse({});
  assert.equal(direction.referenceSummary, '');
  assert.equal(profileMode(direction.profile), 'custom');
  assert.equal(profileId(direction.profile), 'custom');
  const { visual } = videoProfile('Letters', 'custom', JSON.parse(JSON.stringify(direction)));
  assert.equal(visual.characterStyle, 'custom');
  for (const key of ['style', 'artDirection', 'camera', 'acting', 'characterDesign', 'review']) {
    assert.equal(visual[key], plan[key]);
  }
  for (const key of ['research', 'assets', 'specialists', 'effort']) assert.ok(!(key in visual));
  assert.equal(parseSelection('{"profile":"custom"}'), 'custom');
  const data = {};
  chooseProfile(data, 'custom');
  assert.equal(data.selectedProfile, 'custom');
  assert.ok(chooseProfile(data, '').markup.keyboard.flat().some(button => button.text === '/profile custom'));
  assert.deepEqual(profileBrief('--profile custom Ink'), { profile: 'custom', text: 'Ink' });
});

test('the cast is bounded and independent of the fixed visual profile', () => {
  const cast = ['An đội mũ, quỳ rót nước.', 'Mèo tam thể đeo vòng xanh, cúi đầu uống.'];
  assert.equal(selectionSchema.properties.cast.maxItems, 8);
  assert.deepEqual(parse({ cast: cast.map(role => ' ' + role + ' ') }, { profile: 'editorial' }).cast, cast);
  const full = Array.from({ length: 8 }, (_, i) => i + 'x'.repeat(399));
  assert.deepEqual(parse({ cast: full }).cast, full);
  for (const bad of [null, 'An', [{}], ['  '], ['An\0'], ['x'.repeat(401)], [...full, 'Mai'],
    ['An', ' An '], ['Mèo đen', 'MÈO   đen'.normalize('NFD')]]) {
    assert.throws(() => parse({ cast: bad }), /Invalid creative direction/);
  }
});

test('linked edits inherit absent cast decisions and explicit user changes can replace them', () => {
  const cast = ['An đeo kính, đứng lên.'];
  const edit = { text: 'Chỉnh nhạc', previousDirection: { ...plan, cast } };
  assert.deepEqual(parse({ cast: undefined }).cast, []);
  assert.deepEqual(parse({ cast: undefined }, edit).cast, cast);
  assert.deepEqual(parseDirection('{"profile":"editorial"}', edit).cast, cast);
  assert.deepEqual(fallbackDirection(edit).cast, cast);
  assert.deepEqual(parse({ cast: [] }, { ...edit, text: 'Bỏ toàn bộ nhân vật' }).cast, []);
  assert.deepEqual(parse({ cast: ['Mai cầm ô'] }, { ...edit, text: 'Thay An bằng Mai' }).cast, ['Mai cầm ô']);
  assert.deepEqual(fallbackDirection({ text: '--silent Nhân vật chính: An\nNhân vật: Mèo' }).cast, ['An', 'Mèo']);
  assert.deepEqual(fallbackDirection({ text: 'Cast: Narrator only\n> Nhân vật: An',
    history: [{ user: 'Cast: An' }] }).cast, []);
});

test('a fixed profile and explicit switches win over a conflicting plan', () => {
  const d = parse({ narration: 'required', motion: 'animated' },
    { profile: 'editorial', text: '--still --silent Bản tin' });
  assert.equal(d.profile, 'editorial');
  assert.equal(d.artDirection, videoProfile('', 'editorial').visual.artDirection);
  assert.equal(d.motion, 'still');
  assert.equal(d.narration, 'silent');
  assert.equal(videoProfile('--silent A', 'custom', { ...plan, narration: 'required' }).requireNarration, false);
  assert.equal(allowStill('--still A', { motion: 'animated' }), true);
  const matching = parse({ profile: 'editorial' }, { profile: 'editorial' });
  assert.equal(matching.style, plan.style);
});

test('legacy decisions and a failed planner preserve edits without requesting work again', () => {
  const d = parseDirection('{"profile":"cinematic"}');
  assert.deepEqual(d, fallbackDirection({ profile: 'cinematic' }));
  assert.equal(d.format, 'narrative');
  assert.equal(d.style, '2.5D');
  const edit = { previousBrief: '--silent --still Ink', previousDirection: plan, text: 'Đổi màu chữ' };
  for (const result of [parse({}, edit), fallbackDirection(edit)]) {
    assert.equal(result.narration, 'silent');
    assert.equal(result.motion, 'still');
    assert.equal(result.style, plan.style);
  }
  const fallback = fallbackDirection(edit);
  assert.deepEqual([fallback.research, fallback.assets, fallback.specialists], ['', [], []]);
  const changed = fallbackDirection({ ...edit, text: 'Thêm giọng đọc và tạo chuyển động' });
  assert.equal(changed.narration, 'required');
  assert.equal(changed.motion, 'animated');
  const fresh = fallbackDirection({ history: [{ user: edit.previousBrief }] });
  assert.equal(fresh.narration, 'auto');
  assert.equal(fresh.motion, 'auto');
});

test('natural instructions work in the printer eval and independently of language via planning', async () => {
  const file = await readFile(new URL('../../evals/direction.md', import.meta.url), 'utf8');
  const printer = file.split('\n').find(line => line.startsWith('> ') && line.includes('máy in'));
  assert.ok(printer);
  for (const brief of [printer.slice(2), 'Làm phim không lời về mèo', 'No narration. Keep the music.',
    'Không cần thuyết minh, giữ tiếng động.', 'Không tiếng.'.normalize('NFD')]) {
    assert.equal(videoProfile(brief).requireNarration, false, brief);
  }
  for (const text of ['Giữ một ảnh tĩnh suốt phim.', 'Chỉ dùng 1 hình tĩnh, thêm lời kể.', 'A still image.']) {
    assert.equal(allowStill(text), true, text);
  }
  const text = 'ナレーションなしの静止画で';
  const d = parse({ narration: 'silent', motion: 'still' }, { text });
  assert.equal(videoProfile(text, 'custom', d).requireNarration, false);
  assert.ok(allowStill(text, d));
});

test('quoted, embedded and indirect phrases do not opt out of delivery checks', () => {
  for (const text of ['He said “--silent --still”', 'Dòng chữ "Không lời, ảnh tĩnh."',
    'Kể lại bài viết\n> Không lời. Không chuyển động.', 'Tạo cảnh ghi «no narration, still image»',
    'Narrate the sign: `--silent --still`', 'Một bản nhạc không lời, thêm lời kể', 'Máy quay đứng yên']) {
    assert.ok(videoProfile(text).requireNarration, text);
    assert.equal(allowStill(text), false, text);
  }
  const d = parse({ narration: 'silent', motion: 'still' }, { text: 'He said “--silent --still”' });
  assert.equal(d.motion, 'auto');
  assert.equal(d.narration, 'auto');
});

test('invalid or unbounded model output is rejected, not treated as configuration', () => {
  for (const values of [{ profile: 'auto' }, { profile: '__proto__' }, { format: 'unknown' },
    { narration: false }, { motion: 'optional' }, { effort: 'shell' }, { bin: 'command' },
    { assets: Array(5).fill('art') }, { specialists: Array(4).fill('role') }, { assets: [''] },
    { assets: [{ url: 'file' }] }, { research: 'x'.repeat(241) }, { brief: null },
    { camera: 'hidden\0value' }, { review: undefined }, { review: undefined, tool: true }]) {
    assert.throws(() => parse(values), /Invalid creative direction/);
  }
  assert.throws(() => parseDirection('{"profile":"custom","tools":[]}'));
  assert.throws(() => parseDirection('null'));
});
