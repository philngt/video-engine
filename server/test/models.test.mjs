import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { discoverModels, listModels } from '../models.mjs';

const posix = { skip: process.platform === 'win32', timeout: 6000 };
async function fake(t, behavior) {
  const root = await mkdtemp(join(tmpdir(), 'model-list-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const bin = join(root, 'fake codex.mjs');
  const pid = join(root, 'pid');
  await writeFile(bin, `#!${process.execPath}
import assert from 'node:assert/strict';
import { createInterface } from 'node:readline';
import { writeFileSync } from 'node:fs';
assert.deepEqual(process.argv.slice(2), ['app-server', '--listen', 'stdio://']);
const mode = ${JSON.stringify(behavior)};
let phase = 0;
const send = data => console.log(JSON.stringify(data));
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line);
  if (phase === 0) {
    assert.equal(method, 'initialize');
    assert.ok(params.clientInfo.name);
    phase++;
    send({ id, result: { userAgent: 'mock' } });
  } else if (phase === 1) {
    assert.equal(method, 'initialized');
    phase++;
  } else {
    assert.equal(method, 'model/list');
    assert.equal(params.includeHidden, false);
    assert.equal(params.modelProvider, 'openai');
    if (mode === 'wait') writeFileSync(${JSON.stringify(pid)}, String(process.pid));
    else if (mode === 'error') send({id, error:{message:'internal details'}});
    else if (mode === 'invalid') console.log('malformed');
    else if (mode === 'huge') process.stdout.write('x'.repeat(1024*1024+1));
    else if (mode === 'loop') send({id,result:{data:[],nextCursor:'same'}});
    else if (phase === 2) {
      assert.equal(params.cursor, undefined);
      send({method:'other/notification'});
      send({id, result: { data: [
        {id:'one', model:'model-a',inputModalities:['text','image'],
          supportedReasoningEfforts:[{reasoningEffort:'low', description:'omit this'}, {reasoningEffort:'high'}, 'high', null, '--bad']},
        {model:'hidden', hidden:true}, {model:'image',inputModalities:['image']},
        {model:'--bad'}, {model:'two words'}, {id:'old-format'},
      ], nextCursor: 'page2' }});
      phase++;
    } else {
      assert.equal(params.cursor, 'page2');
      send({id, result:{data:[{model:'model-a'}, {model:'model-b', inputModalities:['text'], supportedReasoningEfforts:[]}], nextCursor:null}});
    }
  }
}`, { mode: 0o700 });
  return { bin, pid };
}

test('Codex model picker reads all pages and keeps distinct visible text slugs only', posix, async t => {
  const { bin } = await fake(t, 'ok');
  assert.deepEqual(await listModels(bin), ['model-a', 'old-format', 'model-b']);
});

test('model discovery retains image and effort metadata through duplicate pages and older records', posix, async t => {
  const { bin } = await fake(t, 'ok');
  assert.deepEqual(await discoverModels(bin), [
    { id: 'model-a', images: true, efforts: ['low', 'high'] },
    { id: 'old-format' },
    { id: 'model-b', images: false, efforts: [] },
  ]);
});

test('discovery rejects RPC failures, malformed data, repeated cursors and oversized replies', posix, async t => {
  for (const mode of ['error', 'invalid', 'loop', 'huge']) {
    const { bin } = await fake(t, mode);
    await assert.rejects(listModels(bin), { message: 'Codex model list unavailable' });
  }
});

test('cancelling discovery terminates the app-server process', posix, async t => {
  const { bin, pid } = await fake(t, 'wait');
  const controller = new AbortController();
  const result = assert.rejects(listModels(bin, controller.signal), { name: 'AbortError' });
  const child = Number(await t.waitFor(() => readFile(pid, 'utf8')));
  controller.abort();
  await result;
  await t.waitFor(() => assert.throws(() => process.kill(child, 0), { code: 'ESRCH' }));
});
