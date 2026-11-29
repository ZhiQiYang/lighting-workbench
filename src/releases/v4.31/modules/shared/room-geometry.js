(function (root, factory) {
  'use strict';
  const geometry = factory();
  if (typeof module === 'object' && module.exports) module.exports = geometry;
  if (root) root.RoomGeometry = geometry;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const EPS = 1e-8;
  const MIN_LAMP_SPACING = 1e-7;
  const KINDS = Object.freeze({ column: '柱', beam: '梁', void: '避讓區' });
  const record = value => value && typeof value === 'object' && !Array.isArray(value);
  const rounded = value => Math.round(value * 1e9) / 1e9;
  const copyPoint = point => ({ x: point.x, y: point.y });
  const cross = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const distance = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
  function requireValue(ok, message) { if (!ok) throw new TypeError(message); }
  function finite(value, message) { requireValue(Number.isFinite(value), message); return value; }
  function validSize(value, label) {
    requireValue(Number.isFinite(value) && value >= 1 && value <= 100, label + '須為 1 至 100 公尺。');
    return value;
  }
  function signedArea(points) {
    return points.reduce((sum, a, index) => {
      const b = points[(index + 1) % points.length];
      return sum + a.x * b.y - b.x * a.y;
    }, 0) / 2;
  }
  function outlineOf(room) {
    return room.outline || [{ x: 0, y: 0 }, { x: room.width, y: 0 }, { x: room.width, y: room.depth }, { x: 0, y: room.depth }];
  }
  function segmentDistance(point, a, b) {
    const dx = b.x - a.x, dy = b.y - a.y, squared = dx * dx + dy * dy;
    const t = squared ? Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / squared)) : 0;
    return Math.hypot(point.x - a.x - t * dx, point.y - a.y - t * dy);
  }
  function segmentsMeet(a, b, c, d) {
    if (segmentDistance(a, c, d) <= EPS || segmentDistance(b, c, d) <= EPS ||
        segmentDistance(c, a, b) <= EPS || segmentDistance(d, a, b) <= EPS) return true;
    return (cross(a, b, c) > 0) !== (cross(a, b, d) > 0) &&
      (cross(c, d, a) > 0) !== (cross(c, d, b) > 0);
  }
  function polygonContains(points, point) {
    let inside = false;
    for (let index = 0; index < points.length; index++) {
      const a = points[index], b = points[(index + 1) % points.length];
      if (segmentDistance(point, a, b) <= EPS) return true;
      if ((a.y > point.y) !== (b.y > point.y) && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
    }
    return inside;
  }
  function polygonDistance(points, point) {
    return Math.min(...points.map((a, index) => segmentDistance(point, a, points[(index + 1) % points.length])));
  }
  function validPoint(point, label) {
    requireValue(record(point) && Number.isFinite(point.x) && Number.isFinite(point.y), label + '座標須為有限數字。');
    return copyPoint(point);
  }
  function inBounds(room, point) {
    return point.x >= -EPS && point.y >= -EPS && point.x <= room.width + EPS && point.y <= room.depth + EPS;
  }
  function validateOutline(room, outline) {
    requireValue(Array.isArray(outline) && outline.length >= 3 && outline.length <= 32, '房間輪廓須有 3 至 32 個頂點。');
    const points = outline.map((point, index) => {
      const value = validPoint(point, '第 ' + (index + 1) + ' 個頂點');
      requireValue(value.x >= 0 && value.y >= 0 && value.x <= room.width && value.y <= room.depth, '輪廓頂點須位於房間寬深外框內。');
      return value;
    });
    for (let index = 0; index < points.length; index++) {
      const a = points[index], b = points[(index + 1) % points.length];
      requireValue(distance(a, b) > EPS, '相鄰輪廓頂點不能重複，首尾也不必重複輸入。');
      for (let other = index + 1; other < points.length; other++) {
        if (other === index + 1 || index === 0 && other === points.length - 1) continue;
        requireValue(!segmentsMeet(a, b, points[other], points[(other + 1) % points.length]), '房間輪廓不可自交、相互重疊或在非相鄰邊相接。');
      }
    }
    requireValue(Math.abs(signedArea(points)) > EPS, '房間輪廓面積必須大於零。');
    return points;
  }
  // x/y locate the unrotated rectangle's upper-left corner. Rotation is in
  // degrees about its centre; positive angles follow the plan's downward Y axis.
  function obstaclePolygon(obstacle) {
    requireValue(record(obstacle), '避讓區格式不正確。');
    const x = finite(obstacle.x, '避讓區 X 座標不正確。'), y = finite(obstacle.y, '避讓區 Y 座標不正確。');
    const width = finite(obstacle.width, '避讓區寬度不正確。'), depth = finite(obstacle.depth, '避讓區深度不正確。');
    requireValue(width > EPS && depth > EPS && width <= 100 && depth <= 100, '避讓區寬深須大於零且不超過 100 公尺。');
    const angle = finite(obstacle.angle === undefined ? 0 : obstacle.angle, '避讓區角度須為有限數字。') % 360;
    const radians = angle * Math.PI / 180, cosine = Math.cos(radians), sine = Math.sin(radians);
    const cx = x + width / 2, cy = y + depth / 2;
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => ({
      x: rounded(cx + sx * width / 2 * cosine - sy * depth / 2 * sine),
      y: rounded(cy + sx * width / 2 * sine + sy * depth / 2 * cosine)
    }));
  }
  function sanitizeRoom(raw) {
    requireValue(record(raw), '房間資料格式不正確。');
    const room = { width: validSize(raw.width, '房間寬度'), depth: validSize(raw.depth, '房間深度') };
    if (raw.outline !== undefined) room.outline = validateOutline(room, raw.outline);
    if (raw.obstacles !== undefined) {
      requireValue(Array.isArray(raw.obstacles), '避讓區清單格式不正確。');
      requireValue(raw.obstacles.length <= 64, '避讓區最多 64 個，請合併或移除不需要的區域。');
      const ids = new Set();
      room.obstacles = raw.obstacles.map(rawObstacle => {
        requireValue(record(rawObstacle), '避讓區格式不正確。');
        const { id, kind, name } = rawObstacle;
        requireValue(typeof id === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,47}$/.test(id) && !ids.has(id), '避讓區識別碼不正確或重複。');
        ids.add(id);
        requireValue(Object.hasOwn(KINDS, kind), '避讓區類型須為柱、梁或避讓區。');
        requireValue(typeof name === 'string' && name.trim() && Array.from(name.trim()).length <= 40, '避讓區名稱須為 1 至 40 個字。');
        const polygon = obstaclePolygon(rawObstacle);
        requireValue(polygon.every(point => inBounds(room, point)), name.trim() + '超出房間寬深外框；請調整位置、尺寸或角度。');
        const rawAngle = rawObstacle.angle === undefined ? 0 : rawObstacle.angle;
        const angle = rounded(((rawAngle % 360) + 540) % 360 - 180);
        return { id, kind, name: name.trim(), x: rawObstacle.x, y: rawObstacle.y, width: rawObstacle.width, depth: rawObstacle.depth, angle };
      });
    }
    return room;
  }
  function vertices(room) { return outlineOf(sanitizeRoom(room)).map(copyPoint); }
  function area(room) { return Math.abs(signedArea(vertices(room))); }
  function contains(room, point) { return polygonContains(vertices(room), validPoint(point, '燈位')); }
  // A concave outline can cut across a segment whose endpoints are both indoors.
  // Between consecutive wall crossings, the whole open interval is on one side.
  function polygonContainsSegment(outline, a, b) {
    if (!polygonContains(outline, a) || !polygonContains(outline, b)) return false;
    const dx = b.x - a.x, dy = b.y - a.y, lengthSquared = dx * dx + dy * dy;
    if (lengthSquared <= EPS * EPS) return true;
    const cuts = [0, 1];
    const add = t => { if (t > 0 && t < 1) cuts.push(t); };
    for (let index = 0; index < outline.length; index++) {
      const c = outline[index], d = outline[(index + 1) % outline.length];
      const ex = d.x - c.x, ey = d.y - c.y, cx = c.x - a.x, cy = c.y - a.y;
      const determinant = dx * ey - dy * ex;
      if (Math.abs(determinant) <= EPS * Math.sqrt(lengthSquared) * Math.hypot(ex, ey)) {
        if (Math.abs(cx * dy - cy * dx) <= EPS * Math.sqrt(lengthSquared)) {
          add((cx * dx + cy * dy) / lengthSquared);
          add(((d.x - a.x) * dx + (d.y - a.y) * dy) / lengthSquared);
        }
      } else {
        const u = (cx * dy - cy * dx) / determinant;
        if (u >= -EPS && u <= 1 + EPS) add((cx * ey - cy * ex) / determinant);
      }
    }
    cuts.sort((left, right) => left - right);
    return cuts.slice(1).every((end, i) => {
      const t = (cuts[i] + end) / 2;
      return polygonContains(outline, { x: a.x + dx * t, y: a.y + dy * t });
    });
  }
  function wallDistance(room, point) { return polygonDistance(vertices(room), validPoint(point, '燈位')); }
  function clearance(value, label) {
    value = value === undefined ? 0 : value;
    requireValue(Number.isFinite(value) && value >= 0 && value <= 100, label + '須為 0 至 100 公尺。');
    return value;
  }
  function issueAt(room, point, options) {
    const boundary = outlineOf(room);
    if (!polygonContains(boundary, point)) return { code: 'outside-room', message: '燈位中心位於房間輪廓外。' };
    if (polygonDistance(boundary, point) + EPS < options.wallClearance) return { code: 'wall-clearance', message: '燈位中心距牆不足 ' + options.wallClearance + ' m。' };
    for (const obstacle of room.obstacles || []) {
      const polygon = obstaclePolygon(obstacle);
      if (polygonContains(polygon, point)) return { code: 'obstacle', message: '燈位中心落在「' + obstacle.name + '」內或邊界上。' };
      if (polygonDistance(polygon, point) + EPS < options.obstacleClearance) return { code: 'obstacle-clearance', message: '燈位中心距「' + obstacle.name + '」不足 ' + options.obstacleClearance + ' m。' };
    }
    return null;
  }
  function placementIssues(room, points, options = {}) {
    const cleanRoom = sanitizeRoom(room);
    requireValue(Array.isArray(points), '燈位清單格式不正確。');
    const settings = {
      wallClearance: clearance(options.wallClearance, '距牆最小距離'),
      obstacleClearance: clearance(options.obstacleClearance, '避讓區最小距離')
    };
    return points.map(point => issueAt(cleanRoom, validPoint(point, '燈位'), settings));
  }
  function placementIssue(room, point, options = {}) { return placementIssues(room, [point], options)[0]; }
  function makeLRoom(width, depth, cutWidth, cutDepth, corner = 'bottom-right') {
    validSize(width, '房間寬度'); validSize(depth, '房間深度');
    requireValue(Number.isFinite(cutWidth) && cutWidth > EPS && cutWidth < width - EPS, '凹口寬度須大於零且小於房間寬度。');
    requireValue(Number.isFinite(cutDepth) && cutDepth > EPS && cutDepth < depth - EPS, '凹口深度須大於零且小於房間深度。');
    requireValue(['top-left', 'top-right', 'bottom-left', 'bottom-right'].includes(corner), '請選擇凹口所在的角落。');
    let outline = [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: depth - cutDepth },
      { x: width - cutWidth, y: depth - cutDepth }, { x: width - cutWidth, y: depth }, { x: 0, y: depth }];
    outline = outline.map(point => ({ x: corner.endsWith('left') ? width - point.x : point.x, y: corner.startsWith('top') ? depth - point.y : point.y }));
    if (signedArea(outline) < 0) outline.reverse();
    return sanitizeRoom({ width, depth, outline });
  }
  function setEdgeLength(rawRoom, index, length) {
    const room = sanitizeRoom(rawRoom), outline = outlineOf(room).map(copyPoint);
    requireValue(Number.isSafeInteger(index) && index >= 0 && index < outline.length, '所選牆段不存在。');
    requireValue(Number.isFinite(length) && length > EPS && length <= Math.SQRT2 * 100, '牆段長度須大於零且不得超出 100 × 100 m 外框。');
    const endIndex = (index + 1) % outline.length, start = outline[index], end = outline[endIndex], before = distance(start, end);
    const point = { x: rounded(start.x + (end.x - start.x) * length / before), y: rounded(start.y + (end.y - start.y) * length / before) };
    requireValue(point.x >= 0 && point.y >= 0, '延長此牆段會產生負座標；請先調整輪廓位置。');
    requireValue(point.x <= 100 && point.y <= 100, '修改後的輪廓超過 100 m 範圍。');
    outline[endIndex] = point;
    return sanitizeRoom({ ...room, width: Math.max(room.width, point.x), depth: Math.max(room.depth, point.y), outline });
  }
  function resizeRoom(rawRoom, width, depth) {
    const room = sanitizeRoom(rawRoom);
    validSize(width, '房間寬度'); validSize(depth, '房間深度');
    const sx = width / room.width, sy = depth / room.depth;
    const next = { ...room, width, depth };
    // Scale from a fraction of the old size so boundary vertices stay exactly
    // on the new boundary, even when its dimensions have more than nine decimals.
    if (room.outline) next.outline = room.outline.map(point => ({ x: point.x / room.width * width, y: point.y / room.depth * depth }));
    if (room.obstacles) next.obstacles = room.obstacles.map(obstacle => {
      const radians = obstacle.angle * Math.PI / 180, cosine = Math.cos(radians), sine = Math.sin(radians);
      // Unequal X/Y scaling turns a slanted rectangle into a parallelogram.
      // That shape cannot be stored in the rectangle-only obstacle contract.
      requireValue(Math.abs(sx - sy) <= EPS || Math.abs(cosine * sine) <= EPS,
        '「' + obstacle.name + '」有斜向旋轉；請等比例縮放房間，或先將此避讓區調為水平／垂直。');
      const newWidth = obstacle.width * Math.hypot(sx * cosine, sy * sine);
      const newDepth = obstacle.depth * Math.hypot(sx * sine, sy * cosine);
      const cx = (obstacle.x + obstacle.width / 2) * sx, cy = (obstacle.y + obstacle.depth / 2) * sy;
      return { ...obstacle, x: rounded(cx - newWidth / 2), y: rounded(cy - newDepth / 2), width: rounded(newWidth), depth: rounded(newDepth) };
    });
    return sanitizeRoom(next);
  }
  function sanitizeAxis(raw, label) {
    requireValue(record(raw), label + '設定格式不正確。');
    requireValue(Number.isSafeInteger(raw.count) && raw.count >= 1 && raw.count <= 48, label + '數量須為 1 至 48 的整數。');
    requireValue(['margins', 'spacing'].includes(raw.mode), label + '請選擇首末退距或固定間距。');
    const spacing = raw.spacing === undefined ? 1 : raw.spacing;
    requireValue(Number.isFinite(spacing) && spacing > 0 && spacing <= 150, label + '間距須大於零且不超過 150 公尺。');
    const anchor = raw.anchor === undefined ? 'center' : raw.anchor;
    requireValue(['start', 'center', 'end'].includes(anchor), label + '對齊方式不正確。');
    return { count: raw.count, mode: raw.mode, start: clearance(raw.start, label + '起端退距'), end: clearance(raw.end, label + '末端退距'), spacing, anchor };
  }
  function sanitizePlan(raw) {
    requireValue(record(raw), '排燈方案格式不正確。');
    const x = sanitizeAxis(raw.x, '橫向'), y = sanitizeAxis(raw.y, '縱向');
    requireValue(x.count * y.count <= 48, '一次排燈最多 48 組，請減少每排燈數或排數。');
    const reference = raw.reference === undefined ? 'bounds' : raw.reference, wallIndex = raw.wallIndex === undefined ? 0 : raw.wallIndex;
    requireValue(['bounds', 'wall'].includes(reference), '排燈參考須為房間外框或指定牆段。');
    requireValue(Number.isSafeInteger(wallIndex) && wallIndex >= 0 && wallIndex < 32, '參考牆段編號不正確。');
    return { x, y, reference, wallIndex, wallClearance: clearance(raw.wallClearance, '距牆最小距離'), obstacleClearance: clearance(raw.obstacleClearance, '避讓區最小距離') };
  }
  function planFrame(room, plan) {
    if (plan.reference === 'bounds') return { origin: { x: 0, y: 0 }, u: { x: 1, y: 0 }, v: { x: 0, y: 1 }, width: room.width, depth: room.depth, reference: 'bounds', wallIndex: null };
    const outline = outlineOf(room), index = plan.wallIndex;
    requireValue(index < outline.length, '參考牆段已不存在，請重新選擇。');
    const origin = outline[index], end = outline[(index + 1) % outline.length], width = distance(origin, end);
    const u = { x: (end.x - origin.x) / width, y: (end.y - origin.y) / width }, sign = signedArea(outline) > 0 ? 1 : -1;
    const v = { x: -u.y * sign, y: u.x * sign };
    const depth = Math.max(...outline.map(point => (point.x - origin.x) * v.x + (point.y - origin.y) * v.y));
    return { origin: copyPoint(origin), u, v, width, depth, reference: 'wall', wallIndex: index };
  }
  function axisPositions(axis, size, label) {
    const usable = size - axis.start - axis.end;
    requireValue(usable >= -EPS, label + '首末退距總和超過可用長度。');
    if (axis.mode === 'margins') {
      requireValue(axis.count === 1 || usable > EPS, label + '可用長度為零，無法排列多盞燈。');
      const spacing = axis.count === 1 ? null : usable / (axis.count - 1);
      return { values: Array.from({ length: axis.count }, (_, index) => axis.count === 1 ? axis.start + usable / 2 : axis.start + index * spacing), spacing };
    }
    const extent = axis.spacing * (axis.count - 1);
    requireValue(extent <= usable + EPS, label + '固定間距與數量超過可用長度，請減少數量、間距或退距。');
    const start = axis.anchor === 'start' ? axis.start : axis.anchor === 'end' ? size - axis.end - extent : axis.start + (usable - extent) / 2;
    return { values: Array.from({ length: axis.count }, (_, index) => start + index * axis.spacing), spacing: axis.count === 1 ? null : axis.spacing };
  }
  function generatedCoordinate(value, limit) {
    const result = rounded(value);
    // Generated rounding may cross an exact outer boundary. Normalize only
    // that tiny overflow; manual coordinates keep their strict bounds check.
    if (result < 0 && result >= -EPS) return 0;
    if (result > limit && result <= limit + EPS) return limit;
    return result;
  }
  function generate(rawRoom, rawPlan) {
    const result = { points: [], rejected: [], xSpacing: null, ySpacing: null, requested: 0, total: 0, frame: null, errors: [] };
    try {
      const room = sanitizeRoom(rawRoom), plan = sanitizePlan(rawPlan);
      result.requested = plan.x.count * plan.y.count;
      const frame = planFrame(room, plan);
      result.frame = frame;
      const x = axisPositions(plan.x, frame.width, '橫向'), y = axisPositions(plan.y, frame.depth, '縱向');
      result.xSpacing = x.spacing === null ? null : rounded(x.spacing);
      result.ySpacing = y.spacing === null ? null : rounded(y.spacing);
      y.values.forEach((v, row) => x.values.forEach((u, col) => {
        const point = { x: generatedCoordinate(frame.origin.x + frame.u.x * u + frame.v.x * v, room.width), y: generatedCoordinate(frame.origin.y + frame.u.y * u + frame.v.y * v, room.depth), row, col };
        const issue = issueAt(room, point, plan);
        if (issue) result.rejected.push({ ...point, reason: issue.message });
        else {
          requireValue(!result.points.some(other => distance(other, point) < MIN_LAMP_SPACING), '燈位間距過小而重疊，請增加間距或減少燈數。');
          result.points.push(point);
        }
      }));
      result.total = result.points.length;
    } catch (error) { result.points = []; result.rejected = []; result.total = 0; result.errors.push(error.message); }
    return result;
  }
  return Object.freeze({ MIN_LAMP_SPACING, sanitizeRoom, sanitizePlan, vertices, area, contains, polygonContainsSegment, wallDistance, obstaclePolygon, placementIssue, placementIssues, makeLRoom, setEdgeLength, resizeRoom, generate });
});
