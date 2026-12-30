import { copyFile, cp, link, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { produceVideo, prepareRenderers, ReplanRequired } from '../production.mjs';
import { editorialDirection } from '../editorial.mjs';
import { voicePaths } from '../voice.mjs';
import { fallbackDirection, videoProfile } from '../profile.mjs';
import { bindStrategy } from '../strategy/job.mjs';
import { applyChannel, assertDuration, assertFactPolicy, brief, sceneBriefs, strategyReport } from '../strategy/index.mjs';
import { sourceTable } from './claims.mjs';
import { digest, editorialContext, hash, loadJSON, saveJSON } from './media.mjs';
import { finishEpisode } from './episode.mjs';
import { reviewClaims, splitParts } from './claim-review.mjs';
import { audienceReport } from './comprehension.mjs';
import { compareWording } from '../strategy/comprehension.mjs';
import { parseOutline } from './outline.mjs';

// Only the host can write the plan and the reviewed cut cache. The artist
// sees a different writable child workspace for each part, never a sibling.
export async function planDocumentary(job, options, channel, narrated) {
  const { previous, resume, agent, strategy } = options;
  const prior = previous && await loadJSON(join(previous,'outline.json')).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  const {bin,model,runtime,signal,text,storyText,direction,sources,advice,history,referenceSummary,evidence=[]} = job;
  const validation = {narrated,evidence,language:channel.language};
  const request = { treatment:editorialDirection(direction.format ?? 'explainer',direction.motion === 'still',narrated),
    request:text, storyText, history, sources, sourceRecords:evidence, advice, referenceSummary,
    channel, direction, narrated, editorial:options.owner ?
      await editorialContext(channel.name,{VIDEO_REFERENCE_REPORT:process.env.VIDEO_REFERENCE_REPORT}) : {},
    ...(strategy && {strategy:brief(strategy.snapshot),sceneStrategies:sceneBriefs(strategy)}),
    previous:prior, feedback:job.recovery?.failures?.at(-1)?.issues };
  // Recheck even a saved outline against the current server-side record set.
  // Failed reviews get a bounded rewrite, never an automatic change of label.
  const flatten = plan => splitParts(plan).map(({id,part,chapter})=>({id,...part,chapter}));
  const failure = job.recovery?.failures?.at(-1);
  const rewrite = resume && prior && failure?.needsOutline;
  const rejectedPart = rewrite && failure.partId && flatten(prior).find(p=>p.id===failure.partId);
  let wordingBase = rewrite ? flatten(prior) : undefined;
  const preserve = 'Chỉ sửa cách diễn đạt. Giữ nguyên mã đoạn, nguồn, trích dẫn, nhãn, chủ thể, số, đơn vị, mức chắc chắn và điều kiện. ';
  if (rewrite) {
    if (rejectedPart) request.rejectedPart = rejectedPart.id;
    request.retryHint = preserve+'Sửa lời theo feedback ở rejectedPart rồi gửi lại toàn bộ kế hoạch.';
  }
  for (let i=resume && prior && !rewrite ? -1 : 0; i<3; i++) {
    const raw = i < 0 ? JSON.stringify(prior) : await agent({mode:'episode', bin, model, runtime, signal,
      effort:direction.effort, text:JSON.stringify(request)});
    signal.throwIfAborted();
    let episode;
    try {
      episode = parseOutline(raw,validation);
      if (strategy) {
        const table = sourceTable(evidence);
        let total = 0;
        for (const {id,part} of splitParts(episode)) {
          const scene = strategy.forScene(id);
          assertFactPolicy(part,table,scene);
          assertDuration(part.seconds,scene);
          total += part.seconds;
        }
        assertDuration(total,strategy.snapshot);
        episode.shortChapters = [...new Set(episode.shortChapters)].slice(0,strategy.snapshot.groups.growth.maxShorts);
      }
    }
    catch (err) {
      const issue = err.code === 'VIDEO_PLAN' ? err.message : 'Invalid schema';
      if (wordingBase) {
        request.retryHint = preserve+issue;
        continue;
      }
      request.retryHint = issue + '. Kiểm tra từng đoạn. Chỉ dùng sourceRecords và support nguyên văn từ summary. ' +
        'Khi thiếu chứng cứ, bỏ chi tiết sai hoặc viết lại thành giả thuyết có điều kiện ngay từ đầu lời kể.';
      continue;
    }
    const rows = flatten(episode);
    if (rejectedPart && rows.some(p=>p.id===rejectedPart.id && sameScript(p.narration,rejectedPart.narration))) {
      request.retryHint = preserve+'Lời đoạn '+rejectedPart.id+' vẫn chưa được sửa theo feedback.';
      continue;
    }
    if (wordingBase) {
      const changes = compareWording(wordingBase,rows);
      if (changes.length) {
        request.retryHint = preserve+'Khôi phục thông tin ở '+changes.slice(0,8).join(', ')+'.';
        continue;
      }
    }
    const comprehension = audienceReport(episode,rows,{mode:'bot',policy:strategy,language:channel.language});
    if (comprehension.blocking) {
      wordingBase ??= rows;
      request.previous = episode;
      request.retryHint = preserve+'Viết lại bằng lời quen thuộc theo editorNotes.';
      request.editorNotes = comprehension.issues.filter(x=>x.blocking).slice(0,8)
        .map(x=>[x.id,x.field,x.term,x.suggestion].join(' · '));
      continue;
    }
    const {revised,findings,claimRejected,observedTrials:verifiedTrials} = await reviewClaims(episode,job,
      {...options,comprehension,wordingBase});
    if (!revised.length) return {episode,findings,observedTrials:verifiedTrials};
    // A genuine factual objection can require changing or dropping a claim.
    wordingBase = claimRejected ? undefined : wordingBase ?? rows;
    request.previous = episode;
    request.retryHint = claimRejected ? 'Sửa căn cứ theo editorNotes. Giữ nguyên những đoạn đã đạt.' :
      preserve+'Sửa cách trình bày theo editorNotes. Giữ nguyên những đoạn đã đạt.';
    request.editorNotes = revised.slice(0,8);
  }
  throw Object.assign(Error('No adequately supported documentary outline'),{code:'VIDEO_PLAN'});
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

// Keep punctuation, case and measurement symbols. Stripping them would
// silently approve 15 in place of 1,5 or mW in place of MW.
export function sameScript(actual, approved) {
  const canonical = s => s.normalize('NFC').trim().replace(/\s+/gu,' ');
  return canonical(actual) === canonical(approved);
}

export async function produceDocumentary(job, options) {
  const {jobDir,signal,direction,profile,text} = job;
  const {onStage,quality,previous} = options;
  if (!options.strategy || !options.channel) {
    options = {...options,...await bindStrategy({profile,id:job.id ?? 'episode',documentary:true},options)};
  }
  const {channel,strategy} = options;
  const narrated = videoProfile(text,profile,direction).requireNarration;
  onStage('chia chương và kiểm tra nguồn');
  const {episode,findings,observedTrials} = await planDocumentary(job,options,channel,narrated);
  await saveJSON(join(jobDir,'outline.json'),episode);
  const cache = join(jobDir,'.cuts');
  await mkdir(cache);
  const parts = splitParts(episode);
  const treatment = editorialDirection(direction.format ?? 'explainer',direction.motion === 'still',narrated);
  const inputs = [];
  const images = (await readdir(jobDir)).filter(name => /^assets-[\da-zA-Z]{6}$/.test(name));
  const voice = narrated && voicePaths(job.voiceDir, process.env, job.voiceBackend);
  const voiceScript = narrated ? { backend:voice.backend, script:await digest(voice.script,signal) } : undefined;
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
    const scene = strategy.forScene(id);
    const sceneProfile = scene.groups.visual.profile === 'auto' ? profile : scene.groups.visual.profile;
    const sceneChannel = applyChannel(channel,scene);
    const visual = sceneProfile === profile ? direction : fallbackDirection({profile:sceneProfile});
    const scoped = brief(scene);
    const cast = part.actors ? direction.cast : [];
    const references = (job.evidence ?? []).filter(r => part.sources.includes(r.url));
    const snippet = JSON.stringify({ treatment, title, claim:part.claim, support:part.support, visual:part.visual, seconds:part.seconds, continuity, fiction,
      previous:parts[index-1]?.part.visual, next:parts[index+1]?.part.visual, channel:sceneChannel,
      opening:index===0, ending:index===parts.length-1 });
    const key = hash({reviewVersion:2,id,part,snippet,scoped,sceneProfile,narrated,voiceScript,reference,identity,quality,cast,sourceNotes:references,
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
        'Chỉ dùng dữ kiện từ phần support đã duyệt. Giữ nguyên điều kiện của giả thuyết. Không thêm số liệu hay phát biểu ngoài kịch bản.',
        'Không chèn tiêu đề chương, số cảnh, nhãn hay phụ đề cố định. Chừa 16% dưới cùng cho phụ đề tùy chọn.',
        channel.disclosureStyle === 'corner' ? 'Chừa 30% bên phải, 12% trên cùng cho nhãn.' :
          'Chừa vùng ngang 4–55%, dọc 75–81% cho nguồn và nhãn do máy chủ ghép.',
        'Giữ nhận diện theo continuity. Không tự thêm intro, kết hoặc nhạc chuyển tập. Khi cần dùng documentary_visuals.py.',
        snippet,
      ].join(' ').trim();
      try {
        if (reference) await copyFile(join(jobDir,'reference.png'),join(child,'reference.png'));
        for (const name of images) await cp(join(jobDir,name),join(child,name),{recursive:true});
        const unit = { ...job, jobDir:child, renderers:await prepareRenderers(child),
          text:brief, history:[], sources:JSON.stringify(references), advice:[], previousBrief:undefined, editId:undefined, storyText:part.narration,
          strategy:scoped, sceneStrategies:{}, profile:sceneProfile,
          direction:{...direction,profile:sceneProfile,artDirection:visual.artDirection,style:visual.style,
            characterDesign:visual.characterDesign,camera:visual.camera,acting:visual.acting,brief:part.visual,cast,scenes:[],narration:narrated?'required':'silent'},
          section:true, narrator:sceneChannel.voice, narrationLanguage:channel.language, continuitySheet:part.actors ? castSheet : undefined };
        const result = await produceVideo(unit,{...options,onStage:stage});
        if (!result.clip) return result;
        if (narrated && !sameScript(result.lines,part.narration)) {
          throw new ReplanRequired('final','VIDEO_SCRIPT',['Đọc nguyên văn lời đã duyệt của đoạn '+id+'.']);
        }
        if (Math.abs(result.duration-part.seconds) > Math.max(1.5,part.seconds*0.25)) {
          throw new ReplanRequired('final','VIDEO_QUALITY',['Điều chỉnh nhịp cảnh và lời đoạn '+id+' theo thời lượng đã chọn.']);
        }
        // Store reviewed bytes, not a second read of the artist's writable final.mp4.
        await writeFile(path,result.clip.stream(),{flag:'wx',mode:0o600,signal});
        record = {key,digest:await digest(path,signal),lines:result.lines,spoken:result.spoken,duration:result.duration};
        if (!castSheet && result.castSheet) {
          const target = join(cache,key+'.jpg');
          await writeFile(target,result.castSheet,{mode:0o600,signal});
          record.cast = await digest(target,signal);
        }
        await saveJSON(join(cache,key+'.json'),record);
      } catch (error) {
        if (error instanceof ReplanRequired && error.failure.needsOutline) error.failure.partId=id;
        throw error;
      } finally {
        if (reference) await rm(join(child,'reference.png'),{force:true}).catch(()=>{});
      }
    }
    assertDuration(record.duration,scene);
    if (record.cast && !castSheet) {
      castSheet = await readFile(join(cache,key+'.jpg'),{signal});
      castHash = record.cast;
    }
    inputs.push({id,chapter,title,path,lines:record.lines,spoken:record.spoken,claim:part.claim,sources:part.sources,
      support:part.support,point:part.visual,assessment:findings[id]});
  }
  const dir = join(jobDir,'release');
  onStage('ghép bản gốc và kiểm tra âm thanh');
  const height = quality.targetShortSide;
  const result = await finishEpisode({dir,inputs,strategy:strategyReport(strategy,parts.map(p=>p.id),
    {trials:observedTrials,trialMode:'outline-reviewed'}),
    episode:{...episode,sourceRecords:job.evidence,id:hash(episode).slice(0,16)},channel,signal,
    width:Math.round(height*8/9)*2,height,fps:quality.targetFps});
  const summary = episode.title+' · '+episode.chapters.length+' chương · '+parts.length+' đoạn · '+result.duration+' s';
  await writeFile(join(jobDir,'film.md'),['# '+summary,'','Bản đầy đủ tại release/master.mp4.',
    'Bản xem thử tại release/preview.mp4. Xem outline.json và release/timeline.json.', '', continuity].join('\n'));
  const preview = await readFile(result.preview,{signal});
  if (!preview.length || preview.length > 50_000_000) throw Error('Invalid documentary preview');
  return { answer:summary, clip:new Blob([preview],{type:'video/mp4'}) };
}
