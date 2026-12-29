import { lstat, opendir } from 'node:fs/promises';
import { join } from 'node:path';

// Logical bytes including files from earlier attempts retained on disk.
// Never count through links or descend into a symlinked job directory.
export async function jobSize(root, folders, limit = Infinity) {
  let bytes = 0;
  async function count(path) {
    const info = await lstat(path).catch(err => {
      if (err.code !== 'ENOENT') throw err;
    });
    if (info?.isFile()) bytes += info.size;
    if (!info?.isDirectory()) return;
    const dir = await opendir(path).catch(err => {
      if (err.code !== 'ENOENT') throw err;
    });
    if (!dir) return;
    for await (const entry of dir) {
      if (bytes > limit) break;
      if (!entry.isSymbolicLink()) await count(join(path,entry.name));
    }
  }
  for (const name of new Set(folders)) {
    if (!/^film-[a-z0-9]{6}$/i.test(name)) throw Error('Invalid workspace');
    await count(join(root,name));
    if (bytes > limit) break;
  }
  return bytes;
}

// Keep only counters and host-created folder names across automatic retries.
// Explicit /retry creates a new job and therefore a fresh budget.
export function monitorJob(config, task, save = () => {}) {
  const state = task.usage ??= { since:task.startedAt ?? Date.now(), calls:0, folders:[], peakBytes:0 };
  state.plans = (state.plans ?? 0) + 1;
  const until = state.since + (config.videoTotalMinutes ?? 180) * 60000;
  const bytes = (config.videoJobMiB ?? 8192) * 1048576;
  const maxCalls = config.videoAgentCalls ?? 200;
  const stop = new AbortController();
  function fail(reason) {
    if (!stop.signal.aborted) stop.abort(Object.assign(Error(reason),{code:'VIDEO_BUDGET'}));
  }
  if (state.plans > (config.videoMaxPlans ?? 3)) fail('Đã hết số phương án cho phim.');
  const remaining = until - Date.now();
  const timeLimit = () => fail('Đã hết tổng thời gian dựng phim.');
  if (remaining <= 0) timeLimit();
  const timeout = setTimeout(timeLimit, Math.max(0,remaining));
  timeout.unref();
  let pending;
  function measure() {
    return pending ??= jobSize(config.dataDir,state.folders,bytes).then(n => {
      state.peakBytes = Math.max(state.peakBytes,n);
      if (n > bytes) fail('Vượt giới hạn dung lượng dự án.');
    }).catch(()=>fail('Không đo được dung lượng dự án.')).finally(()=>{ pending = null; });
  }
  const interval = setInterval(measure,5000);
  interval.unref();
  return {
    signal:stop.signal,
    attach(folder) { state.folders.push(folder); save(); },
    agent(run) {
      return async request => {
        if (Date.now() >= until) timeLimit();
        if (state.calls >= maxCalls) fail('Đã hết số lượt gọi agent cho phim.');
        stop.signal.throwIfAborted();
        state.calls++;
        save();
        return run(request);
      };
    },
    async beforeUpload() {
      if (pending) await pending;
      await measure();
      if (Date.now() >= until) timeLimit();
      stop.signal.throwIfAborted();
    },
    close() {
      clearInterval(interval);
      clearTimeout(timeout);
      state.elapsedMs = Math.max(0,Date.now()-state.since);
    },
  };
}
