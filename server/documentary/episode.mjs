// Shared finishing path. Chapter names remain editorial boundaries even though
// rendering and review can operate on many independently cached smaller units.
import { join, basename } from 'node:path';
import { mkdir, mkdtemp, readdir, rename, rm } from 'node:fs/promises';
import { masterEpisode } from './mix.mjs';
import { packageEpisode } from './channel.mjs';
import { indexEvidence, evidenceReport, auditPublication } from './claims.mjs';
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

// A rejected candidate cannot replace an earlier master while leaving
// its metadata behind. Publish the manifest last, after all checks pass.
export async function finishEpisode({dir,...options}) {
  await mkdir(dir,{recursive:true});
  const work = await mkdtemp(join(dir,'.candidate-'));
  const move = file => join(dir,basename(file));
  try {
    const result = await candidate({dir:work,...options});
    const names = await readdir(work);
    options.signal?.throwIfAborted();
    const previous = await loadJSON(join(dir,'youtube.json')).catch(()=>null);
    for (const name of names) if (name !== 'youtube.json') await rename(join(work,name),join(dir,name));
    for (const key of ['thumbnails','shorts']) {
      for (const entry of Array.isArray(previous?.[key]) ? previous[key] : []) {
        if (/^(?:short-\d{2}\.mp4|thumbnail-(?:left|bottom)\.jpg)$/.test(entry?.file) &&
            !names.includes(entry.file)) await rm(join(dir,entry.file),{force:true});
      }
    }
    for (const name of ['captions.srt','transcript.json','strategy.json','comprehension.json','mix-rejection.json','picture-qa.json','picture-rejection.json']) {
      if (!names.includes(name)) await rm(join(dir,name),{force:true});
    }
    await rename(result.metadata,move(result.metadata));
    return {...result,master:move(result.master),preview:move(result.preview),metadata:move(result.metadata),
      description:move(result.description),thumbnails:result.thumbnails.map(move),shorts:result.shorts.map(move)};
  } catch (err) {
    await rename(join(work,'mix-rejection.json'),join(dir,'mix-rejection.json')).catch(()=>{});
    throw err;
  } finally {
    await rm(work,{recursive:true,force:true});
  }
}

async function candidate({ dir, inputs, episode, channel, signal, strategy, checkPicture, ...settings }) {
  const index = indexEvidence(inputs,episode.sourceRecords);
  const mix = await masterEpisode({ dir, inputs:index.inputs, signal, previewMaxBytes:channel.preview.maxBytes, ...settings,
    language:channel.language, font:channel.font, disclosureStyle:channel.disclosureStyle,
    evidenceSources:index.sources,
    asrModel: process.env.VIDEO_ASR_MODEL_DIR || undefined });
  const chapters = chaptersFromParts(mix.chapters, inputs);
  const { duration, master, preview } = mix;
  if (checkPicture) await checkPicture({master,chapters});
  if (strategy) {
    const { assertDuration } = await import('../strategy/index.mjs');
    assertDuration(duration,strategy);
  }
  const { publicIndex, audit } = evidenceReport(index,mix.chapters);
  const release = { ...episode, evidence:publicIndex };
  delete release.sourceRecords;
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
  audit.publication = auditPublication({...release,chapters},index.inputs,{language:channel.language,parts:mix.chapters});
  let comprehension;
  if (strategy) {
    const { audienceReport, requireClarity } = await import('./comprehension.mjs');
    comprehension = audienceReport({...release,chapters},index.inputs,
      {mode:'release',snapshot:strategy,parts:mix.chapters,language:channel.language});
    requireClarity(comprehension);
  }
  await saveJSON(join(dir,'evidence.json'),audit);
  const files = await packageEpisode({ dir, channel, episode: release, duration, master, chapters, signal,
    speech:mix.qa.speech, strategyHash:strategy ? hash(strategy) : undefined });
  if (strategy) {
    const releaseHash=hash(await loadJSON(files.metadata));
    await saveJSON(join(dir,'strategy.json'),{...strategy,releaseHash});
    await saveJSON(join(dir,'comprehension.json'),{...comprehension,releaseHash});
  }
  await saveJSON(join(dir, 'timeline.json'), { id:episode.id, title:episode.title, chapters, duration, evidence:publicIndex });
  return { master, preview, duration, chapters, ...files };
}
