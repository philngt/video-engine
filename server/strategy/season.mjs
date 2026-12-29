// Editorial calendar from two comparable observation windows. No web calls,
// account changes or publication. An audience signal is never a factual source.
import { parseArgs } from 'node:util';
import { loadJSON, saveJSON } from '../documentary/media.mjs';
import { publicLink } from '../research.mjs';
import { resolveStrategy } from './policy.mjs';
import { deriveFeedback } from './feedback.mjs';

function check(ok,field) { if (!ok) throw Error('Invalid calendar ' + field); }
const text = s => typeof s === 'string' && !!s.trim() && s.length <= 240 && !/\p{Cc}/u.test(s);
const key = s => s.normalize('NFC').trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const day = 86400000;
function date(value) {
  check(typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value) && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().startsWith(value),'date');
  return Date.parse(value);
}
const stamp = t => new Date(t).toISOString().slice(0,10);
function bounded(n,max,field) {
  check(Number.isSafeInteger(n) && n > 0 && n <= max,field);
  return n;
}
const round = n => +n.toFixed(2);
function median(values) {
  const sorted = values.filter(Number.isFinite).sort((a,b)=>a-b);
  const mid = Math.floor(sorted.length/2);
  return sorted.length ? round((sorted[mid]+sorted[Math.floor((sorted.length-1)/2)])/2) : null;
}

export function seasonPlan(input,{history,config}={}) {
  const {channel,series,topics,asOf,start,slots=5,intervalDays=7,maxAgeDays=14,
    windowDays=7,minSignal=20,minutesAvailable=Infinity} = input;
  const first = date(start), now = date(asOf);
  check(first >= now && text(channel) && text(series),'scope');
  bounded(slots,100,'slots');
  bounded(intervalDays,365,'cadence');
  bounded(windowDays,365,'reporting window');
  bounded(maxAgeDays,365,'age');
  bounded(minSignal,1000000000,'minimum signal');
  if (Object.hasOwn(input,'minutesAvailable')) bounded(minutesAvailable,1000000,'production capacity');
  check(Array.isArray(topics) && topics.length <= 1000,'topics');
  if (history) check(history.channel === channel && Array.isArray(history.episodes),'history');
  const previous = history?.episodes ?? [];
  const ids = new Set(), used = new Set(), titles = new Set(), selected = [], deferred = [], candidates = [];
  for (const r of previous) {
    if (!r || r.synthetic || history.synthetic) continue;
    for (const id of [r.id,r.strategyVideo]) if (id) used.add(id);
    if (text(r.title)) titles.add(key(r.title.replace(/^\[[^\]]*\]\s*/u,'')));
  }
  for (const t of topics) {
    const {id,title,observedAt,current,prior,minutes,source,question} = t;
    check(typeof id === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(id) && !ids.has(id),'topic id');
    ids.add(id);
    check(text(title) && key(title) && text(question) && publicLink(source)?.href === source,'topic/source');
    bounded(minutes,60000,'minutes');
    check([current,prior].every(x => Number.isSafeInteger(x) && x >= 0 && x <= 1e9),'observations');
    const age = (now-date(observedAt))/day;
    check(age >= 0,'future observation');
    const reason = used.has(id) || titles.has(key(title)) ? 'already-covered' :
      age > maxAgeDays ? 'stale' : current < minSignal ? 'too-small' : current <= prior ? 'not-rising' : null;
    if (reason) deferred.push({id,reason});
    else {
      // Prior smoothing prevents a single first observation from ranking as
      // infinite growth. The raw measurements remain available for review.
      const score = Math.log1p(current) * (current-prior)/(prior+minSignal) * (1-age/(maxAgeDays+1));
      candidates.push({id,title,question,source,current,prior,observedAt,minutes,score});
    }
  }
  candidates.sort((a,b)=>b.score-a.score || a.id.localeCompare(b.id));
  let remaining = minutesAvailable;
  for (const t of candidates) {
    const {id,title,minutes} = t;
    const reason = titles.has(key(title)) ? 'duplicate' : selected.length >= slots ? 'no-slot' :
      minutes > remaining ? 'over-capacity' : null;
    if (reason) {deferred.push({id,reason});continue;}
    remaining -= minutes;
    titles.add(key(title));
    const at = first + day*intervalDays*selected.length;
    const freshUntil = date(t.observedAt)+maxAgeDays*day;
    selected.push({...t,score:round(t.score),publishOn:stamp(at),measureOn:stamp(at+(windowDays-1)*day),
      refreshBeforeRelease:at>freshUntil,review:'required'});
  }
  // Limit the pilot comparison to complete windows from publication day.
  // Unknown dates are never interpreted as zero performance.
  const comparable = previous.filter(e=>e?.series===series && e.publishedOn && e.publishedOn===e.from &&
    typeof e.to==='string' && typeof e.from==='string' && Date.parse(e.to) <= now &&
    Date.parse(e.to)-Date.parse(e.from)===(windowDays-1)*day);
  const eligible = [];
  const {groups,origins} = resolveStrategy(config,{channel,series});
  const feedback = deriveFeedback(history && {...history,episodes:comparable},
    {channel,series,goals:groups.growth,origins,audience:groups.audience,onEligible:e=>eligible.push(e)});
  const applied = feedback.experiments.map(t=>t.id);
  const amount = value => Number.isFinite(value) && value>=0 ? value : NaN;
  const layouts = {};
  for (const name of ['left','bottom']) {
    const obs = eligible.filter(e=>e.thumbnail?.layout===name && /^[a-f0-9]{64}$/u.test(e.thumbnail.digest) &&
      amount(e.ctrPercent)<=100);
    if (obs.length) layouts[name] = {episodes:obs.length,medianCtr:median(obs.map(e=>e.ctrPercent))};
  }
  return {channel,series,asOf,windowDays,simulation:input.synthetic === true,autoPublish:false,selected,deferred,
    plannedMinutes:selected.reduce((n,t)=>n+t.minutes,0),
    feedback:{status:feedback.status,sampleSize:feedback.sampleSize,metrics:feedback.metrics,counts:feedback.counts,
      comparisons:feedback.comparisons,recommended:applied,layouts,
      medianEditMinutesPerMinute:median(eligible.map(e=>amount(e.effort?.editingMinutes)*60/e.duration)),
      medianVndPerMinute:median(eligible.map(e=>amount(e.effort?.costVnd)*60/e.duration)),
      medianRenderSecondsPerMinute:median(eligible.map(e=>amount(e.renderMs)*.06/e.duration))}};
}

if (import.meta.main) {
  try {
    const {values:v} = parseArgs({options:Object.fromEntries(['input','history','strategy','out'].map(x=>[x,{type:'string'}]))});
    check(v.input,'--input');
    const plan = seasonPlan(await loadJSON(v.input),{history:v.history && await loadJSON(v.history),
      config:v.strategy && await loadJSON(v.strategy)});
    if (v.out) await saveJSON(v.out,plan);
    console.log(JSON.stringify(plan,null,2));
  } catch (e) {console.error(e.message);process.exitCode=1;}
}
