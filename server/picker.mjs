import { validModel } from './config.mjs';
import { listModels } from './models.mjs';

export const modelLabel = id => id || 'mặc định của Codex';

export function modelPicker(config, state, signal, discover = listModels) {
  const allowed = config.models ?? [];
  const fallback = config.model || allowed[0] || '';
  const permitted = id => validModel(id) && (!allowed.length || allowed.includes(id));
  const active = () => permitted(state.selectedModel) ? state.selectedModel : fallback;
  let cached = [];
  let expires = 0;

  async function options() {
    if (allowed.length) return allowed;
    if (Date.now() >= expires) {
      try {
        cached = (await discover(config.bin, signal)).filter(validModel);
        expires = Date.now() + 60_000;
      } catch {
        cached = [];
      }
    }
    return cached;
  }

  async function choose(id) {
    if (id === 'default') {
      delete state.selectedModel;
      return { text: 'Đã trở về ' + modelLabel(active()) + '.', markup: { remove_keyboard: true } };
    }
    const models = await options();
    if (id && permitted(id) && models.includes(id)) {
      state.selectedModel = id;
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

  return { active, choose, permitted };
}
