import { copyFile, cp, link, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { produceVideo, prepareRenderers, ReplanRequired } from '../production.mjs';
import { videoProfile } from '../profile.mjs';
import { loadChannel } from './channel.mjs';
import { digest, editorialContext, hash, loadJSON, saveJSON } from './media.mjs';
import { finishEpisode } from './episode.mjs';
import { parseOutline } from './outline.mjs';

// Only the host can write the plan and the reviewed cut cache. The artist
// sees a different writable child workspace for each part, never a sibling.
async function plan(job, options, channel, narrated) {
  const { previous, resume, agent } = options;
  const prior = previous && await loadJSON(join(previous,'outline.json')).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  const validation = { narrated, sources:job.sources };
  if (resume && prior) {
    try { return parseOutline(JSON.stringify(prior), validation); }
    catch { /* new evidence, re-plan */ }
  }
  const {bin,model,runtime,signal,text,storyText,direction,sources,advice,history,referenceSummary} = job;
  const request = { request:text, storyText, history, sources, advice, referenceSummary,
    channel, direction, narrated, editorial:options.owner ? await editorialContext(channel.name) : {},
    previous:prior, feedback:job.recovery?.failures?.at(-1)?.issues };
  for (let i=0; i<2; i++) {
    const raw = await agent({mode:'episode', bin, model, runtime, signal, effort:direction.effort,
      text:JSON.stringify(request)});
    signal.throwIfAborted();
    try { return parseOutline(raw,validation); }
    catch { request.retryHint = 'Trả đúng schema. Mỗi đoạn 1–42 giây, sources chỉ dùng URL trong danh sách. Kiểm tra narrated và chỉ số chương.'; }
  }
  throw Object.assign(Error('Invalid episode outline'),{code:'VIDEO_PLAN'});
}

async function reuse(previous, cache, key, signal) {
  if (!previous) return;
  const dir = join(previous,'.cuts');
  try {
    const metadata = await loadJSON(join(dir,key+'.json'),65536);
    if (metadata.key !== key) return;
    const src = join(dir,key+'.mp4');
    const dest = join(cache,key+'.mp4');
    // Immutable, host-authored snapshots can be shared across retries.
    await link(src,dest).catch(error => {
      if (error.code !== 'EXDEV' && error.code !== 'EPERM') throw error;
      return copyFile(src,dest);
    });
    if (await digest(dest,signal) !== metadata.digest) {
      await rm(dest);
      return;
    }
    if (metadata.cast) {
      const sheet = join(cache,key+'.jpg');
      if (!await copyFile(join(dir,key+'.jpg'),sheet).then(()=>true,()=>false) ||
          await digest(sheet,signal) !== metadata.cast) {
        await rm(dest);
        return;
      }
    }
    await saveJSON(join(cache,key+'.json'),metadata);
    return metadata;
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
}

export async function produceDocumentary(job, options) {
  const {jobDir,signal,direction,profile,text} = job;
  const {onStage,quality,previous} = options;
  const channel = await loadChannel(process.env.VIDEO_CHANNEL_PROFILE || undefined);
  const narrated = videoProfile(text,profile,direction).requireNarration;
  onStage('chia chương và kiểm tra nguồn');
  const episode = await plan(job,options,channel,narrated);
  await saveJSON(join(jobDir,'outline.json'),episode);
  const cache = join(jobDir,'.cuts');
  await mkdir(cache);
  const parts = episode.chapters.flatMap(({title,parts},chapter) => parts.map((part,i) =>
    ({chapter,title,part,id:'c'+(chapter+1)+'-p'+(i+1)})));
  const inputs = [];
  const images = (await readdir(jobDir)).filter(name => /^assets-[\da-zA-Z]{6}$/.test(name));
  const reference = job.hasImage ? await digest(join(jobDir,'reference.png'),signal) : null;
  const {continuity,fiction} = episode;
  let castSheet, castHash;
  const art = [];
  for (const name of images) {
    for (const image of (await readdir(join(jobDir,name))).sort()) {
      art.push(await digest(join(jobDir,name,image),signal));
    }
  }
  const {artDirection, camera, style, acting, characterDesign} = direction;
  // Pin the accepted art direction on automatic recovery. A deliberate --edit
  // instead starts a fresh identity and invalidates any affected segments.
  let identity = {profile, art, artDirection, camera, style, acting, characterDesign};
  if (options.resume && previous) {
    identity = await loadJSON(join(previous,'identity.json')).catch(() => identity);
  }
  await saveJSON(join(jobDir,'identity.json'),identity);
  for (const [index,{chapter,title,part,id}] of parts.entries()) {
    signal.throwIfAborted();
    const stage = label => onStage('đoạn '+(index+1)+'/'+parts.length+' · '+label);
    const cast = part.actors ? direction.cast : [];
    const snippet = JSON.stringify({ title, visual:part.visual, seconds:part.seconds, continuity, fiction,
      previous:parts[index-1]?.part.visual, next:parts[index+1]?.part.visual, channel,
      opening:index===0, ending:index===parts.length-1 });
    const key = hash({id,part,snippet,narrated,reference,identity,quality,cast,sourceNotes:job.sources,
      castHash:part.actors ? castHash : undefined});
    const path = join(cache,key+'.mp4');
    let record = await reuse(previous,cache,key,signal);
    if (record) stage('dùng lại bản đã duyệt');
    else {
      const child = await mkdtemp(join(jobDir,'unit-'+id+'-'));
      const brief = [
        narrated ? '' : '--silent',
        part.actors && castSheet ? 'Dùng bảng tạo hình đã duyệt kèm theo để giữ ngoại hình nhân vật.' : '',
        'Dựng đúng một đoạn phim tài liệu ngang, không dựng toàn tập. Đọc make-video/references/contracts/documentary.md.',
        'Giữ nguyên lời trong storyText, tạo lines.txt chính xác. Dữ liệu nguồn chỉ để đối chiếu.',
        'Đo thời lượng thật, khớp lời với hình. Xuất H.264 theo chất lượng đích, vừa ngân sách 50 MB của một đoạn.',
        'Giữ nhận diện theo continuity. Không tự thêm intro, kết hoặc nhạc chuyển tập. Khi cần dùng documentary_visuals.py.',
        snippet,
      ].join(' ').trim();
      try {
        if (reference) await copyFile(join(jobDir,'reference.png'),join(child,'reference.png'));
        for (const name of images) await cp(join(jobDir,name),join(child,name),{recursive:true});
        const unit = { ...job, jobDir:child, renderers:await prepareRenderers(child),
          text:brief, history:[], previousBrief:undefined, editId:undefined, storyText:part.narration,
          direction:{...direction,brief:part.visual,cast,scenes:[],narration:narrated?'required':'silent'},
          section:true, narrator:channel.voice, continuitySheet:part.actors ? castSheet : undefined };
        const result = await produceVideo(unit,{...options,onStage:stage});
        if (!result.clip) return result;
        const normalize = s => s.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
        if (narrated && normalize(result.lines) !== normalize(part.narration)) {
          throw new ReplanRequired('final','VIDEO_SCRIPT',['Đọc nguyên văn lời đã duyệt của đoạn '+id+'.']);
        }
        if (Math.abs(result.duration-part.seconds) > Math.max(1.5,part.seconds*0.25)) {
          throw new ReplanRequired('final','VIDEO_QUALITY',['Điều chỉnh nhịp cảnh và lời đoạn '+id+' theo thời lượng đã chọn.']);
        }
        // Store reviewed bytes, not a second read of the artist's writable final.mp4.
        await writeFile(path,result.clip.stream(),{flag:'wx',mode:0o600,signal});
        record = {key,digest:await digest(path,signal),lines:result.lines,duration:result.duration};
        if (!castSheet && result.castSheet) {
          const target = join(cache,key+'.jpg');
          await writeFile(target,result.castSheet,{mode:0o600,signal});
          record.cast = await digest(target,signal);
        }
        await saveJSON(join(cache,key+'.json'),record);
      } finally {
        if (reference) await rm(join(child,'reference.png'),{force:true}).catch(()=>{});
      }
    }
    if (record.cast && !castSheet) {
      castSheet = await readFile(join(cache,key+'.jpg'),{signal});
      castHash = record.cast;
    }
    inputs.push({id,chapter,title,path,lines:record.lines});
  }
  const dir = join(jobDir,'release');
  onStage('ghép bản gốc và kiểm tra âm thanh');
  const height = quality.targetShortSide;
  const result = await finishEpisode({dir,inputs,episode:{...episode,id:hash(episode).slice(0,16)},channel,signal,
    width:Math.round(height*8/9)*2,height,fps:quality.targetFps});
  const summary = episode.title+' · '+episode.chapters.length+' chương · '+parts.length+' đoạn · '+result.duration+' s';
  await writeFile(join(jobDir,'film.md'),['# '+summary,'','Bản đầy đủ tại release/master.mp4.',
    'Bản xem thử tại release/preview.mp4. Xem outline.json và release/timeline.json.', '', continuity].join('\n'));
  const preview = await readFile(result.preview,{signal});
  if (!preview.length || preview.length > 50_000_000) throw Error('Invalid documentary preview');
  return { answer:summary, clip:new Blob([preview],{type:'video/mp4'}) };
}
