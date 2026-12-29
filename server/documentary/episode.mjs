// Shared finishing path. Chapter names remain editorial boundaries even though
// rendering and review can operate on many independently cached smaller units.
import { join } from 'node:path';
import { masterEpisode } from './mix.mjs';
import { packageEpisode } from './channel.mjs';
import { indexEvidence, evidenceReport } from './claims.mjs';
import { hash, loadJSON, saveJSON } from './media.mjs';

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

export async function finishEpisode({ dir, inputs, episode, channel, signal, strategy, ...settings }) {
  const index = indexEvidence(inputs,episode.sourceRecords);
  const mix = await masterEpisode({ dir, inputs:index.inputs, signal, previewMaxBytes:channel.preview.maxBytes, ...settings,
    language:channel.language, font:channel.font, disclosureStyle:channel.disclosureStyle,
    evidenceSources:index.sources,
    asrModel: process.env.VIDEO_ASR_MODEL_DIR || undefined });
  const chapters = chaptersFromParts(mix.chapters, inputs);
  const { duration, master, preview } = mix;
  if (strategy) {
    const { assertDuration } = await import('../strategy/index.mjs');
    assertDuration(duration,strategy);
  }
  const { publicIndex, audit } = evidenceReport(index,mix.chapters);
  const release = { ...episode, evidence:publicIndex };
  delete release.sourceRecords;
  await saveJSON(join(dir,'evidence.json'),audit);
  if (episode.shortChapters?.length && !episode.shorts?.length) {
    release.shorts = [...new Set(episode.shortChapters)].map(index => {
      const { title, start, end } = chapters[index];
      return { title, start, end: Math.min(end, start + 45) };
    });
  }
  if (strategy && strategy.origins['growth.maxShorts'] !== 'default') {
    const limit = strategy.groups.growth.maxShorts;
    if (release.shorts) release.shorts = release.shorts.slice(0,limit);
    if (release.shortChapters) release.shortChapters = release.shortChapters.slice(0,limit);
  }
  const files = await packageEpisode({ dir, channel, episode: release, duration, master, chapters, signal,
    strategyHash:strategy ? hash(strategy) : undefined });
  if (strategy) await saveJSON(join(dir,'strategy.json'),{...strategy,releaseHash:hash(await loadJSON(files.metadata))});
  await saveJSON(join(dir, 'timeline.json'), { id:episode.id, title:episode.title, chapters, duration, evidence:publicIndex });
  return { master, preview, duration, chapters, ...files };
}
