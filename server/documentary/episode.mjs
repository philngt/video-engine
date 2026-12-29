// Shared finishing path. Chapter names remain editorial boundaries even though
// rendering and review can operate on many independently cached smaller units.
import { join } from 'node:path';
import { masterEpisode } from './mix.mjs';
import { packageEpisode } from './channel.mjs';
import { saveJSON } from './media.mjs';

export function chaptersFromParts(parts, inputs) {
  const chapters = [];
  for (const [i, part] of parts.entries()) {
    const { chapter, id, asset } = inputs[i];
    if (i === 0 || chapter !== inputs[i-1].chapter) {
      chapters.push({ title: part.title, start: part.start, shots: [] });
    }
    const current = chapters.at(-1);
    current.end = part.end;
    current.shots.push(...(part.shots.length ? part.shots :
      [{ id, start: part.start, end: part.end, ...(asset ? { asset } : {}) }]));
  }
  return chapters;
}

export async function finishEpisode({ dir, inputs, episode, channel, signal, ...settings }) {
  const mix = await masterEpisode({ dir, inputs, signal, previewMaxBytes:channel.preview.maxBytes, ...settings,
    asrModel: process.env.VIDEO_ASR_MODEL_DIR || undefined });
  const chapters = chaptersFromParts(mix.chapters, inputs);
  const { duration, master, preview } = mix;
  const release = { ...episode };
  if (episode.shortChapters?.length && !episode.shorts?.length) {
    release.shorts = [...new Set(episode.shortChapters)].map(index => {
      const { title, start, end } = chapters[index];
      return { title, start, end: Math.min(end, start + 45) };
    });
  }
  const files = await packageEpisode({ dir, channel, episode: release, duration, master, chapters, signal });
  await saveJSON(join(dir, 'timeline.json'), { id:episode.id, title:episode.title, chapters, duration });
  return { master, preview, duration, chapters, ...files };
}
