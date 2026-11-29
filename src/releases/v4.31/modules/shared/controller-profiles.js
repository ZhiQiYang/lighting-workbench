(function (root, factory) {
  'use strict';
  const profiles = factory();
  if (typeof module === 'object' && module.exports) module.exports = profiles;
  if (root) root.ControllerProfiles = profiles;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DEFAULT_ID = 'ws5003-c';
  const colors = { white: '白', blue: '藍', yellow: '黃' };
  const functionalEvidence = '原廠產品頁確認各段輸出順序。紅／黑輸入與黑色 COM 接點沿用本工具的功能等效模型，未確認為此型號的原廠施工接線或內部電路。關開時限、久關記憶與負載額定尚未確認；時序採可調整的模擬設定。';
  const PROFILES = Object.freeze([
    {
      id: DEFAULT_ID, name: 'WS-5003 C 型', modelLabel: 'WS-5003', typeLabel: 'C 型 · 三段',
      stages: [['blue', 'yellow'], ['yellow'], ['white']],
      capacity: { perChannelWatts: 150, totalWatts: 450 }, sourceUrl: 'https://wushing.com/ws-5003', sourceLabel: 'WS-5003 原廠段序；額定依你提供的 C 型標籤',
      evidence: '原廠產品頁與 C 型實物標籤的段序相符。額定依實物標籤記載。紅線是輸入。IC 黑線（COM）是同一條出廠共用線。關開時限與久關記憶尚未確認，採可調整的模擬設定；不推測內部元件或切換暫態。'
    },
    {
      id: 'ws5003-a', name: 'WS-5003 A 型', modelLabel: 'WS-5003A', typeLabel: 'A 型 · 三段',
      stages: [['yellow', 'blue', 'white'], ['yellow', 'white'], ['white']],
      capacity: { perChannelWatts: null, totalWatts: null }, sourceUrl: 'https://wushing.com/ws-5003a', sourceLabel: 'WS-5003A 原廠產品頁', evidence: functionalEvidence
    },
    {
      id: 'ws5004', name: 'WS-5004', modelLabel: 'WS-5004', typeLabel: '四段',
      stages: [['blue'], ['white'], ['blue', 'yellow'], ['white', 'yellow']],
      capacity: { perChannelWatts: null, totalWatts: null }, sourceUrl: 'https://wushing.com/ws-5004', sourceLabel: 'WS-5004 原廠產品頁', evidence: functionalEvidence
    },
    {
      id: 'ws5004-a', name: 'WS-5004A', modelLabel: 'WS-5004A', typeLabel: 'A 型 · 四段',
      stages: [['yellow', 'blue', 'white'], ['yellow', 'white'], ['blue', 'white'], ['white']],
      capacity: { perChannelWatts: null, totalWatts: null }, sourceUrl: 'https://wushing.com/ws-5004a', sourceLabel: 'WS-5004A 原廠產品頁', evidence: functionalEvidence
    }
  ].map(profile => Object.freeze({
    ...profile,
    stages: Object.freeze(profile.stages.map(stage => Object.freeze(stage))),
    outputs: Object.freeze(['white', 'blue', 'yellow']),
    capacity: Object.freeze(profile.capacity),
    sequenceLabel: profile.stages.map(stage => stage.length ? stage.map(id => colors[id]).join('＋') : '輸出全關').join(' → ')
  })));
  const byId = new Map(PROFILES.map(profile => [profile.id, profile]));
  function get(id = DEFAULT_ID) {
    if (!byId.has(id)) throw new TypeError('不支援的 IC 型號：' + String(id));
    return byId.get(id);
  }
  function forState(state) { return get(state && state.profileId); }
  return Object.freeze({ DEFAULT_ID, PROFILES, get, forState });
});
