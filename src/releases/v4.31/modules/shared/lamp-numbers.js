(function (root, factory) {
  'use strict';
  const numbers = factory();
  if (typeof module === 'object' && module.exports) module.exports = numbers;
  if (root) root.LampNumbers = numbers;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const valid = value => Number.isSafeInteger(value) && value > 0;
  function allocate(state) {
    if (!valid(state.nextLampNumber) || state.nextLampNumber >= Number.MAX_SAFE_INTEGER) {
      throw new TypeError('燈號已達可用上限，無法新增燈具。');
    }
    return state.nextLampNumber++;
  }
  function normalize(items, savedNext) {
    if (savedNext !== undefined && !valid(savedNext)) throw new TypeError('下一個燈號須為正整數。');
    const used = new Set();
    let highest = 0;
    for (const item of items) {
      if (!item || typeof item !== 'object') throw new TypeError('燈具格式不正確。');
      if (item.number === undefined) continue;
      if (!valid(item.number) || used.has(item.number)) throw new TypeError('燈號須為不重複的正整數。');
      used.add(item.number);
      highest = Math.max(highest,item.number);
    }
    // Entirely unnumbered legacy files follow their saved order. In a partial
    // file keep every known number and allocate missing ones above the high-water mark.
    const cursor = {nextLampNumber:used.size ? Math.max(savedNext || 1,Math.min(Number.MAX_SAFE_INTEGER,highest + 1)) : 1};
    const numbers = items.map(item => item.number === undefined ? allocate(cursor) : item.number);
    return {numbers,nextLampNumber:Math.max(savedNext || 1,cursor.nextLampNumber)};
  }
  function label(lamp) {
    const name = lamp?.name || '';
    if (!valid(lamp?.number) || name === '燈具 ' + lamp.number) return name;
    return lamp.number + ' 號 ' + name;
  }
  return Object.freeze({normalize,allocate,label});
});
