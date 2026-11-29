(function (root, factory) {
  'use strict';
  const api = typeof module === 'object' && module.exports
    ? factory(require('../shared/room-geometry.js')) : factory(root.RoomGeometry);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.SpaceModel = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Geometry) {
  'use strict';

  const EPS = 1e-7;
  const LIMITS = Object.freeze({ maxOpenings: 64, minHeight: 1, maxHeight: 20, minWallThickness: 0.02, maxWallThickness: 1, maxCeilingThickness: 1 });
  const record = value => value && typeof value === 'object' && !Array.isArray(value);
  const point = value => ({ x: value.x, y: value.y });
  const close = (a, b) => Math.abs(a - b) <= EPS;
  const samePoint = (a, b) => close(a.x, b.x) && close(a.y, b.y);
  const round = value => Math.round(value * 1e9) / 1e9;
  function requireValue(ok, message) { if (!ok) throw new TypeError(message); }
  function number(value, min, max, label) {
    requireValue(Number.isFinite(value) && value >= min && value <= max, label + '須為 ' + min + ' 至 ' + max + ' 公尺。');
    return value;
  }
  function color(value, label) {
    requireValue(typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value), label + '顏色格式不正確。');
    return value.toLowerCase();
  }
  function settings(raw) {
    return { height: number(raw.height, LIMITS.minHeight, LIMITS.maxHeight, '房間高度'),
      wallThickness: number(raw.wallThickness, LIMITS.minWallThickness, LIMITS.maxWallThickness, '牆壁厚度'),
      ceiling: { thickness: number(raw.ceiling.thickness, 0, LIMITS.maxCeilingThickness, '天花板厚度'), color: color(raw.ceiling.color, '天花板') },
      wallColor: color(raw.wallColor, '牆壁'), floorColor: color(raw.floorColor, '地板') };
  }
  function wallList(outline) {
    const signedArea = outline.reduce((sum, a, index) => {
      const b = outline[(index + 1) % outline.length];
      return sum + a.x * b.y - b.x * a.y;
    }, 0);
    const sign = signedArea >= 0 ? 1 : -1;
    return outline.map((a, index) => {
      const b = outline[(index + 1) % outline.length], length = Math.hypot(b.x - a.x, b.y - a.y);
      const ux = (b.x - a.x) / length, uy = (b.y - a.y) / length;
      return { index, start: point(a), end: point(b), length, ux, uy, nx: sign * uy, ny: -sign * ux };
    });
  }
  function walls(room) { return wallList(Geometry.vertices(room)); }
  function defaults(room) {
    return { version: 1, height: 2.8, wallThickness: 0.12, ceiling: { thickness: 0.15, color: '#f1f5f9' },
      wallColor: '#e7edf5', floorColor: '#cbd5e1', referenceOutline: Geometry.vertices(room), openings: [], nextOpeningId: 1 };
  }
  function referenceOutline(raw) {
    requireValue(Array.isArray(raw) && raw.length >= 3 && raw.length <= 32, '房間建模的參考輪廓須有 3 至 32 個頂點。');
    requireValue(raw.every(value => record(value) && Number.isFinite(value.x) && Number.isFinite(value.y) && value.x >= 0 && value.y >= 0 && value.x <= 100 && value.y <= 100), '房間建模的參考輪廓座標不正確。');
    return Geometry.sanitizeRoom({ width: Math.max(1, ...raw.map(value => value.x)), depth: Math.max(1, ...raw.map(value => value.y)), outline: raw }).outline;
  }
  function opening(raw) {
    requireValue(record(raw), '門窗資料格式不正確。');
    requireValue(typeof raw.id === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,47}$/.test(raw.id) && !['__proto__', 'constructor', 'prototype'].includes(raw.id), '門窗識別碼不正確。');
    requireValue(typeof raw.name === 'string' && raw.name.trim() && Array.from(raw.name.trim()).length <= 40, '門窗名稱須為 1 至 40 個字。');
    requireValue(raw.type === 'door' || raw.type === 'window', '門窗類型須為門或窗。');
    requireValue(raw.wallIndex === null || Number.isInteger(raw.wallIndex) && raw.wallIndex >= 0 && raw.wallIndex < 32, '門窗牆面編號不正確。');
    // A reversed edge can leave a formerly out-of-bounds opening at a negative
    // offset. Keep that repairable geometry; placement validation reports it.
    const result = { id: raw.id, name: raw.name.trim(), type: raw.type, wallIndex: raw.wallIndex,
      offset: number(raw.offset, -150, 150, '離牆起點距離'), width: number(raw.width, 0.05, 150, '門窗寬度'),
      height: number(raw.height, 0.05, 20, '門窗高度'), sill: number(raw.sill === undefined ? 0 : raw.sill, 0, 20, '離地高度'),
      hinge: raw.hinge === undefined ? 'left' : raw.hinge, openAngle: raw.openAngle === undefined ? 0 : raw.openAngle };
    requireValue(result.type !== 'door' || result.sill === 0, '門的離地高度須為 0。');
    requireValue(result.hinge === 'left' || result.hinge === 'right', '門鉸鏈位置須為左側或右側。');
    requireValue(Number.isFinite(result.openAngle) && result.openAngle >= 0 && result.openAngle <= 120, '開門角度須為 0 至 120 度。');
    return result;
  }
  function affineByAxis(before, after) {
    if (before.length !== after.length) return false;
    return ['x', 'y'].every(axis => {
      const low = Math.min(...before.map(value => value[axis])), high = Math.max(...before.map(value => value[axis]));
      const i = before.findIndex(value => close(value[axis], low)), j = before.findIndex(value => close(value[axis], high));
      if (close(low, high)) return after.every(value => close(value[axis], after[0][axis]));
      const scale = (after[j][axis] - after[i][axis]) / (high - low);
      return scale > EPS && before.every((value, index) => close(after[index][axis], after[i][axis] + (value[axis] - low) * scale));
    });
  }
  function remapCollinearOpening(item, oldWall, newWalls) {
    // A changed edge must not silently repair or discard an already invalid
    // opening. Only a complete opening on the old edge can identify a new one.
    if (item.offset < -EPS || item.offset + item.width > oldWall.length + EPS) return null;
    const endpoints = [item.offset, item.offset + item.width].map(distance => ({
      x: oldWall.start.x + oldWall.ux * distance, y: oldWall.start.y + oldWall.uy * distance
    }));
    const matches = newWalls.flatMap(wall => {
      if (!close(wall.nx, oldWall.nx) || !close(wall.ny, oldWall.ny)) return [];
      const distances = endpoints.map(endpoint => {
        const dx = endpoint.x - wall.start.x, dy = endpoint.y - wall.start.y;
        return { along: dx * wall.ux + dy * wall.uy, across: dx * wall.uy - dy * wall.ux };
      });
      if (distances.some(distance => Math.abs(distance.across) > EPS || distance.along < -EPS || distance.along > wall.length + EPS)) return [];
      const reversed = oldWall.ux * wall.ux + oldWall.uy * wall.uy < 0;
      return [{ ...item, wallIndex: wall.index, offset: round(Math.min(...distances.map(distance => distance.along))),
        hinge: reversed ? (item.hinge === 'left' ? 'right' : 'left') : item.hinge }];
    });
    // Spanning a new corner, or matching more than one edge, requires an
    // explicit wall choice. Never guess from a wall number or a midpoint.
    return matches.length === 1 ? matches[0] : null;
  }
  function reconcile(model, room) {
    const outline = Geometry.vertices(room), before = model.referenceOutline;
    const unchangedOrder = affineByAxis(before, outline), oldWalls = wallList(before), newWalls = wallList(outline);
    const openings = model.openings.map(item => {
      if (item.wallIndex === null) return { ...item };
      const oldWall = oldWalls[item.wallIndex];
      if (!oldWall) return { ...item, wallIndex: null };
      if (unchangedOrder) return { ...item };
      const match = newWalls.find(wall => samePoint(wall.start, oldWall.start) && samePoint(wall.end, oldWall.end));
      if (match) return { ...item, wallIndex: match.index };
      const reversed = newWalls.find(wall => samePoint(wall.start, oldWall.end) && samePoint(wall.end, oldWall.start));
      if (reversed) {
        const offset = round(reversed.length - item.offset - item.width);
        // An imported opening may already extend far beyond its old wall.
        // Keep its complete original dimensions if reversing that wall would
        // produce a distance the file format cannot read back.
        if (offset < -150 || offset > 150) return { ...item, wallIndex: null };
        return { ...item, wallIndex: reversed.index, offset, hinge: item.hinge === 'left' ? 'right' : 'left' };
      }
      return remapCollinearOpening(item, oldWall, newWalls) || { ...item, wallIndex: null };
    });
    return { ...model, ceiling: { ...model.ceiling }, referenceOutline: outline, openings };
  }
  function sanitize(raw, room) {
    if (raw == null) return defaults(room);
    requireValue(record(raw) && raw.version === 1, '房間建模資料版本不正確。');
    requireValue(record(raw.ceiling), '天花板資料格式不正確。');
    requireValue(Array.isArray(raw.openings) && raw.openings.length <= LIMITS.maxOpenings, '門窗最多 64 個。');
    const clean = { version: 1, ...settings(raw),
      referenceOutline: referenceOutline(raw.referenceOutline), openings: raw.openings.map(opening), nextOpeningId: raw.nextOpeningId };
    requireValue(Number.isSafeInteger(clean.nextOpeningId) && clean.nextOpeningId >= 1 && clean.nextOpeningId <= 1000000000, '門窗流水號不正確。');
    requireValue(new Set(clean.openings.map(item => item.id)).size === clean.openings.length, '門窗識別碼不可重複。');
    return reconcile(clean, room);
  }
  function placementIssues(model, wallData, candidate) {
    const found = [], add = (code, message, relatedOpeningId) => found.push({ openingId: candidate.id, code,
      ...(relatedOpeningId ? { relatedOpeningId } : {}), message: candidate.name + '：' + message });
    const wall = candidate.wallIndex === null ? null : wallData[candidate.wallIndex];
    if (!wall) add('missing-wall', '原牆面已變更，請重新指定牆面。');
    else if (candidate.offset < -EPS || candidate.offset + candidate.width > wall.length + EPS) add('wall-bounds', '門窗超出牆面；牆長為 ' + round(wall.length) + ' m，請調整離牆起點距離或寬度。');
    if (candidate.sill + candidate.height > model.height + EPS) add('height', '門窗頂部高於天花板，請調整高度或窗台高度。');
    if (wall) model.openings.forEach(other => {
      if (other.id === candidate.id || other.wallIndex !== candidate.wallIndex) return;
      const horizontal = Math.min(candidate.offset + candidate.width, other.offset + other.width) - Math.max(candidate.offset, other.offset);
      const vertical = Math.min(candidate.sill + candidate.height, other.sill + other.height) - Math.max(candidate.sill, other.sill);
      if (horizontal > EPS && vertical > EPS) add('overlap', '與「' + other.name + '」重疊，請調整位置或尺寸。', other.id);
    });
    return found;
  }
  function validateOpening(raw, room, candidate) {
    try { const model = sanitize(raw, room); return placementIssues(model, walls(room), opening(candidate)); }
    catch (error) { return [{ openingId: candidate && typeof candidate.id === 'string' ? candidate.id : null, code: 'invalid', message: error.message }]; }
  }
  function issues(raw, room) {
    const model = sanitize(raw, room), wallData = walls(room);
    return model.openings.flatMap(item => placementIssues(model, wallData, item));
  }
  function nextOpeningSerial(model) {
    let serial = model.nextOpeningId;
    while (serial < 1000000000 && model.openings.some(item => item.id === 'opening' + serial)) serial++;
    return serial;
  }
  function nextId(model) {
    const serial = nextOpeningSerial(model);
    requireValue(serial < 1000000000, '門窗流水號已達上限。');
    return { id: 'opening' + serial, next: serial + 1 };
  }
  function availableOpeningId(raw, room) { return nextId(sanitize(raw, room)).id; }
  function nextName(model, type) {
    const names = new Set(model.openings.map(item => item.name)), prefix = type === 'door' ? '門 ' : '窗 ';
    let serial = 1;
    while (names.has(prefix + serial)) serial++;
    return prefix + serial;
  }
  function prepareOpeningDraft(raw, room, type, wallIndex) {
    const model = sanitize(raw, room), wallData = walls(room), wall = wallData[wallIndex];
    requireValue(type === 'door' || type === 'window', '門窗類型須為門或窗。');
    requireValue(Number.isInteger(wallIndex) && Boolean(wall), '請先選擇要新增門窗的牆面。');
    requireValue(model.openings.length < LIMITS.maxOpenings, '門窗最多 64 個，請先刪除不需要的門窗。');
    const width = Math.max(0.05, Math.min(type === 'door' ? 0.9 : 1.2, wall.length - 0.1));
    const sill = type === 'door' ? 0 : Math.min(0.9, model.height * 0.35);
    const height = Math.min(type === 'door' ? 2.1 : 1.2, model.height - sill - 0.05);
    const candidate = { id: nextId(model).id, name: nextName(model, type), type, wallIndex,
      offset: round(Math.max(0, (wall.length - width) / 2)), width: round(width), height: round(height), sill: round(sill), hinge: 'left', openAngle: type === 'door' ? 35 : 0 };
    return { model, wallData, wall, candidate };
  }
  function findOpeningPosition(context) {
    const { model, wallData, wall, candidate } = context, { width, wallIndex } = candidate;
    const positions = [Math.max(0.05, (wall.length - width) / 2), 0.05, 0, wall.length - width,
      ...model.openings.filter(item => item.wallIndex === wallIndex).flatMap(item => [item.offset + item.width + 0.1, item.offset - width - 0.1, item.offset + item.width, item.offset - width])];
    for (const offset of positions) {
      const positioned = { ...candidate, offset: round(offset) };
      if (!placementIssues(model, wallData, positioned).length) return positioned;
    }
    return null;
  }
  function suggestOpening(raw, room, type, wallIndex) {
    const context = prepareOpeningDraft(raw, room, type, wallIndex);
    requireValue(context.wall.length >= 0.15, '這段牆太短，無法放置門窗。');
    const suggested = findOpeningPosition(context);
    if (suggested) return suggested;
    throw new TypeError('這面牆沒有可容納預設' + (type === 'door' ? '門' : '窗') + '的空間；請先調整現有門窗，或選擇其他牆面。');
  }
  function createOpeningDraft(raw, room, type, wallIndex) {
    const context = prepareOpeningDraft(raw, room, type, wallIndex);
    // A failed default placement is still an editable draft. The caller shows
    // validateOpening() feedback; upsertOpening() remains the commit gate.
    return findOpeningPosition(context) || context.candidate;
  }
  function upsertOpening(raw, room, candidate) {
    const model = sanitize(raw, room), clean = opening(candidate), index = model.openings.findIndex(item => item.id === clean.id);
    requireValue(index >= 0 || model.openings.length < LIMITS.maxOpenings, '門窗最多 64 個。');
    const errors = placementIssues(model, walls(room), clean);
    requireValue(!errors.length, errors.map(item => item.message).join('\n'));
    if (index >= 0) model.openings[index] = clean;
    else {
      nextId(model);
      model.openings.push(clean);
      // Exhaustion is a valid saved counter after the last ID is used. It
      // blocks later creation, without blocking edits to existing openings.
      model.nextOpeningId = nextOpeningSerial(model);
    }
    return model;
  }
  function removeOpening(raw, room, id) {
    const model = sanitize(raw, room);
    requireValue(model.openings.some(item => item.id === id), '找不到要刪除的門窗，請重新選取。');
    model.openings = model.openings.filter(item => item.id !== id);
    return model;
  }
  function setSettings(raw, room, patch) {
    requireValue(record(patch), '房間建模設定格式不正確。');
    requireValue(patch.ceiling === undefined || record(patch.ceiling), '天花板資料格式不正確。');
    const model = sanitize(raw, room);
    // Settings do not change wall anchors or opening records. Validate the
    // merged settings without reconciling that already checked geometry again.
    const next = { ...model, ...settings({ ...model, ...patch, ceiling: { ...model.ceiling, ...(patch.ceiling || {}) } }) };
    if (next.height < model.height) {
      const invalid = next.openings.filter(item => item.sill + item.height > next.height + EPS);
      requireValue(!invalid.length, '降低房間高度後，' + invalid.map(item => '「' + item.name + '」').join('、') + '會高於天花板；請先調整門窗高度。');
    }
    return next;
  }
  return Object.freeze({ LIMITS, defaults, sanitize, walls, availableOpeningId, createOpeningDraft, suggestOpening, upsertOpening, removeOpening, setSettings, issues, validateOpening, reconcile });
});
