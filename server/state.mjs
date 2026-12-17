import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// One process per bot. Commit the cursor and accepted work together before
// advancing Telegram's offset. Never replay an already-started render on crash.
export function openState(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, 'session.json');
  let data;
  try {
    data = JSON.parse(readFileSync(path, 'utf8'));
    if (data.version !== 1) throw new Error('Unknown state format');
    // After a week of inactivity Telegram can choose a new random update ID.
    if (Date.now() - data.updatedAt > 6 * 86400_000) data.offset = 0;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    data = { version: 1, offset: 0, history: [], queue: [], current: null };
  }
  function save() {
    writeFileSync(path + '.tmp', JSON.stringify(data), { mode: 0o600, flush: true });
    renameSync(path + '.tmp', path);
  }
  return { data, save };
}
