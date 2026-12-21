import { validModel } from './config.mjs';
import { discoverModels, modelInfo } from './models.mjs';

export const modelLabel = id => id || 'mặc định của Codex';

export function modelPicker(config, state, signal, discover = discoverModels) {
  const allowed = config.models ?? [];
  const fallback = config.model || allowed[0] || '';
  const permitted = id => validModel(id) && (!allowed.length || allowed.includes(id));
  const active = () => permitted(state.selectedModel) ? state.selectedModel : fallback;
  const cached = new Map();
  let expires = 0;
  let infoExpires = 0;

  // A capability hint never grants access or triggers another CLI process.
  // Keep the selected model's hint across restarts, bounded to one hour.
  function rememberSelection() {
    const info = cached.get(state.selectedModel);
    if (info && (info.images !== undefined || info.efforts !== undefined)) {
      state.selectedModelInfo = { ...info, expires: infoExpires };
    } else delete state.selectedModelInfo;
  }

  function capabilities(id) {
    if (!permitted(id)) return;
    const saved = state.selectedModelInfo;
    const now = Date.now();
    let info;
    if (now < infoExpires) info = cached.get(id);
    else if (id === state.selectedModel && id === saved?.id && saved.expires > now) {
      info = modelInfo(saved);
    }
    if (info?.images === undefined && info?.efforts === undefined) return;
    const features = {};
    if (info.images !== undefined) features.images = info.images;
    if (info.efforts !== undefined) features.efforts = [...info.efforts];
    return features;
  }

  async function options() {
    if (allowed.length) return allowed;
    if (Date.now() >= expires) {
      try {
        const items = await discover(config.bin, signal);
        cached.clear();
        for (const item of items) {
          const info = modelInfo(item);
          if (info) cached.set(info.id, info);
        }
        expires = Date.now() + 60_000;
        infoExpires = Date.now() + 3_600_000;
        rememberSelection();
      } catch {
        return [];
      }
    }
    return [...cached.keys()];
  }

  async function choose(id) {
    if (id === 'default') {
      delete state.selectedModel;
      delete state.selectedModelInfo;
      return { text: 'Đã trở về ' + modelLabel(active()) + '.', markup: { remove_keyboard: true } };
    }
    const models = await options();
    if (id && permitted(id) && models.includes(id)) {
      state.selectedModel = id;
      rememberSelection();
      return { text: 'Yêu cầu mới sẽ dùng ' + id + '.', markup: { remove_keyboard: true } };
    }
    const lines = ['Model cho yêu cầu mới là ' + modelLabel(active()) + '.'];
    if (!models.length) lines.push('Chưa lấy được danh sách. Kiểm tra Codex hoặc đặt CODEX_MODELS trong .env.');
    else {
      if (id) lines.push('Model này không có trong danh sách.');
      lines.push('Chọn một nút bên dưới hoặc gửi /model kèm mã model.');
      if (models.length > 40) lines.push('Các model khác gồm ' + models.slice(40).join(', ').slice(0, 2500));
    }
    lines.push('/model default sẽ dùng ' + modelLabel(fallback) + '.');
    const keyboard = [...models.slice(0, 40), 'default'].map(name => [{ text: '/model ' + name }]);
    return { text: lines.join('\n'), markup: { keyboard, resize_keyboard: true, one_time_keyboard: true } };
  }

  return { active, choose, permitted, capabilities };
}
