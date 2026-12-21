// Only GitHub's public REST API is contacted by the server. Other URLs and
// opt-in public queries go to a separate, tool-restricted search session.
// Input is the current sender's text, never the conversation or an asset.
const maxLinks = 3;
const maxEvidence = 16_000;
const secret = /(?:github_pat_|gh[opsur]_|sk-[\w-]{10}|AKIA[0-9A-Z]{16}|\d{5,}:[\w-]{15}|\b(?:bearer|password|secret|access[-_ ]?token|api[-_ ]?key|mật khẩu)\b|BEGIN [\w ]*PRIVATE KEY)/iu;
const privateHost = /(?:^|\.)(?:localhost|localdomain|local|lan|home|corp|internal|intranet|private|onion|invalid|test|arpa|vpn|nip\.io|sslip\.io|t\.me|telegram\.org|slack\.com|discord\.com|drive\.google\.com|docs\.google\.com|dropbox\.com|notion\.so|chatgpt\.com)$/i;
const github = /^(?:www\.)?github\.com$/i;
const commit = /^[0-9a-f]{40}$/i;

function publicLink(value) {
  if (typeof value !== 'string' || value.length > 768 || !/^https:\/\//i.test(value) ||
    /[\\\s]|%(?:25|2f|5c)/i.test(value)) return;
  try {
    const u = new URL(value);
    const host = u.hostname;
    // Reject all IP literals, credentials, private share links and encoded
    // path credentials. Queries/fragments are never sent to a search tool.
    if (u.username || u.password || u.port || privateHost.test(host) ||
      !/^(?:[a-z0-9-]+\.)+[a-z]{2,24}$/i.test(host)) return;
    // Removing a document ID can turn a specific source into a generic landing page.
    if ([...u.searchParams.keys()].some(key => !/^(?:utm_\w+|fbclid|gclid)$/i.test(key))) return;
    u.search = '';
    if (!github.test(host) || !/^#L[1-9]\d{0,6}(?:-L[1-9]\d{0,6})?$/.test(u.hash)) u.hash = '';
    const path = decodeURIComponent(u.pathname);
    if (!/^\/[\p{L}\p{N}\p{M}_ .~+/-]*$/u.test(path) || secret.test(host + path) ||
      /\/(?:invite|login|auth|token|reset|\.env|credentials)(?:[./]|$)/i.test(path)) return;
    // Reject opaque path tokens, except a GitHub commit ID in the ref slot.
    const parts = path.split('/');
    if (parts.some((part, i) => /[\w-]{30,}/.test(part) &&
      !(github.test(host) && i === 4 && commit.test(part)) &&
      !/^[a-z]+(?:-[a-z]+){3,}$/.test(part))) return;
    return u;
  } catch { return undefined; }
}

function publicQuestion(value) {
  if (typeof value !== 'string' || value.length > 240 || secret.test(value) ||
    !/^[\p{L}\p{N}\p{M} ?!(),.'’+-]+$/u.test(value) ||
    /(?:\d[- .]?){7}|[\w-]{26,}|[\p{L}\d]\.[\p{L}]|\d+\.\d+\.\d+\.\d+/u.test(value)) return '';
  return value.trim();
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
  return pinned + url.hash + '\n' + excerpt.slice(0, 4600) + (excerpt.length > 4600 ? '\n[…]' : '');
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
  for (const item of records.slice(0, maxLinks)) {
    const url = publicLink(item?.url)?.href;
    if (!url || (!question && !urls.includes(url)) || typeof item.summary !== 'string' ||
      !item.summary.trim() || secret.test(item.summary)) continue;
    sources.set(url, item.summary.trim().slice(0, 1800));
  }
  return sources;
}

export async function prepareSources(job, agent, fetchImpl = globalThis.fetch) {
  job.signal.throwIfAborted();
  const mode = job.runtime?.research ?? 'links';
  if (!['links', 'web'].includes(mode)) return '';
  const attempted = (job.text ?? '').match(/https?:\/\/[^\s<>"'`“”]+/gi) ?? [];
  const urls = new Set();
  let incomplete = false;
  for (const match of attempted) {
    const url = publicLink(match.replace(/[).,!;:}\]]+$/, ''));
    if (url) urls.add(url.href);
    else incomplete = true;
  }
  const links = [...urls].slice(0, maxLinks).map(value => new URL(value));
  const repositories = links.filter(url => github.test(url.hostname));
  const articles = links.filter(url => !github.test(url.hostname)).map(url => url.href);
  const requested = mode === 'web' && job.direction?.research;
  const question = publicQuestion(requested);
  if (urls.size > maxLinks || (requested && !question)) incomplete = true;
  const evidence = [];
  const snapshots = await Promise.allSettled(repositories.map(url => repositorySource(url, fetchImpl, job.signal)));
  job.signal.throwIfAborted();
  for (const item of snapshots) {
    if (item.status === 'fulfilled') evidence.push(item.value);
    else incomplete = true;
  }
  if (articles.length || question) {
    try {
      const results = await search(job, agent, articles, question);
      for (const [url, summary] of results) evidence.push(url + '\n' + summary);
      if (!results.size || articles.some(url => !results.has(url))) incomplete = true;
    } catch {
      job.signal.throwIfAborted();
      incomplete = true;
    }
  }
  const text = evidence.join('\n\n');
  const notice = incomplete || text.length > maxEvidence
    ? 'Có nguồn chưa đọc được đầy đủ. Nêu giới hạn, chỉ khẳng định chi tiết có căn cứ.\n' : '';
  return notice + text.slice(0, maxEvidence);
}
