// Synthetic CLI responses for tests with real, differently-sized film grids.
export const alignment = JSON.stringify({
  verdict: 'pass', action: 'supported', outcome: 'supported', style: 'match', observation: 'Hình khớp diễn biến và kết quả.', issues: [],
});

export function viewer(count = 24) {
  return JSON.stringify({
    verdict: 'pass', observation: 'Vật màu xanh di chuyển qua bên trái.', staging: 'action', characterForm: 'solid',
    evidence: [
      { frame: 1, visible: 'Cốc ở bên phải.' },
      { frame: Math.ceil(count / 2), visible: 'Tay nắm quai cốc.' },
      { frame: count, visible: 'Cốc nằm bên trái.' },
    ], issues: [],
  });
}
