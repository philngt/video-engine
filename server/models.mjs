import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { childEnv } from './agent.mjs';
import metadata from './package.json' with { type: 'json' };
import { validModel } from './config.mjs';

// Short-lived, local JSON-RPC connection. No thread or model turn is created.
export async function listModels(bin, signal) {
  const timeout = AbortSignal.timeout(7000);
  const stop = signal ? AbortSignal.any([signal, timeout]) : timeout;
  stop.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(bin, ['app-server', '--listen', 'stdio://'], {
      cwd: tmpdir(), env: childEnv(), windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
    });
    const models = new Set();
    const seen = new Set();
    let pending = '', bytes = 0, id = 1, done = false;

    function finish(error) {
      if (done) return;
      done = true;
      stop.removeEventListener('abort', abort);
      child.stdin.destroy();
      child.kill('SIGKILL');
      if (error) reject(error);
      else resolve([...models]);
    }
    const abort = () => finish(stop.reason);
    const fail = () => finish(new Error('Codex model list unavailable'));
    const send = msg => child.stdin.write(JSON.stringify(msg) + '\n');

    function receive(msg) {
      if (msg.id !== id || msg.method) return; // Ignore unsolicited notifications.
      if (msg.error || !msg.result) return fail();
      let cursor;
      if (id === 1) {
        send({ method: 'initialized', params: {} });
      } else {
        if (!Array.isArray(msg.result.data)) return fail();
        for (const entry of msg.result.data) {
          const slug = entry?.model ?? entry?.id;
          const inputs = entry?.inputModalities;
          if (entry?.hidden || typeof slug !== 'string' || !validModel(slug)) continue;
          if (inputs != null && (!Array.isArray(inputs) || !inputs.includes('text'))) continue;
          models.add(slug);
        }
        cursor = msg.result.nextCursor;
        if (!cursor) return finish();
        if (typeof cursor !== 'string' || seen.has(cursor) || seen.size >= 9) return fail();
        seen.add(cursor);
      }
      send({ id: ++id, method: 'model/list',
        params: { modelProvider: 'openai', includeHidden: false, limit: 50, cursor } });
    }

    child.on('error', fail).once('close', fail);
    child.stdin.on('error', fail);
    child.stdout.on('error', fail).setEncoding('utf8').on('data', chunk => {
      if (done) return;
      bytes += Buffer.byteLength(chunk);
      if (bytes > 1024 * 1024) return fail();
      const lines = (pending + chunk).split('\n');
      pending = lines.pop();
      try {
        for (const line of lines) {
          if (done) return;
          if (line.trim()) receive(JSON.parse(line));
        }
      } catch { fail(); }
    });
    stop.addEventListener('abort', abort, { once: true });
    send({ id, method: 'initialize', params: {
      clientInfo: { name: 'video_engine_telegram', title: 'Video Engine', version: metadata.version },
    } });
  });
}
