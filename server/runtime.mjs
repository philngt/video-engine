const levels = ['low', 'medium', 'high', 'xhigh'];
const policies = ['auto', 'default', ...levels];

// Only the operator can enable tools or override the effort policy.
// An autonomous plan can request work within these limits.
export function runtimeFromEnv(env = {}) {
  function choice(name, values, fallback) {
    const value = env[name] === '' || env[name] === undefined ? fallback : env[name];
    if (!values.includes(value)) throw new Error(name);
    return value;
  }
  const enabled = name => choice(name, ['true', 'false'], 'true') === 'true';
  return {
    research: choice('VIDEO_RESEARCH', ['off', 'links', 'web'], 'web'),
    researchRounds: Number(choice('VIDEO_RESEARCH_ROUNDS', ['1', '2', '3', '4', '5', '6', '7', '8'], '3')),
    imageGeneration: enabled('VIDEO_IMAGE_GENERATION'),
    specialists: enabled('VIDEO_SPECIALISTS'),
    multiAgent: enabled('VIDEO_MULTI_AGENT'),
    effort: choice('VIDEO_REASONING_EFFORT', policies, 'auto'),
    reviewEffort: choice('VIDEO_REVIEW_EFFORT', policies, 'auto'),
  };
}

export function reasoningEffort({ mode, runtime, direction, effort, model }) {
  if (!runtime || mode === 'chat') return;
  const checking = mode === 'review' || mode === 'alignment' || mode === 'retell' || mode === 'claimReview';
  const policy = checking ? runtime.reviewEffort : runtime.effort;
  const requested = policy === 'auto' ? (effort ?? direction?.effort) : policy;
  if (!levels.includes(requested)) return;
  const supported = runtime.models?.get(model)?.efforts;
  if (!supported) {
    // Unknown metadata is normal with an operator allowlist. Avoid guessing
    // xhigh support for models that did not advertise it.
    return policy === 'auto' && requested === 'xhigh' ? 'high' : requested;
  }
  return levels.slice(0, levels.indexOf(requested) + 1).reverse().find(x => supported.includes(x));
}
