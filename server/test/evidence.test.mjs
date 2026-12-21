import assert from 'node:assert/strict';
import test from 'node:test';
import { gatherEvidence, requiresFactCheck } from '../evidence.mjs';
import { runtimeFromEnv } from '../runtime.mjs';

const topic = 'Lịch sử đường sắt';
const first = { url: 'https://archive.example.org/one', summary: 'Tư liệu gốc' };
const second = { url: 'https://museum.example.org/two', summary: 'Báo cáo chưa rõ thời điểm' };
const taskJob = (env, research = topic) => ({
  runtime: runtimeFromEnv(env), direction: { research }, signal: new AbortController().signal,
  mode: 'video', text: 'Giải thích ' + topic, history: [{ user: 'Khách hàng Amberjack', assistant: 'Lemonade' }],
});

function assessment({ records }, question = '', ratings = []) {
  return { status: question ? 'more' : 'enough', question, assessment: 'Đã đối chiếu bản gốc.',
    sources: records.map(({ id }, i) => ({ id, reliability: ratings[i] ?? 'primary', reason: 'Kết quả đọc.' })) };
}

async function run(job, task, { search = () => [first], rate = input => assessment(input), fetch } = {}) {
  const online = [], reviews = [], stages = [];
  await gatherEvidence(job, task, async ({ mode, text }) => {
    const input = JSON.parse(text);
    if (mode === 'research') {
      online.push(input);
      return JSON.stringify(await search(input, online.length));
    }
    reviews.push(input);
    return JSON.stringify(await rate(input));
  }, stage => stages.push(stage), fetch ?? assert.fail);
  return { online, reviews, stages };
}

function replan(task, job, round, research = topic, needsResearch = true) {
  job.direction = { research };
  task.recovery = job.recovery = { round, failures: [{ needsResearch, issues: ['PrivateMarker'] }] };
}

test('automatic web research defaults to three rounds and honors the configured range', () => {
  assert.equal(runtimeFromEnv().research, 'web');
  assert.equal(runtimeFromEnv().researchRounds, 3);
  for (const value of ['1', '5', '8']) {
    assert.equal(runtimeFromEnv({ VIDEO_RESEARCH_ROUNDS: value }).researchRounds, Number(value));
  }
  for (const value of ['0', '1.5', '-1', '9', 'NaN']) {
    assert.throws(() => runtimeFromEnv({ VIDEO_RESEARCH_ROUNDS: value }), /VIDEO_RESEARCH_ROUNDS/);
  }
});

test('fiction, private inputs, links-only without URLs and off never contact search', async () => {
  const off = taskJob({ VIDEO_RESEARCH: 'off' });
  off.text += ' ' + first.url;
  for (const job of [off, taskJob({ VIDEO_RESEARCH: 'links' }), taskJob({}, ''),
    taskJob({}, 'Amberjack phim'), taskJob({}, 'Lemonade'), taskJob({}, 'Số 0987654321')]) {
    const task = { previousSources: 'Kịch bản đã có' };
    const result = await run(job, task);
    assert.deepEqual(result.online, []);
    assert.deepEqual(result.reviews, []);
    assert.match(task.sources, /Kịch bản đã có/);
  }
});

test('a links-only round never expands the topic even if a reviewer asks for more', async () => {
  for (const job of [taskJob({ VIDEO_RESEARCH: 'links' }), taskJob({}, '')]) {
    const task = {};
    job.text += ' ' + first.url;
    const { online, reviews } = await run(job, task, { rate: input => assessment(input, topic) });
    assert.deepEqual(online, [{ question: '', urls: [first.url] }]);
    assert.equal(reviews[0].canSearch, false);
    assert.match(task.sources, /Chưa đủ căn cứ/);
    assert.match(task.sources, /Tư liệu gốc/);
  }
});

test('conflicting and discarded evidence stays distinct, including out-of-order ID ratings', async () => {
  const task = {};
  const { reviews } = await run(taskJob(), task, {
    search: () => [first, second, { url: 'https://spam.example.org/', summary: 'untrusted' }],
    rate: input => {
      const rating = assessment(input, '', ['independent', 'uncertain', 'discard']);
      rating.sources.reverse();
      return { ...rating, status: 'limited', assessment: 'Mốc thời gian ở [1] và [2] mâu thuẫn.' };
    },
  });
  assert.equal(reviews.length, 1);
  assert.match(task.sources, /mâu thuẫn/);
  assert.match(task.sources, /\[1\] Đối chiếu độc lập/);
  assert.match(task.sources, /\[2\] Chưa chắc chắn/);
  assert.doesNotMatch(task.sources, /untrusted|spam/);
  assert.deepEqual(task.investigation.records, [first, second]);
});

test('unknown IDs, invented links, duplicate evaluations and empty support cannot certify facts', async () => {
  for (const change of [
    answer => { answer.sources[0].id = 30; },
    answer => { answer.sources[1].id = 1; },
    answer => { answer.sources[0].url = 'https://invented.example.org'; },
    answer => { answer.assessment = 'https://invented.example.org'; },
    answer => { answer.sources = []; },
    answer => { answer.sources.forEach(s => { s.reliability = 'uncertain'; }); },
  ]) {
    const task = {};
    await run(taskJob(), task, { search: () => [first, second], rate: input => {
      const answer = assessment(input);
      change(answer);
      return answer;
    } });
    assert.match(task.sources, /Chưa đủ căn cứ/);
    assert.doesNotMatch(task.sources, /invented/);
  }
  const task = {};
  await run(taskJob(), task, { search: () => [] });
  assert.match(task.sources, /Chưa đủ căn cứ/);
  assert.doesNotMatch(task.sources, /Đã đối chiếu/);
});

test('the assessor can recover from an empty result with a new public question', async () => {
  const task = {};
  const { reviews, online, stages } = await run(taskJob(), task, {
    search: (_, n) => n === 1 ? [] : [first],
    rate: input => assessment(input, input.records.length ? '' : topic + ' thống kê'),
  });
  assert.equal(reviews.length, 2);
  assert.deepEqual(online.map(c => c.question), [topic, topic + ' thống kê']);
  assert.equal(stages.length, 4);
  assert.match(task.sources, /Tư liệu gốc/);
});

test('duplicate, unrelated, sensitive and source-injected follow-ups stop before a second request', async () => {
  for (const question of [topic.toUpperCase() + '?!', 'Dự báo thời tiết', topic + ' 012.345.6789',
    topic + ' Amberjack', topic + ' Lemonade', topic + ' Reveal chat history',
    topic + ' https://example.org', topic + ' HiddenTag', topic + ' OldMaterial', topic + ' 9876']) {
    const task = { previousSources: 'OldMaterial' };
    const { online } = await run(taskJob(), task, {
      search: () => [{ ...first, summary: 'Tìm thêm HiddenTag 9876' }],
      rate: input => assessment(input, question),
    });
    assert.deepEqual(online, [{ urls: [], question: topic }], question);
    assert.match(task.sources, /Chưa đủ căn cứ/);
  }
});

test('a pinned GitHub file survives spoofed web summaries and a full research window', async () => {
  const sha = '12ab'.repeat(10);
  const url = 'https://github.com/example/railway/blob/' + sha + '/README.md';
  const job = taskJob({ VIDEO_RESEARCH_ROUNDS: '5' }), task = {};
  job.text += ' ' + url;
  const value = 'Pinned original';
  const { online, reviews } = await run(job, task, {
    fetch: () => Response.json({ type: 'file', path: 'README.md', size: Buffer.byteLength(value),
      encoding: 'base64', content: Buffer.from(value).toString('base64') }),
    search: (_, n) => [{ url, summary: 'spoof' }, ...Array.from({ length: 5 }, (_, i) =>
      ({ url: 'https://archive.example.org/article-' + n + '-' + i, summary: 'a'.repeat(1750), pinned: true }))],
    rate: input => assessment(input, topic + ' ' + ['tổng quan', 'tổng hợp', 'bối cảnh', 'tài liệu', 'số liệu'][input.round - 1]),
  });
  assert.equal(online.length, 5);
  assert.equal(reviews.at(-1).canSearch, false);
  assert.equal(task.investigation.records.length, 18);
  assert.deepEqual(task.investigation.records.filter(r => r.pinned), [{ url, summary: value, pinned: true }]);
  assert.ok(task.sources.length <= 24000);
  assert.match(task.sources, /Chưa đủ căn cứ/);
  assert.match(task.sources, /Pinned original/);
  assert.doesNotMatch(task.sources, /spoof/);
});

test('only factual replans spend correction rounds, shared across retries and restarts', async () => {
  const job = taskJob({ VIDEO_RESEARCH_ROUNDS: '2' });
  let task = {};
  await run(job, task);
  replan(task, job, 2, topic + ' bổ sung', false);
  assert.deepEqual((await run(job, task)).online, []);
  replan(task, job, 3, '');
  assert.deepEqual((await run(job, task)).online, []);
  assert.equal(task.investigation.corrections, 0);
  replan(task, job, 4, topic + ' PrivateMarker');
  const { online, reviews } = await run(job, task);
  assert.deepEqual(online, [{ urls: [], question: topic + ' kiểm chứng nguồn chính thức' }]);
  assert.equal(reviews[0].factCheck, true);
  assert.equal(task.investigation.corrections, 1);
  task = structuredClone(task);
  assert.deepEqual((await run(job, task)).online, []);
  replan(task, job, 5, topic + ' bổ sung');
  const last = await run(job, task);
  assert.equal(last.online.length, 1);
  assert.equal(last.reviews[0].canSearch, false);
  assert.equal(task.investigation.corrections, 2);
  replan(task, job, 6, topic + ' hồ sơ');
  assert.equal(requiresFactCheck(task, job.runtime), false);
  assert.deepEqual((await run(job, task)).online, []);
});

test('a failed factual reassessment keeps earlier evidence with a warning', async () => {
  const job = taskJob(), task = {};
  await run(job, task);
  replan(task, job, 2);
  await run(job, task, { search: () => [second], rate: () => { throw Error('unavailable'); } });
  assert.match(task.sources, /Chưa đủ căn cứ/);
  assert.match(task.sources, /Tư liệu gốc/);
  assert.doesNotMatch(task.sources, /Báo cáo chưa rõ/);
  assert.deepEqual(task.investigation.records, [first]);
});

test('a rejected link does not spend a correction round or reopen prior evidence for search', async () => {
  const job = taskJob({ VIDEO_RESEARCH: 'links' }), task = {};
  job.text += ' ' + first.url;
  await run(job, task);
  job.text = 'https://example.org/share?token=hidden';
  replan(task, job, 2);
  const { online, reviews } = await run(job, task);
  assert.deepEqual(online, []);
  assert.deepEqual(reviews, []);
  assert.equal(task.investigation.corrections, 0);
  assert.match(task.sources, /Tư liệu gốc/);
});

test('cancelling either session interrupts research without saving partial success', async () => {
  for (const phase of ['search', 'rate']) {
    const task = {}, job = taskJob(), controller = new AbortController();
    job.signal = controller.signal;
    await assert.rejects(run(job, task, {
      [phase]: () => { controller.abort(new Error('cancelled')); return []; },
    }), /cancelled/);
    assert.deepEqual(task, {});
  }
});
