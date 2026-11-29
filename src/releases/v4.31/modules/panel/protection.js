(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PanelProtection = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const id = 'bh-1p20', nominalVolts = 110, ratedAmps = 20, maxWatts = 22000;
  // Times in seconds, digitized from the published MIN and MAX envelopes of
  // the BH 10–50 A curve. The source chart has logarithmic axes.
  const source = 'https://www.seec.com.tw/UpFiles/10/GoodsDownload_Files655575436061077370/BH%E7%B3%BB%E5%88%9710~50A.pdf';
  const points = [
    [1.3,167,1220], [1.5,59,420], [2,16,81.2], [2.5,6.88,30.6], [3,4.19,17.14],
    [4,2.15,7.82], [5,1.32,4.55], [6,.89,2.95], [7,.65,2.07]
  ];
  function band(ratio) {
    if (!Number.isFinite(ratio) || ratio < points[0][0] || ratio > points.at(-1)[0]) return null;
    const i = points.findIndex(p => p[0] >= ratio);
    const hi = points[i];
    if (hi[0] === ratio) return hi.slice(1);
    const lo = points[i - 1], fraction = Math.log(ratio / lo[0]) / Math.log(hi[0] / lo[0]);
    return [1, 2].map(k => lo[k] * Math.pow(hi[k] / lo[k], fraction));
  }
  function seconds(range) {
    // The geometric midpoint is an illustrative event inside the envelope.
    // It is deliberately independent of wall-clock time and ambient conditions.
    return range ? Math.round(Math.sqrt(range[0] * range[1]) * 1000) / 1000 : null;
  }
  function defaults() {
    return {model:id, tripped:false, extraWatts:0, testWatts:null, elapsedSeconds:0, tripAmps:null, tripSeconds:null};
  }
  function normalize(d, version) {
    const fail = () => { throw new Error('BH 分路保護資料不完整或不相容。'); };
    if (version !== 2 || d.kind !== 'branch' || d.model !== id || typeof d.tripped !== 'boolean' ||
      !Number.isSafeInteger(d.extraWatts) || d.extraWatts < 0 || d.extraWatts > maxWatts ||
      !Number.isFinite(d.elapsedSeconds) || d.elapsedSeconds < 0) fail();
    if (d.tripped) {
      if (d.on || d.testWatts !== null || d.elapsedSeconds !== 0 || !Number.isFinite(d.tripAmps) || !Number.isFinite(d.tripSeconds)) fail();
      const duration = seconds(band(d.tripAmps / ratedAmps));
      if (duration === null || Math.abs(duration - d.tripSeconds) > .002) fail();
    } else {
      if (d.tripAmps !== null || d.tripSeconds !== null) fail();
      if (d.testWatts === null) {
        if (d.elapsedSeconds !== 0) fail();
      } else {
        if (!d.on || !Number.isFinite(d.testWatts) || d.elapsedSeconds <= 0) fail();
        const duration = seconds(band(d.testWatts / nominalVolts / ratedAmps));
        if (duration === null || d.elapsedSeconds >= duration) fail();
      }
    }
    return { model:id, tripped:d.tripped, extraWatts:d.extraWatts, testWatts:d.testWatts,
      elapsedSeconds:d.elapsedSeconds, tripAmps:d.tripAmps, tripSeconds:d.tripSeconds };
  }
  return Object.freeze({ id, nominalVolts, ratedAmps, maxWatts, source, defaults, band, seconds, normalize });
});
