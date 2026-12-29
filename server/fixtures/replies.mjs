// Synthetic CLI responses for tests with real, differently-sized film grids.
export const alignment = JSON.stringify({
  verdict: 'pass', action: 'supported', outcome: 'supported', style: 'match', observation: 'Hình khớp diễn biến và kết quả.', issues: [],
});

export const retell = JSON.stringify({
  main: 'Một người cầm cốc và chuyển nó qua trái.', facts: [], hypotheses: [], unclear: [],
});

export function viewer(count = 24) {
  return JSON.stringify({
    verdict: 'pass', observation: 'Vật màu xanh di chuyển qua bên trái.', staging: 'action', characterForm: 'solid',
    castMatch: 'not-applicable', figureView: 'not-visible', handAction: 'grip',
    characterChecks: [{ frame: 1, visible: 'Người mặt dài, vai xuôi, mắt nhìn xuống. Vai nối tay áo, bàn tay nắm quai.',
      identityCount: 1, identity: 'ok', face: 'ok', anatomy: 'ok', figure: 'not-visible', hands: 'ok',
      support: 'not-visible', contact: 'ok', continuity: 'ok' }],
    evidence: [
      { frame: 1, visible: 'Cốc ở bên phải.' },
      { frame: Math.ceil(count / 2), visible: 'Tay nắm quai cốc.' },
      { frame: count, visible: 'Cốc nằm bên trái.' },
    ], issues: [],
  });
}
