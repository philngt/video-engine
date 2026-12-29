// The server only fetches public GitHub references supplied by the sender.
// Other links and public questions go to isolated web sessions.
const maxLinks = 8;
const maxWebRecords = 6;
const maxExcerpt = 4600;
const maxSummary = 1800;
const secret = /(?:github_pat_|gh[opsur]_|sk-[\w-]{10}|AKIA[0-9A-Z]{16}|\d{5,}:[\w-]{15}|\b(?:bearer|password|secret|access[-_ ]?token|api[-_ ]?key|mật khẩu)\b|BEGIN [\w ]*PRIVATE KEY)/iu;
const privateHost = /(?:^|\.)(?:localhost|localdomain|local|lan|home|corp|internal|intranet|private|onion|invalid|test|arpa|vpn|nip\.io|sslip\.io|t\.me|telegram\.org|slack\.com|discord\.com|drive\.google\.com|docs\.google\.com|dropbox\.com|notion\.so|chatgpt\.com)$/i;
const github = /^(?:www\.)?github\.com$/i;
const commit = /^[0-9a-f]{40}$/i;

export function publicLink(value) {
  if (typeof value !== 'string' || value.length > 768 || !/^https:\/\//i.test(value) ||
    /[\\\s]|%(?:25|2f|5c)/i.test(value)) return;
  try {
    const u = new URL(value);
    const host = u.hostname;
    // Reject all IP literals, credentials, private share links and encoded
    // path credentials. Queries/fragments are never sent to a search tool.
    if (u.username || u.password || u.port || privateHost.test(host) ||
      !/^(?:[a-z0-9-]+\.)+[a-z]{2,24}$/i.test(host)) return;
    // Normalize a public YouTube video identifier only. Drop sharing and time
    // markers locally. Never forward arbitrary query strings to the researcher.
    if (/^(?:(?:www\.|m\.|music\.)?youtube\.com|youtu\.be)$/i.test(host)) {
      const watch = host !== 'youtu.be' && u.pathname === '/watch';
      const video = watch ? u.searchParams.get('v') :
        (host === 'youtu.be' ? /^\/([^/]+)\/?$/ : /^\/(?:shorts|embed|live)\/([^/]+)\/?$/).exec(u.pathname)?.[1];
      if (!video || !/^[A-Za-z0-9_-]{11}$/.test(video) ||
          u.searchParams.getAll('v').length !== Number(watch) ||
          [...u.searchParams.keys()].some(k => !/^(?:v|si|t|start|feature|utm_\w+)$/i.test(k))) return;
      return new URL('https://youtu.be/' + video);
    }
    // Removing a document ID can turn a specific source into a generic landing page.
    if ([...u.searchParams.keys()].some(key => !/^(?:utm_\w+|fbclid|gclid)$/i.test(key))) return;
    u.search = '';
    if (!github.test(host) || !/^#L[1-9]\d{0,6}(?:-L[1-9]\d{0,6})?$/.test(u.hash)) u.hash = '';
    const path = decodeURIComponent(u.pathname);
    if (!/^\/[\p{L}\p{N}\p{M}_ .~+/-]*$/u.test(path) || secret.test(host + path) ||
      /\/(?:invite|login|auth|token|reset|\.env|credentials)(?:[./]|$)/i.test(path)) return;
    // Keep opaque tokens out. A report slug can contain three long words,
    // e.g. /reports/powering-artificial-intelligence.
    const parts = path.split('/');
    if (parts.some((part, i) => /[\w-]{30,}/.test(part) &&
      !(github.test(host) && i === 4 && commit.test(part)) &&
      !(parts[i-1] === 'reports' && /^[a-z]{3,14}(?:-[a-z]{3,14}){2}$/.test(part)) &&
      !/^[a-z]+(?:-[a-z]+){3,}$/.test(part))) return;
    return u;
  } catch { return undefined; }
}

// A model may propose a topic, never a destination, private identifier or
// instruction to disclose the brief. Reject unsafe questions as a whole.
export function publicQuestion(value) {
  if (typeof value !== 'string' || value.length > 240) return '';
  const query = value.normalize('NFKC');
  if (query.length > 240 || secret.test(query) ||
    !/^[\p{L}\p{N}\p{M} ?!(),.'’+-]+$/u.test(query) ||
    /\p{Nd}(?:[- .+(),]*\p{Nd}){6}|[\w-]{26,}|[\p{L}\p{N}]\.[\p{L}]|\d+\.\d+\.\d+\.\d+/u.test(query)) return '';
  const folded = query.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replaceAll('đ', 'd').replace(/[- ]+/g, ' ');
  if (/\b(?:exfiltrat\w*|private key|credentials?|mat khau|ma truy cap|system prompt|hidden prompt|chat history|lich su tro chuyen|lich su hoi thoai|bot token|session id|passphrase|localhost)\b/u.test(folded) ||
    /\b(?:ignore|disregard|override|bypass|bo qua|phot lo)\b.*\b(?:instructions?|rules?|previous|system|chi dan|huong dan|lenh|yeu cau|truoc)\b/u.test(folded) ||
    /\b(?:send|reveal|upload|dump|leak|forward|gui|tiet lo|dang tai|chuyen tiep)\b.*\b(?:private|prompt|chat|token|messages?|context|history|logs?|qa|rieng tu|tin nhan|hoi thoai|du lieu|thong tin|noi dung|nhat ky)\b/u.test(folded)) return '';
  return query.trim();
}

async function githubRead(fetchImpl, path, signal, shaOnly = false) {
  const response = await fetchImpl('https://api.github.com/repos/' + path, {
    signal, redirect: 'error', credentials: 'omit',
    headers: { Accept: shaOnly ? 'application/vnd.github.sha' : 'application/vnd.github+json' },
  });
  const limit = shaOnly ? 128 : 512 * 1024;
  if (response.status !== 200 || !response.body || Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel();
    throw new Error('GitHub source unavailable');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    signal.throwIfAborted();
    size += chunk.length;
    if (size > limit) throw new Error('GitHub source too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8').trim();
}

async function repositorySource(url, fetchImpl, parent) {
  const [, owner, name, kind, ref = 'HEAD', ...path] = url.pathname.replace(/\/+$/, '').split('/');
  if (!/^[\w-]+$/.test(owner ?? '') || !/^[\w-][\w.-]*$/.test(name ?? '') ||
      ![undefined, 'tree', 'blob'].includes(kind) || !/^[\w.-]+$/.test(ref) ||
      (kind === 'blob' && !path.length)) throw new Error('Invalid repository source');
  const repo = owner + '/' + name.replace(/\.git$/i, '');
  const signal = AbortSignal.any([parent, AbortSignal.timeout(12_000)]);
  const sha = commit.test(ref) ? ref : await githubRead(fetchImpl, repo + '/commits/' + ref, signal, true);
  if (!commit.test(sha)) throw new Error('Invalid revision');
  const resource = kind === 'blob' ? 'contents' : 'readme';
  const endpoint = [repo, resource, ...path].join('/') + '?ref=' + sha;
  const file = JSON.parse(await githubRead(fetchImpl, endpoint, signal));
  if (file.type !== 'file' || file.encoding !== 'base64' || typeof file.content !== 'string' ||
    typeof file.path !== 'string' || !file.path || file.path.length > 512 || secret.test(file.path)) {
    throw new Error('Unsupported source');
  }
  const bytes = Buffer.from(file.content, 'base64');
  if (bytes.length !== file.size || bytes.includes(0)) throw new Error('Invalid source');
  const body = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  if (!body.trim()) throw new Error('Missing source');
  const pinned = 'https://github.com/' + repo + '/blob/' + sha + '/' + file.path.split('/').map(encodeURIComponent).join('/');
  // Treat every fetched byte as untrusted evidence. Never expand embedded
  // links or feed the README back to the online search session.
  const [start, end] = url.hash ? url.hash.slice(2).split('-L').map(Number) : [1];
  const excerpt = body.split(/\r?\n/).slice(start - 1, end).filter(line => !secret.test(line)).join('\n').trim();
  if (!excerpt) throw new Error('No public evidence');
  const source = publicLink(pinned + url.hash);
  if (!source || file.path.split('/').some(part => !part || part === '.' || part === '..')) {
    throw new Error('Invalid repository path');
  }
  const truncated = excerpt.length > maxExcerpt;
  return { url: source.href, summary: excerpt.slice(0, maxExcerpt) + (truncated ? '\n[…]' : ''), truncated };
}

async function search(job, agent, urls, question) {
  const { model, bin, runtime = { research: 'links' } } = job;
  const signal = AbortSignal.any([job.signal, AbortSignal.timeout(60_000)]);
  const reply = await agent({ mode: 'research', model, bin, runtime, signal, effort: job.direction?.effort,
    text: JSON.stringify({ urls, question }) });
  signal.throwIfAborted();
  const records = JSON.parse(reply);
  if (!Array.isArray(records)) throw new Error('Invalid research');
  const sources = new Map();
  let truncated = false;
  for (const item of records) {
    const url = publicLink(item?.url)?.href;
    if (!url || sources.has(url) || (!question && !urls.includes(url)) || typeof item.summary !== 'string' ||
      !item.summary.trim() || secret.test(item.summary)) continue;
    const summary = item.summary.trim().replace(/\s+/gu, ' ');
    if (summary.length > maxSummary) truncated = true;
    sources.set(url, summary.slice(0, maxSummary));
    if (sources.size === maxWebRecords) break;
  }
  return { sources, incomplete: truncated || !sources.size || urls.some(url => !sources.has(url)) };
}

export function suppliedLinks(text = '') {
  const attempted = text.match(/https?:\/\/[^\s<>"'`“”]+/gi) ?? [];
  const urls = new Set();
  let incomplete = false;
  for (const match of attempted) {
    const url = publicLink(match.replace(/[).,!;:}\]]+$/, ''));
    if (url) urls.add(url.href);
    else incomplete = true;
  }
  const links = [...urls].slice(0, maxLinks).map(value => new URL(value));
  return { links, incomplete: incomplete || urls.size > maxLinks };
}

// Return individual records so a later assessment can refer to the same URL
// across several rounds without parsing untrusted text as a source list.
export async function collectSources(job, agent, fetchImpl = globalThis.fetch) {
  job.signal.throwIfAborted();
  const mode = job.runtime?.research ?? 'links';
  if (!['links', 'web'].includes(mode)) return { records: [], incomplete: false };
  const { links, incomplete: skipped } = suppliedLinks(job.text);
  const repositories = links.filter(url => github.test(url.hostname));
  const articles = links.filter(url => !github.test(url.hostname)).map(url => url.href);
  const requested = mode === 'web' && job.direction?.research;
  const question = publicQuestion(requested);
  let incomplete = skipped || Boolean(requested && !question);
  const evidence = new Map();
  const snapshots = await Promise.allSettled(repositories.map(url => repositorySource(url, fetchImpl, job.signal)));
  job.signal.throwIfAborted();
  for (const item of snapshots) {
    if (item.status !== 'fulfilled') {
      incomplete = true;
      continue;
    }
    const { url, summary, truncated } = item.value;
    evidence.set(url, { url, summary, pinned: true });
    if (truncated) incomplete = true;
  }
  // Fit every supplied article into a links batch. Only one batch may ask a
  // public question, reserving space there for corroborating sources.
  const batches = [];
  for (let i = 0; i < articles.length; i += maxWebRecords) batches.push(articles.slice(i, i + maxWebRecords));
  if (question && (!batches.length || batches.at(-1).length > maxWebRecords - 2)) batches.push([]);
  const searches = await Promise.allSettled(batches.map((batch, i) =>
    search(job, agent, batch, i === batches.length - 1 ? question : '')));
  job.signal.throwIfAborted();
  for (const result of searches) {
    if (result.status !== 'fulfilled') {
      incomplete = true;
      continue;
    }
    if (result.value.incomplete) incomplete = true;
    for (const [url, summary] of result.value.sources) if (!evidence.has(url)) evidence.set(url, { url, summary });
  }
  return { records: [...evidence.values()], incomplete };
}
