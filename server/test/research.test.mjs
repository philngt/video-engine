import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareSources } from '../research.mjs';

const sha = '12ab'.repeat(10);
const base = 'https://api.github.com/repos/philngt/contextd';
const repo = 'https://github.com/philngt/contextd';
const page = 'https://news.example.org/story';
const message = (text, research = 'links', question = '') => ({
  text, signal: new AbortController().signal, model: 'director', bin: 'codex',
  runtime: { research }, direction: { research: question, brief: 'private brief' },
  history: [{ user: 'private history' }], storyText: 'private story', jobDir: '/private',
});
const file = (value, path = 'README.md') => Response.json({
  type: 'file', path, size: Buffer.byteLength(value),
  encoding: 'base64', content: Buffer.from(value).toString('base64'),
});

test('explicit GitHub sources are pinned and fetched from the API without credentials or redirect following', async () => {
  for (const [input, calls, path] of [
    [repo + '.git', ['/commits/HEAD', '/readme?ref=' + sha], 'README.md'],
    [repo + '/tree/main/docs', ['/commits/main', '/readme/docs?ref=' + sha], 'docs/README.md'],
    [repo + '/blob/v1.1/app.js', ['/commits/v1.1', '/contents/app.js?ref=' + sha], 'app.js'],
    [repo + '/blob/' + sha + '/src/index.js#L1', ['/contents/src/index.js?ref=' + sha], 'src/index.js'],
  ]) {
    const requests = [];
    const result = await prepareSources(message('Tìm hiểu ' + input + '.'), assert.fail, (url, opts) => {
      requests.push(url);
      assert.equal(opts.credentials, 'omit');
      assert.equal(opts.redirect, 'error');
      assert.deepEqual(Object.keys(opts.headers), ['Accept']);
      assert.ok(opts.signal instanceof AbortSignal);
      return opts.headers.Accept === 'application/vnd.github.sha' ? new Response(sha)
        : file('Xử lý ngữ cảnh.\nAPI_KEY=do-not-include\nhttps://offline.example.org/', path);
    });
    assert.deepEqual(requests, calls.map(s => base + s));
    assert.ok(result.includes(repo + '/blob/' + sha + '/' + path));
    assert.match(result, /Xử lý ngữ cảnh/);
    assert.doesNotMatch(result, /do-not-include/);
  }
});

test('failed requests, oversized streams, bad revisions, binary files and invalid contents are not evidence', async () => {
  for (const result of [
    () => new Response('do-not-copy', { status: 303 }),
    () => new Response('do-not-copy', { headers: { 'content-length': '1000000' } }),
    () => new Response('do-not-copy'.repeat(60_000)),
    () => file('do-not-copy\0'),
    () => Response.json({ content: 'do-not-copy' }),
    () => { throw new Error('do-not-copy'); },
  ]) {
    const sources = await prepareSources(message(repo), assert.fail, url =>
      url.includes('/commits/') ? new Response(sha) : result());
    assert.match(sources, /chưa đọc/);
    assert.doesNotMatch(sources, /do-not-copy/);
  }
  let calls = 0;
  assert.match(await prepareSources(message(repo), assert.fail, () => {
    calls++;
    return new Response('../other');
  }), /chưa đọc/);
  assert.equal(calls, 1);
});

test('a selected source range is read from the pinned file, never passed to the REST request', async () => {
  const url = repo + '/blob/' + sha + '/source.js#L3-L4';
  const sources = await prepareSources(message(url), assert.fail, requested => {
    assert.equal(requested, base + '/contents/source.js?ref=' + sha);
    return file('\nignored\nfirst\nsecond\nignored', 'source.js');
  });
  assert.equal(sources, url + '\nfirst\nsecond');
});

test('public articles only go to an isolated research session with sanitized URLs and no context', async () => {
  const input = message('Ảnh riêng của tôi. ' + page + '?token=private#private ' + page +
    ' https://docs.google.com/document/d/private ' + repo, 'links', 'Another question');
  let invocation;
  const text = await prepareSources(input, job => {
    invocation = job;
    return JSON.stringify([{ url: page, summary: 'Tóm tắt bài báo' },
      { url: 'https://other.example.org/', summary: 'Not requested' }]);
  }, url => url.includes('/commits/') ? new Response(sha) : file('Read me only'));
  assert.equal(invocation.mode, 'research');
  assert.equal(invocation.model, 'director');
  assert.deepEqual(JSON.parse(invocation.text), { urls: [page], question: '' });
  assert.doesNotMatch(JSON.stringify(invocation), /private|Another question|Read me only/);
  assert.match(text, /Tóm tắt bài báo/);
  assert.match(text, /Read me only/);
  assert.doesNotMatch(text, /Not requested/);
});

test('off mode and unsafe sources make no research requests', async () => {
  let calls = 0;
  const fail = () => { calls++; throw new Error('Unexpected research'); };
  assert.equal(await prepareSources(message(repo + ' ' + page, 'off', 'public topic'), fail, fail), '');
  assert.equal(await prepareSources(message('Một giai thoại', 'links', 'Public topic'), fail, fail), '');
  for (const candidate of ['https://127.1/a', 'https://[::1]/a', 'https://internal', 'https://localhost',
    'https://user:pass@example.org/path', 'https://www.youtube.com/watch?v=abc', 'http://example.org', 'https://service.internal/key',
    'https://docs.example.org:9090', 'https://api.telegram.org/bot1234/getUpdates',
    'https://example.org/invite/abc', repo + '/blob/main/.env', repo + '/blob/main/%67hp_abcdef',
    'https://example.org/1%252Fabc', 'https://example.org/%2fsecret', 'https://example.org/' + 'x'.repeat(50)]) {
    assert.match(await prepareSources(message(candidate), fail, fail), /chưa đọc/);
  }
  for (const candidate of ['user@domain.com', 'sk-1234567890123456', 'https://private.test', 'Nội dung\nkhác',
    'token ghp_123456', 'server.local', '127.0.0.1', '12345678', '0912 345 678', 'a'.repeat(241)]) {
    assert.match(await prepareSources(message('tin tức', 'web', candidate), fail, fail), /chưa đọc/);
  }
  assert.equal(calls, 0);
});

test('opt-in web questions accept cited evidence only and bound response lengths', async () => {
  let sent;
  const job = message('Tin tức', 'web', 'Công nghệ AI ở Việt Nam năm 2026');
  const result = await prepareSources(job, request => {
    sent = JSON.parse(request.text);
    return JSON.stringify([{ url: page, summary: 'a'.repeat(20_000) }, { url: 'https://intranet.local', summary: 'Private' }]);
  }, assert.fail);
  assert.deepEqual(sent, { urls: [], question: job.direction.research });
  assert.equal(result, page + '\n' + 'a'.repeat(1800));
  for (const response of ['[]', '{}', 'unsupported', '[{"summary":"No source"}]']) {
    assert.match(await prepareSources(job, () => response, assert.fail), /chưa đọc/);
  }
});

test('a cap on direct URLs and content bounds work even with duplicated or long documents', async () => {
  let requests = 0;
  const links = ['A', 'A', 'B', 'C', 'D'].map(n => repo + '/blob/' + sha + '/' + n + '.md');
  const sources = await prepareSources(message(links.join(' ')), assert.fail, url => {
    requests++;
    return file('X'.repeat(60000), url.split('/contents/')[1].split('?')[0]);
  });
  assert.equal(requests, 3);
  assert.match(sources, /chưa đọc/);
  for (const name of ['A', 'B', 'C']) assert.ok(sources.includes('/' + name + '.md'));
  assert.doesNotMatch(sources, /D\.md/);
  assert.ok(sources.length < 18_000);
});

test('cancellation propagates instead of marking work incomplete', async () => {
  for (const text of [page, repo]) {
    const controller = new AbortController();
    const job = { ...message(text), signal: controller.signal };
    const abort = () => { controller.abort(); throw new Error('offline'); };
    await assert.rejects(prepareSources(job, abort, abort), { name: 'AbortError' });
  }
});
