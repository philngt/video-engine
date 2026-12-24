// These names are hints to the film agent, never commands or permissions.
const modes = ['2D', '2.5D', '3D'];
const tools = ['forma', 'bonedry', 'blender', 'three'];
const properties = {
  shot: { type: 'string', maxLength: 180 },
  mode: { type: 'string', enum: modes },
  tools: { type: 'array', items: { type: 'string', enum: tools }, maxItems: tools.length },
  reason: { type: 'string', maxLength: 200 },
};
export const scenesSchema = {
  type: 'array', maxItems: 64,
  items: { type: 'object', additionalProperties: false, required: Object.keys(properties), properties },
};

function check(ok) {
  if (!ok) throw new Error('Invalid creative direction for scene');
}

export function parseScenes(scenes) {
  check(Array.isArray(scenes) && scenes.length <= scenesSchema.maxItems);
  return scenes.map(scene => {
    check(scene && Object.keys(scene).length === scenesSchema.items.required.length);
    const { shot, mode, tools: requested, reason } = scene;
    for (const key of ['shot', 'reason']) {
      const value = scene[key];
      check(typeof value === 'string' && value.trim() && !value.includes('\0') &&
        value.length <= properties[key].maxLength);
    }
    check(modes.includes(mode) && Array.isArray(requested) && requested.length <= tools.length &&
      requested.every(tool => tools.includes(tool)) && new Set(requested).size === requested.length);
    return { shot: shot.trim(), mode, tools: requested, reason: reason.trim() };
  });
}

// Blender consumes embedded GLBs. The optional Three.js software kit can
// rebuild a scene procedurally but does not ship with a GLTFLoader.
export function resolveScenes(scenes = [], available = {}) {
  return scenes.map(({ shot, mode, tools: requested, reason }, index) => {
    const use = [];
    if (mode !== '2D' && (mode === '3D' || requested.length)) {
      const glb = requested.some(t => t === 'forma' || t === 'bonedry');
      const preferThree = requested.includes('three') && !glb && !requested.includes('blender');
      if (available.blender && !(available.three && preferThree)) {
        for (const tool of ['forma', 'bonedry']) {
          if (requested.includes(tool) && available[tool]) use.push(tool);
        }
        use.push('blender');
      } else if (available.three) use.push('three');
    }
    const resolved = mode === '3D' && !use.length ? '2.5D' : mode;
    return { number: index + 1, shot, mode: resolved, tools: use, reason,
      ...(resolved === mode ? {} : { requestedMode: mode }),
      omitted: requested.filter(t => !use.includes(t)) };
  });
}
