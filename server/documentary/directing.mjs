// Authored alternatives change only picture inputs. Story, shot IDs, timings,
// sources and narration all go through the same Studio plan and evidence gates.
import { spawn } from 'node:child_process';
import { digest } from './media.mjs';

const axes = ['cast','props','space','light'];
const picture = ['kind','title','asset','offset','data'];
const creative = new Set(['audience.viewer','audience.goal','audience.knowledge',
  'content.topic','content.angle','content.promise','narrative.hook','narrative.pacing',
  'narrative.ending','visual.profile','visual.graphics','visual.continuity']);
const words = v => typeof v === 'string' && v.trim() && v.length <= 240 && !/[\p{Cc}]/u.test(v);
const key = s => s.trim().normalize('NFC');
const shape = (v, allowed) => v && Object.getPrototypeOf(v) === Object.prototype &&
  Object.keys(v).every(k => allowed.includes(k));
function requireBeat(ok, field) {
  if (!ok) throw Object.assign(Error('Studio direction: ' + field), {code:'VIDEO_PLAN'});
}

const width = 96, height = 54, stride = width*height;
function region(box, id) {
  // Stay clear of top and bottom disclosure / caption bands. A credit
  // appearing or disappearing must not count as the action.
  requireBeat(Array.isArray(box) && box.length === 4 && box.every(Number.isFinite), id + ' focus');
  const [x,y,w,h] = box;
  requireBeat(x >= 0 && y >= .18 && w >= .06 && h >= .08 && x+w <= 1 &&
    y+h <= .73, id + ' focus bounds');
}

function state(value, id) {
  requireBeat(shape(value,axes) && axes.every(k => words(value[k])), id + ' continuity state');
  return Object.fromEntries(axes.map(k => [k,key(value[k])]));
}
const difference = (a,b) => axes.filter(k => a[k] !== b[k]);

function choose(variants, scene, kinds) {
  const id = scene.context.scene;
  requireBeat(Array.isArray(variants) && variants.length <= 12,id + ' variants');
  const names = new Set(), matches = [];
  for (const v of variants) {
    requireBeat(shape(v,['id','when','visual','focus','anchor']) && typeof v.id === 'string' &&
      /^[a-zA-Z0-9_-]{1,60}$/.test(v.id) && !names.has(v.id) && v.id !== 'base',id + ' variant ID');
    names.add(v.id);
    requireBeat(shape(v.visual,picture) && kinds.has(v.visual.kind),id + ' variant visual');
    if (v.focus !== undefined) region(v.focus,id);
    if (v.anchor !== undefined) region(v.anchor,id + ' anchor');
    requireBeat(shape(v.when,[...creative,'trial']) && Object.keys(v.when).length > 0,id + ' selector');
    let match = true;
    for (const [field,value] of Object.entries(v.when)) {
      requireBeat(words(value),id + ' condition');
      const [group,name] = field.split('.');
      if (field === 'trial' ? !scene.applied.includes(key(value)) :
          scene.groups[group][name] !== key(value)) match = false;
    }
    if (match) matches.push(v);
  }
  requireBeat(matches.length <= 1,id + ' ambiguous variants');
  return matches[0];
}

// A sequence opts in as a whole. No silent gap in continuity at a chapter
// boundary, and ordinary explicit shot lists stay exactly as supplied.
export function directShot(input, scene, prior, kinds) {
  const {variants = [], beat, ...base} = input;
  const id = scene.context.scene;
  requireBeat(shape(beat,['action','effect','before','after','transition','hold','focus','anchor']) &&
    words(beat.action) && words(beat.effect) && key(beat.action) !== key(beat.effect),id + ' action/effect');
  const before = state(beat.before,id), after = state(beat.after,id);
  const changed = difference(before,after);
  const discontinuity = prior ? difference(prior.after,before) : [];
  if (beat.transition !== undefined) requireBeat(prior && words(beat.transition),id + ' transition');
  requireBeat(!discontinuity.length || beat.transition,id + ' continuity ' + discontinuity.join(','));
  if (beat.hold !== undefined) requireBeat(words(beat.hold) && !changed.length,id + ' hold');
  else requireBeat(changed.length,id + ' unchanged outcome');
  region(beat.focus,id);
  const selected = choose(variants,scene,kinds);
  const anchor = selected?.anchor ?? beat.anchor;
  if (anchor !== undefined) {
    requireBeat(prior && !beat.transition,id + ' anchor needs a continuous cut');
    region(anchor,id + ' anchor');
  }
  if (selected) {
    for (const k of picture) delete base[k];
    Object.assign(base,selected.visual);
  }
  const selectors = Object.keys(selected?.when ?? {}).map(field => ({
    field, origin:field === 'trial' ? 'feedback' : scene.origins[field],
  }));
  return {shot:base, beat:{id,variant:selected?.id ?? 'base',kind:base.kind,selectors,
    action:beat.action,effect:beat.effect,before,after,transition:beat.transition,
    discontinuity,changed,anchor,hold:beat.hold,focus:selected?.focus ?? beat.focus}};
}

function movement(a,b,[x,y,w,h]) {
  const left = Math.round(x*width), top = Math.round(y*height);
  const right = Math.round((x+w)*width), bottom = Math.round((y+h)*height);
  let changed = 0;
  for (let j=top; j<bottom; j++) for (let i=left; i<right; i++) {
    const k = j*width+i;
    if (Math.abs(a[k]-b[k]) > 18) changed++;
  }
  return +(changed/((bottom-top)*(right-left))).toFixed(5);
}

// Decode the actual master once, with bounded memory even on long episodes.
// Inspect first, middle and last frames inside the authored region. This is
// a visible-change test only. Pixel difference cannot establish causality,
// identity, lighting continuity, or whether viewers understood the story.
export async function inspectPicture({master,chapters,beats,fps,signal}) {
  const shots = chapters.flatMap(c => c.shots);
  requireBeat(shots.length > 0 && shots.length === beats.length,'missing shot timings');
  const rows = beats.map((beat,i) => {
    const {id,start,end} = shots[i];
    const first = Math.round(start*fps), last = Math.round(end*fps)-1;
    requireBeat(beat.id === id && first === (i ? Math.round(shots[i-1].end*fps) : 0)
      && last > first,id + ' timing');
    return {...beat,start,end,frames:[first,Math.round((first+last)/2),last]};
  });
  const decoder = spawn('ffmpeg',['-v','error','-nostdin','-xerror','-threads','2',
    '-protocol_whitelist','file','-f','mov','-enable_drefs','0','-i',master,'-an','-sn',
    '-filter_threads','2','-vf','scale=96:54:flags=area,format=gray','-fps_mode','passthrough',
    '-f','rawvideo','pipe:1'],{signal,stdio:['ignore','pipe','ignore'],env:{PATH:process.env.PATH}});
  const done = new Promise(resolve => {
    decoder.once('error',error => resolve({error}));
    decoder.once('close',code => resolve({code}));
  });
  let i = 0, frame = 0, rest = Buffer.alloc(0), first, middle, previous;
  try {
    for await (const chunk of decoder.stdout) {
      const buf = rest.length ? Buffer.concat([rest,chunk]) : chunk;
      let p = 0;
      for (; p+stride <= buf.length; p+=stride,frame++) {
        const row = rows[i];
        if (!row) throw Error('Studio direction: unexpected frames');
        const [a,b,c] = row.frames;
        if (frame === a) {
          first = buf.subarray(p,p+stride);
          if (row.anchor) {
            requireBeat(previous,row.id + ' missing previous frame');
            row.anchorChange = movement(previous,first,row.anchor);
            row.continuity = row.anchorChange > .10 ? 'review' : 'stable-region';
          }
        }
        if (frame === b) middle = buf.subarray(p,p+stride);
        if (frame === c) {
          const last = buf.subarray(p,p+stride);
          previous = last;
          row.middleChange = movement(first,middle,row.focus);
          row.endChange = movement(first,last,row.focus);
          row.motion = row.hold ? 'intentional-hold' : row.endChange >= .01 ? 'observed-change' : 'review';
          i++;
        }
      }
      rest = buf.subarray(p);
    }
    const {error,code} = await done;
    signal?.throwIfAborted();
    if (error) throw error;
    requireBeat(code === 0 && !rest.length && i === rows.length,'incomplete picture inspection');
  } finally {
    if (decoder.exitCode == null) decoder.kill('SIGKILL');
    await done;
  }
  return {version:1, masterHash:await digest(master,signal),fps,semanticReview:'required',
    minEndChange:.01,maxAnchorChange:.10,
    issues:rows.filter(r=>r.motion === 'review' || r.continuity === 'review').map(r=>r.id),shots:rows};
}
