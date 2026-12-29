import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, mkdir, writeFile, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { monitorJob, jobSize } from '../budget.mjs';

test('total time survives restart, agent budget spans plans, retained data includes earlier directories',async t=>{
  const dataDir=await mkdtemp(join(tmpdir(),'ve-usage-'));
  t.after(()=>rm(dataDir,{recursive:true,force:true}));
  const cfg = {dataDir,videoTotalMinutes:1,videoAgentCalls:2,videoJobMiB:1};
  const old = monitorJob(cfg,{startedAt:Date.now()-60001});
  assert.equal(old.signal.reason.code,'VIDEO_BUDGET');
  old.close();
  const job = {};
  for(const folder of ['film-one123','film-two456']) {
    await mkdir(join(dataDir,folder));
    await writeFile(join(dataDir,folder,'file'),Buffer.alloc(600000));
  }
  await symlink(dataDir,join(dataDir,'film-one123','ignore'));
  const first=monitorJob(cfg,job);
  first.attach('film-one123');
  await first.agent(()=>true)();
  await first.beforeUpload();
  first.close();
  assert.equal(job.usage.peakBytes,600000);
  const next=monitorJob(cfg,structuredClone(job));
  next.attach('film-two456');
  await assert.rejects(next.beforeUpload(),/dung lượng/);
  next.close();
  const limit=monitorJob(cfg,job);
  const invoke=limit.agent(()=>true);
  await invoke();
  await assert.rejects(invoke(),/lượt gọi/);
  limit.close();
  assert.equal(job.usage.plans,2);
  const capped=monitorJob({...cfg,videoMaxPlans:2},job);
  assert.equal(capped.signal.reason.code,'VIDEO_BUDGET');
  capped.close();
  const manual=monitorJob(cfg,{recovery:{round:4}});
  assert.equal(manual.signal.aborted,false);
  manual.close();
  await assert.rejects(jobSize(dataDir,['../invalid']),/workspace/);
});
