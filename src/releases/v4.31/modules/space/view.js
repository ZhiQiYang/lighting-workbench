(function (root, factory) {
  'use strict';
  const commonJS = typeof module === 'object' && module.exports;
  const api = factory(commonJS ? require('./model.js') : root.SpaceModel,
    commonJS ? require('../shared/room-geometry.js') : root.RoomGeometry,
    commonJS ? require('./wall-geometry.js') : root.SpaceWallGeometry,
    commonJS ? require('./depth-order.js') : root.SpaceDepthOrder,
    commonJS ? require('./downlight.js') : root.SpaceDownlight,
    commonJS ? require('../shared/lamp-numbers.js') : root.LampNumbers);
  if (commonJS) module.exports = api;
  if (root) root.SpaceView = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Model, Geometry, WallGeometry, DepthOrder, Downlight, LampNumbers) {
  'use strict';

  const EPS = 1e-7, INK = '#183249', MUTED = '#587082', ACCENT = '#087f8c';
  const escape = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const round = value => Math.round(value * 1000) / 1000;
  const number = (value, fallback) => Number.isFinite(value) ? value : fallback;
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const point = (x, y, z = 0) => ({ x, y, z });
  const measure = value => round(value).toLocaleString('en-US', { maximumFractionDigits: 3 }) + ' m';
  function el(tag, attributes, content = '') {
    const attrs = Object.entries(attributes || {}).filter(([, value]) => value !== undefined && value !== null)
      .map(([key, value]) => ' ' + key + '="' + escape(typeof value === 'number' ? round(value) : value) + '"').join('');
    return '<' + tag + attrs + '>' + content + '</' + tag + '>';
  }
  const pstr = p => round(p.x) + ',' + round(p.y);
  const path = points => points.map((p, i) => (i ? 'L' : 'M') + pstr(p)).join('');
  const polygon = (points, attrs) => el('polygon', { points: points.map(pstr).join(' '), ...attrs });
  const title = value => el('title', {}, escape(value));
  function text(p, value, attrs) {
    return el('text', { x: p.x, y: p.y, fill: INK, 'font-size': 13, 'font-weight': 500, 'text-anchor': 'middle',
      'dominant-baseline': 'middle', 'pointer-events': 'none', ...attrs }, escape(value));
  }
  function stroke(points, color = '#9aafbd', width = 1, attrs) {
    return el('path', { d: path(points), fill: 'none', stroke: color, 'stroke-width': width, 'stroke-linecap': 'round',
      'stroke-linejoin': 'round', 'pointer-events': 'none', ...attrs });
  }
  function shade(hex, multiplier) {
    const clean = /^#[0-9a-fA-F]{6}$/.test(hex) ? hex : '#e7edf5';
    return '#' + [1, 3, 5].map(index => clamp(Math.round(parseInt(clean.slice(index, index + 2), 16) * multiplier), 0, 255).toString(16).padStart(2, '0')).join('');
  }
  function camera(options = {}) {
    return { yaw: number(options.yaw, -.65), pitch: clamp(number(options.pitch, .6), -Math.PI / 2, Math.PI / 2) };
  }
  const lampState = lamp => lamp?.isOn === true ? 'on' : lamp?.isOn === false ? 'off' : 'unknown';
  const lampStatus = lamp => lamp?.isOn === true ? '亮' : lamp?.isOn === false ? '未亮' : '亮滅無法判定';
  const lampTitle = lamp => (LampNumbers.label(lamp) || '崁燈') + ' · ' + lampStatus(lamp);
  // Orthographic projection uses an orthonormal camera basis. Depth increases
  // towards the viewer, allowing a stable far-to-near painter ordering.
  function projection(options = {}) {
    const c = camera(options), cos = Math.cos(c.yaw), sin = Math.sin(c.yaw), cp = Math.cos(c.pitch), sp = Math.sin(c.pitch);
    return p => {
      const horizontal = sin * p.x + cos * p.y, z = number(p.z, 0);
      return { x: cos * p.x - sin * p.y, y: sp * horizontal - cp * z, depth: cp * horizontal + sp * z };
    };
  }
  function project(p, options = {}) { return projection(options)(p); }
  function at(wall, u, z, out = 0) {
    return point(wall.start.x + wall.ux * u + wall.nx * out, wall.start.y + wall.uy * u + wall.ny * out, z);
  }
  function rectangle(wall, x0, x1, z0, z1, out = 0) {
    return [at(wall, x0, z0, out), at(wall, x1, z0, out), at(wall, x1, z1, out), at(wall, x0, z1, out)];
  }
  function validOpenings(model, wall) {
    return model.openings.filter(item => item.wallIndex === wall.index && Number.isFinite(item.offset) && Number.isFinite(item.width) &&
      Number.isFinite(item.height) && Number.isFinite(item.sill) && item.width > 0 && item.height > 0 && item.offset >= -EPS &&
      item.sill >= -EPS && item.offset + item.width <= wall.length + EPS && item.sill + item.height <= model.height + EPS);
  }
  function openingRect(item) { return { x0: item.offset, x1: item.offset + item.width, z0: item.sill, z1: item.sill + item.height }; }
  function endpointOpenings(openings, wall, u) {
    return openings.filter(item => u === 0 ? item.offset <= EPS : item.offset + item.width >= wall.length - EPS);
  }
  function solidIntervals(length, removed) {
    const pieces = [];
    let cursor = 0;
    for (const [start, end] of removed.slice().sort((a, b) => a[0] - b[0])) {
      const a = clamp(start, 0, length), b = clamp(end, 0, length);
      if (a > cursor + EPS) pieces.push([cursor, a]);
      cursor = Math.max(cursor, b);
    }
    if (cursor < length - EPS) pieces.push([cursor, length]);
    return pieces;
  }
  function visibleWall(wall, opts) {
    const cutaway = opts.cutawayWalls === undefined ? opts.ceiling === 'cutaway' : Boolean(opts.cutawayWalls);
    if (!cutaway || wall.index === opts.selectedWall || opts.selectedOpeningWall === wall.index) return true;
    const c = camera(opts), normal = Math.sin(c.yaw) * wall.nx + Math.cos(c.yaw) * wall.ny;
    return normal < .03;
  }
  function jointFaces(walls, model, opts, joints, openingsByWall) {
    const faces = [], height = model.height;
    for (const joint of joints) {
      const wall = walls[joint.wallIndex], neighbor = walls[joint.neighbor];
      if (!visibleWall(wall, opts)) continue;
      const removed = endpointOpenings(openingsByWall[wall.index], wall, joint.u).map(item => [item.sill, item.sill + item.height]);
      const neighborGaps = visibleWall(neighbor, opts) ? endpointOpenings(openingsByWall[neighbor.index], neighbor, joint.neighborU).map(item => [item.sill, item.sill + item.height]) : [[0, height]];
      const color = shade(model.wallColor, .9 + .1 * Math.abs(wall.nx));
      const pointsAt = z => joint.points.map(p => point(p.x, p.y, z));
      const addSide = (edge, z0, z1) => {
        const a = joint.points[edge], b = joint.points[(edge + 1) % joint.points.length];
        faces.push({ kind: 'wall-joint', wallIndex: wall.index, color: shade(color, .94),
          points: [point(a.x, a.y, z0), point(b.x, b.y, z0), point(b.x, b.y, z1), point(a.x, a.y, z1)] });
      };
      for (const [z0, z1] of solidIntervals(height, removed)) {
        addSide(joint.outerEdge, z0, z1);
        // The bisector is a real exposed cap only if the neighboring half is
        // cut away or removed by an opening at this height.
        for (const [a, b] of neighborGaps) {
          const lower = Math.max(a, z0), upper = Math.min(b, z1);
          if (upper - lower > EPS) addSide(joint.seamEdge, lower, upper);
        }
        for (const z of [z0, z1]) faces.push({ kind: z === z0 ? 'wall-joint-bottom' : 'wall-joint-top', wallIndex: wall.index,
          color: shade(model.wallColor, z === z0 ? .83 : 1.04), points: pointsAt(z),
          edges: joint.points.map((_, i) => i === joint.outerEdge || i === joint.seamEdge && neighborGaps.some(([a, b]) => z >= a - EPS && z <= b + EPS)) });
      }
    }
    return faces;
  }
  function prepareScene(rawRoom, rawModel) {
    const room = Geometry.sanitizeRoom(rawRoom), model = Model.sanitize(rawModel, room), walls = Model.walls(room);
    // sanitize reconciles the reference outline to the current room. All
    // internal views share these validated coordinates and wall directions.
    return { model, walls, vertices: model.referenceOutline };
  }
  function mesh(rawRoom, rawModel, options = {}) { return buildMesh(prepareScene(rawRoom, rawModel), options); }
  // Rectangular wall cells are disjoint from every opening. Reveals connect
  // inside and outside surfaces, so doors/windows are true holes in the mesh.
  function buildMesh({ model, walls, vertices }, options) {
    const opts = { ceiling: 'cutaway', ...options };
    opts.selectedOpeningWall = model.openings.find(item => item.id === opts.selectedOpening)?.wallIndex;
    const faces = [], height = model.height, thickness = model.wallThickness;
    const joints = WallGeometry.joints(walls, thickness), openingsByWall = walls.map(wall => validOpenings(model, wall));
    const add = (kind, points, attrs = {}) => faces.push({ kind, points, ...attrs });
    add('floor', vertices.map(p => point(p.x, p.y)), { color: model.floorColor, opacity: 1 });
    for (const wall of walls) {
      if (!visibleWall(wall, opts)) continue;
      const openings = openingsByWall[wall.index], cuts = [...new Set([0, wall.length, ...openings.flatMap(item => [item.offset, item.offset + item.width])])].sort((a, b) => a - b);
      const color = shade(model.wallColor, .9 + .1 * Math.abs(wall.nx));
      for (let i = 0; i < cuts.length - 1; i++) {
        const x0 = cuts[i], x1 = cuts[i + 1], middle = (x0 + x1) / 2;
        if (x1 - x0 <= EPS) continue;
        const intervals = openings.filter(item => middle > item.offset - EPS && middle < item.offset + item.width + EPS)
          .map(item => [item.sill, item.sill + item.height]);
        for (const [z0, z1] of solidIntervals(height, intervals)) {
          const local = { x0, x1, z0, z1 };
          add('wall', rectangle(wall, x0, x1, z0, z1), { wallIndex: wall.index, color, local });
          add('wall-exterior', rectangle(wall, x0, x1, z0, z1, thickness), { wallIndex: wall.index, color: shade(color, .94), local });
        }
      }
      // Caps exist only where there is solid wall beside them. An opening
      // touching the top or either end must stay open through the full depth.
      for (const z of [0, height]) {
        const removed = openings.filter(item => z === 0 ? item.sill <= EPS : item.sill + item.height >= height - EPS)
          .map(item => [item.offset, item.offset + item.width]);
        for (const [x0, x1] of solidIntervals(wall.length, removed)) add(z === 0 ? 'wall-bottom' : 'wall-top',
          WallGeometry.strip(wall, x0, x1, thickness).map(p => point(p.x, p.y, z)),
          { wallIndex: wall.index, color: shade(model.wallColor, z === 0 ? .83 : 1.04), local: { x0, x1, z0: z, z1: z },
            edges: [true, !joints.some(joint => joint.wallIndex === wall.index && Math.abs(joint.u - x1) < EPS), true,
              !joints.some(joint => joint.wallIndex === wall.index && Math.abs(joint.u - x0) < EPS)] });
      }
      for (const u of [0, wall.length]) {
        const removed = openings.filter(item => u === 0 ? item.offset <= EPS : item.offset + item.width >= wall.length - EPS)
          .map(item => [item.sill, item.sill + item.height]);
        for (const [z0, z1] of solidIntervals(height, removed)) add('wall-end',
          [at(wall, u, z0), at(wall, u, z1), at(wall, u, z1, thickness), at(wall, u, z0, thickness)],
          { wallIndex: wall.index, color: shade(color, .83), local: { x0: u, x1: u, z0, z1 } });
      }
      for (const item of openings) {
        const r = openingRect(item), metadata = { wallIndex: wall.index, openingId: item.id, color: shade(color, .83) };
        for (const u of [r.x0, r.x1]) if (u > EPS && u < wall.length - EPS) add('reveal', [at(wall, u, r.z0), at(wall, u, r.z1), at(wall, u, r.z1, thickness), at(wall, u, r.z0, thickness)], metadata);
        for (const z of [r.z0, r.z1]) if (z > EPS && z < height - EPS) add('reveal', [at(wall, r.x0, z), at(wall, r.x1, z), at(wall, r.x1, z, thickness), at(wall, r.x0, z, thickness)], metadata);
        if (item.type === 'window') {
          add('window', rectangle(wall, r.x0, r.x1, r.z0, r.z1, thickness / 2), { wallIndex: wall.index, openingId: item.id, color: '#a9dbe5', opacity: .4 });
          const frame = Math.min(.04, item.width / 6, item.height / 6), frameData = { wallIndex: wall.index, openingId: item.id, color: '#f5fbfd' };
          add('frame', rectangle(wall, r.x0, r.x0 + frame, r.z0, r.z1, -.003), frameData);
          add('frame', rectangle(wall, r.x1 - frame, r.x1, r.z0, r.z1, -.003), frameData);
          add('frame', rectangle(wall, r.x0, r.x1, r.z0, r.z0 + frame, -.003), frameData);
          add('frame', rectangle(wall, r.x0, r.x1, r.z1 - frame, r.z1, -.003), frameData);
          if (item.width >= .5) add('frame', rectangle(wall, (r.x0 + r.x1 - frame) / 2, (r.x0 + r.x1 + frame) / 2, r.z0, r.z1, -.004), frameData);
        } else {
          const right = item.hinge === 'right', hinge = at(wall, right ? r.x1 : r.x0, 0, -.01), angle = number(item.openAngle, 35) * Math.PI / 180;
          const direction = right ? -1 : 1, dx = wall.ux * Math.cos(angle) * direction - wall.nx * Math.sin(angle), dy = wall.uy * Math.cos(angle) * direction - wall.ny * Math.sin(angle);
          add('door', [hinge, point(hinge.x + dx * item.width, hinge.y + dy * item.width),
            point(hinge.x + dx * item.width, hinge.y + dy * item.width, item.height), point(hinge.x, hinge.y, item.height)],
          { wallIndex: wall.index, openingId: item.id, color: '#cfbda6' });
        }
      }
    }
    faces.push(...jointFaces(walls, model, opts, joints, openingsByWall));
    if (opts.ceiling !== 'cutaway') {
      const opacity = opts.ceiling === 'transparent' ? .2 : 1;
      add('ceiling', vertices.map(p => point(p.x, p.y, height + model.ceiling.thickness)), { color: model.ceiling.color, opacity });
      for (const wall of walls) add('ceiling-edge', rectangle(wall, 0, wall.length, height, height + model.ceiling.thickness),
        { color: shade(model.ceiling.color, .9), opacity });
    }
    // Fixture surfaces share the room's world coordinates and depth ordering.
    // A complete opaque ceiling hides the recessed body in this overhead view.
    if (opts.showLamps && opts.ceiling !== 'solid') {
      if (opts.cameraInMotion) {
        const yaw = camera(opts).yaw;
        for (const lamp of opts.lamps || []) faces.push(...Downlight.motionGeometry(lamp, height, { yaw, state: lampState(lamp) }));
      } else {
        const toCamera = projection(opts), top = height + Math.max(model.ceiling.thickness, Downlight.SPEC.bodyHeight);
        const bounds = [...vertices.flatMap(p => [point(p.x, p.y), point(p.x, p.y, top)]), ...faces.flatMap(face => face.points)];
        const scale = viewport(opts, bounds.map(toCamera)).scale;
        const segments = Downlight.segmentsForRadius(Downlight.SPEC.outerDiameter / 2 * scale);
        for (const lamp of opts.lamps || []) faces.push(...Downlight.geometry(lamp, height, { state: lampState(lamp), segments }));
      }
    }
    return faces;
  }
  function viewport(options, points) {
    const width = clamp(number(options.width, 1000), 280, 4000), height = clamp(number(options.height, 700), 220, 3000);
    // Dimension text lives outside the modeled surface. Reserve its real
    // screen-space extent even on a narrow or short viewport.
    const padding = options.showDimensions === false ? (width < 500 ? 36 : 52) : 70;
    const xs = points.map(p => p.x), ys = points.map(p => p.y);
    const bounds = { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
    const scale = Math.min((width - padding * 2) / Math.max(.1, bounds.maxX - bounds.minX), (height - padding * 2) / Math.max(.1, bounds.maxY - bounds.minY)) * clamp(number(options.zoom, 1), .2, 6);
    const centerX = (bounds.minX + bounds.maxX) / 2, centerY = (bounds.minY + bounds.maxY) / 2;
    const transform = p => ({ x: width / 2 + (p.x - centerX) * scale + number(options.panX, 0),
      y: height / 2 + (p.y - centerY) * scale + number(options.panY, 0) });
    return { width, height, scale, transform };
  }
  function dimension(a, b, label, offset = 24, attrs = {}) {
    const dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy);
    if (length < 2) return '';
    const nx = -dy / length, ny = dx / length, shift = p => ({ x: p.x + nx * offset, y: p.y + ny * offset });
    const x = shift(a), y = shift(b), tick = p => [{ x: p.x - nx * 4 - dx / length * 2, y: p.y - ny * 4 - dy / length * 2 },
      { x: p.x + nx * 4 + dx / length * 2, y: p.y + ny * 4 + dy / length * 2 }];
    return el('g', { class: 'space-dimension', 'pointer-events': 'none' },
      stroke([a, { x: x.x + nx * 5, y: x.y + ny * 5 }], '#a8bac6', .8) + stroke([b, { x: y.x + nx * 5, y: y.y + ny * 5 }], '#a8bac6', .8) +
      stroke([x, y], MUTED, .9) + stroke(tick(x), MUTED, 1) + stroke(tick(y), MUTED, 1) +
      text({ x: (x.x + y.x) / 2 + nx * 11, y: (x.y + y.y) / 2 + ny * 11 }, label, { fill: MUTED, 'font-size': 12, 'paint-order': 'stroke', stroke: '#f8fafc', 'stroke-width': 4, 'stroke-linejoin': 'round', ...attrs }));
  }
  function targetLabel(p, label, attributes, selected) {
    const width = Math.max(32, Array.from(label).length * 10 + 18);
    return el('g', { ...attributes, role: 'button', tabindex: 0, 'aria-label': label, 'aria-pressed': String(Boolean(selected)), class: 'space-object-label', cursor: 'pointer' },
      el('rect', { x: p.x - width / 2, y: p.y - 15, width, height: 30, rx: 6, fill: selected ? ACCENT : '#fff', 'fill-opacity': selected ? 1 : .94,
        stroke: selected ? ACCENT : '#b7cbd5', 'stroke-width': 1 }) + text(p, label, { fill: selected ? '#fff' : INK, 'font-size': 12, 'font-weight': 600 }));
  }
  function openingName(item) { return item.name || (item.type === 'door' ? '門' : '窗'); }
  function surfaceFaces(faces) {
    const result = [];
    let batch = null, planes = new Map();
    for (const face of faces) {
      // Only combine within a single BSP plane visit. Combining fragments
      // across intervening planes would reintroduce the occlusion defect.
      if (face.batch !== batch) { planes = new Map(); batch = face.batch; }
      const key = [face.kind, face.wallIndex, face.openingId, face.lampId, face.color, face.opacity].join(':');
      if (!planes.has(key)) {
        const plane = { ...face, cells: [], borders: [] };
        planes.set(key, plane); result.push(plane);
      }
      const plane = planes.get(key);
      plane.cells.push(face.points);
      if (face.kind !== 'wall' && face.kind !== 'wall-exterior') for (let i = 0; i < face.points.length; i++) {
        if (face.edges[i]) plane.borders.push([face.points[i], face.points[(i + 1) % face.points.length]]);
      }
    }
    return result;
  }
  // A camera-facing section shows the beam without adding opaque geometry.
  // Clip each side at the first wall crossed, including around a concave room.
  function lightCone(lamp, scene, yaw, id, screen) {
    const dx = Math.cos(yaw), dy = -Math.sin(yaw), radius = .62;
    const side = p => (p.x - lamp.x) * dx + (p.y - lamp.y) * dy;
    const depth = p => (p.y - lamp.y) * dx - (p.x - lamp.x) * dy;
    let left = -radius, right = radius;
    for (const wall of scene.walls) {
      const a = depth(wall.start), b = depth(wall.end);
      if (a * b > 0 || Math.abs(a - b) < EPS) continue;
      const distance = side(wall.start) + (side(wall.end) - side(wall.start)) * a / (a - b);
      if (distance < 0) left = Math.max(left, distance);
      else right = Math.min(right, distance);
    }
    const apex = point(lamp.x, lamp.y, scene.model.height);
    const floor = amount => point(lamp.x + amount * dx, lamp.y + amount * dy);
    const top = screen(apex), base = screen(floor(0));
    const stops = [[0, .42], [.56, .21], [1, .035]].map(([offset, opacity]) =>
      el('stop', { offset, 'stop-color': 'var(--glow)', 'stop-opacity': opacity })).join('');
    return {
      gradient: el('linearGradient', { id, gradientUnits: 'userSpaceOnUse', x1: top.x, y1: top.y, x2: base.x, y2: base.y }, stops),
      face: { kind: 'light-cone', lightCone: lamp.id, color: 'url(#' + id + ')',
        points: [apex, floor(left), floor(right)], edges: [false, false, false] }
    };
  }
  function floorLightPools(opts, screen, scale, scene) {
    const { pitch, yaw } = camera(opts);
    if (!opts.showLamps || opts.ceiling === 'solid' || pitch <= 0) return [];
    // This is a visual state cue on the floor plane, not a photometric beam.
    const radius = .7 * scale, depth = radius * Math.sin(pitch);
    return (opts.lamps || []).filter(lamp => lamp?.isOn === true && Number.isFinite(lamp.x) && Number.isFinite(lamp.y)).map((lamp, index) => {
      const center = screen(point(lamp.x, lamp.y));
      // A page can contain multiple previews. Different camera projections
      // must never reference a gradient located at another scene's coordinates.
      const id = 'space-floor-light-' + [center.x, center.y, radius, depth, index].map(v => Math.round(v * 1000)).join('-');
      const stops = el('stop', { offset: 0, 'stop-color': 'var(--glow-core)' }) +
        el('stop', { offset: .38, 'stop-color': 'var(--glow)', 'stop-opacity': .95 }) +
        el('stop', { offset: .7, 'stop-color': 'var(--glow)', 'stop-opacity': .52 }) +
        el('stop', { offset: 1, 'stop-color': 'var(--glow)', 'stop-opacity': 0 });
      const pool = { id, lampId: lamp.id, gradient: el('radialGradient', { id, gradientUnits: 'userSpaceOnUse', cx: 0, cy: 0, r: 1,
        gradientTransform: 'translate(' + pstr(center) + ') scale(' + round(radius) + ' ' + round(depth) + ')' }, stops) };
      if (opts.showLightCones) {
        const cone = lightCone(lamp, scene, yaw, id + '-cone', screen);
        pool.gradient += cone.gradient;
        pool.cone = cone.face;
      }
      return pool;
    });
  }
  function drawFaces(faces, screen, opts, pools = []) {
    let output = pools.length ? el('defs', {}, pools.map(pool => pool.gradient).join('')) : '';
    const c = camera(opts), direction = { x: Math.sin(c.yaw) * Math.cos(c.pitch), y: Math.cos(c.yaw) * Math.cos(c.pitch), z: Math.sin(c.pitch) };
    const visible = faces.filter(face => !face.oneSided || face.normal.x * direction.x + face.normal.y * direction.y + face.normal.z * direction.z > EPS);
    const ordered = surfaceFaces(DepthOrder.order(visible, direction));
    for (const face of ordered) {
      const selected = face.openingId ? face.openingId === opts.selectedOpening : face.wallIndex !== undefined && face.wallIndex === opts.selectedWall;
      // Neighboring opaque facets share exact edges, but separate SVG fills
      // can leave antialias hairlines. A subpixel stroke in the same material
      // covers those gaps; transparent room surfaces keep their original fill.
      const seal = face.lampId !== undefined && (face.opacity ?? 1) === 1;
      const litHousing = opts.mode === '3d' && face.lampState === 'on';
      const color = litHousing && face.kind === 'lamp-body-top' ? 'var(--glow-core)' :
        litHousing && face.kind === 'lamp-body' ? 'var(--glow)' : face.color;
      const litCap = litHousing && face.kind === 'lamp-body-top';
      const attributes = { fill: color, 'fill-opacity': face.opacity ?? 1, stroke: litCap ? 'var(--glow)' : seal ? color : 'none', 'stroke-width': litCap ? 2.5 : seal ? .4 : undefined,
        'stroke-linejoin': 'round', 'data-space-part': face.kind, 'data-space-wall': face.wallIndex, 'data-space-opening': face.openingId,
        'data-space-lamp': face.lampId, 'data-lamp-state': face.lampState,
        'data-light-cone': face.lightCone,
        'pointer-events': face.lampId !== undefined || face.lightCone !== undefined ? 'none' : undefined,
        cursor: face.wallIndex !== undefined ? 'pointer' : undefined };
      const outline = face.cells.map(points => path(points.map(screen)) + 'Z').join('');
      output += el('path', { d: outline, 'fill-rule': 'nonzero', ...attributes }, face.lampId !== undefined ? title(face.lampName) : '');
      // Paint only the floor pieces in this depth-order visit. Door leaves,
      // foreground walls and a transparent ceiling still cover the light.
      if (face.kind === 'floor') for (const pool of pools) {
        output += el('path', { d: outline, fill: 'url(#' + pool.id + ')', 'data-floor-light': pool.lampId, 'pointer-events': 'none' });
      }
      if (face.borders.length) output += el('path', { d: face.borders.map(points => path(points.map(screen))).join(''), fill: 'none',
        stroke: selected ? ACCENT : face.kind === 'floor' ? '#aebfc8' : '#8ea6b5', 'stroke-width': selected ? 1.7 : .8,
        'stroke-opacity': face.opacity ?? 1, 'stroke-linejoin': 'round', 'pointer-events': 'none' });
    }
    return output;
  }
  function lampIdentityLabels(opts, view, projectPoint) {
    if (!opts.showLamps || opts.previewVariant) return '';
    const lamps = opts.lamps || [], counts = new Map();
    for (const lamp of lamps) counts.set(lamp.name, (counts.get(lamp.name) || 0) + 1);
    let output = '';
    for (const lamp of lamps) {
      const duplicate = counts.get(lamp.name) > 1;
      if ((!duplicate && opts.mode !== 'plan') || !Number.isFinite(lamp.x) || !Number.isFinite(lamp.y)) continue;
      const p = projectPoint(lamp);
      if (p.x < 0 || p.x > view.width || p.y < 0 || p.y > view.height) continue;
      const name = Array.from(lamp.name || '');
      const label = duplicate
        ? LampNumbers.label(name.length > 6 ? { ...lamp, name: name.slice(0, 5).join('') + '…' } : lamp)
        : String(lamp.number ?? '');
      if (!label) continue;
      // Keep long names out of the way of the fixtures; the inspector shows their full names.
      const margin = Math.min(view.width / 2, Array.from(label).length * 6 + 3);
      const anchor = { x: clamp(p.x, margin, view.width - margin), y: p.y + 24 > view.height ? p.y - 16 : p.y + 16 };
      output += text(anchor, label, { 'data-space-lamp-name': lamp.id, 'font-size': 12, 'font-weight': 700,
        fill: 'var(--ink, #f8fafc)', stroke: 'var(--desk, #07111e)', 'stroke-width': 3, 'stroke-linejoin': 'round', 'paint-order': 'stroke' });
    }
    return output;
  }
  function draw3D(scene, opts) {
    const { model, walls, vertices } = scene, faces = buildMesh(scene, opts), selectedOpening = model.openings.find(item => item.id === opts.selectedOpening);
    const corners = [...vertices.flatMap(p => [point(p.x, p.y), point(p.x, p.y, model.height + model.ceiling.thickness)]), ...faces.flatMap(face => face.points)];
    const toCamera = projection(opts), view = viewport(opts, corners.map(toCamera)), screen = p => view.transform(toCamera(p));
    const pools = floorLightPools(opts, screen, view.scale, scene);
    for (const pool of pools) if (pool.cone) faces.push(pool.cone);
    let output = drawFaces(faces, screen, opts, pools);
    // Hidden front walls remain discoverable through their floor boundary and
    // numbered buttons, without filling the cutaway with invisible hit planes.
    for (const wall of walls) {
      const a = screen(at(wall, 0, 0)), b = screen(at(wall, wall.length, 0));
      output += el('path', { d: path([a, b]), fill: 'none', stroke: wall.index === opts.selectedWall ? ACCENT : '#849eaf',
        'stroke-width': wall.index === opts.selectedWall ? 3 : 2, 'data-space-wall': wall.index, cursor: 'pointer' });
      const middle = screen(at(wall, wall.length / 2, .08, model.wallThickness + .12));
      output += targetLabel(middle, '牆 ' + (wall.index + 1), { 'data-space-wall': wall.index }, wall.index === opts.selectedWall);
    }
    if (selectedOpening && selectedOpening.wallIndex !== null) {
      const wall = walls[selectedOpening.wallIndex];
      if (wall) {
        const r = openingRect(selectedOpening);
        output += stroke([...rectangle(wall, r.x0, r.x1, r.z0, r.z1, -.015), at(wall, r.x0, r.z0, -.015)].map(screen), ACCENT, 2.5);
        output += targetLabel(screen(at(wall, (r.x0 + r.x1) / 2, r.z1 + .16, -.03)), openingName(selectedOpening), { 'data-space-opening': selectedOpening.id }, true);
      }
    }
    if (opts.showDimensions !== false) {
      const wall = walls[Number.isInteger(opts.selectedWall) ? opts.selectedWall : 0];
      if (wall) {
        output += dimension(screen(at(wall, 0, 0, model.wallThickness)), screen(at(wall, wall.length, 0, model.wallThickness)), measure(wall.length), 34);
        output += dimension(screen(at(wall, wall.length, 0)), screen(at(wall, wall.length, model.height)), measure(model.height), 30);
      }
    }
    if (opts.ceiling !== 'solid') output += lampIdentityLabels(opts, view, lamp => screen(point(lamp.x, lamp.y, model.height)));
    return { view, output };
  }
  function drawPlan({ model, walls, vertices }, opts) {
    const joints = WallGeometry.joints(walls, model.wallThickness);
    const openingsByWall = walls.map(wall => validOpenings(model, wall));
    const wallExtents = [...walls.flatMap(wall => WallGeometry.strip(wall, 0, wall.length, model.wallThickness)), ...joints.flatMap(joint => joint.points)];
    const view = viewport(opts, [...vertices, ...wallExtents]), screen = view.transform;
    let output = polygon(vertices.map(screen), { fill: model.floorColor, 'fill-opacity': .3, stroke: '#a4b9c5', 'stroke-width': 1 });
    for (const joint of joints) {
      if (endpointOpenings(openingsByWall[joint.wallIndex], walls[joint.wallIndex], joint.u).length) continue;
      output += polygon(joint.points.map(screen), { fill: joint.wallIndex === opts.selectedWall ? ACCENT : '#738f9f', stroke: 'none',
        'data-space-part': 'plan-wall-joint', 'data-space-wall': joint.wallIndex, cursor: 'pointer' });
    }
    for (const wall of walls) {
      const a = screen(wall.start), b = screen(wall.end), openings = openingsByWall[wall.index].sort((a, b) => a.offset - b.offset);
      const selected = wall.index === opts.selectedWall, wallWidth = model.wallThickness * view.scale;
      // In plan the actual opening intervals replace, rather than overpaint,
      // the corresponding solid wall segments.
      for (const [u0, u1] of solidIntervals(wall.length, openings.map(item => [item.offset, item.offset + item.width]))) output += polygon(WallGeometry.strip(wall, u0, u1, model.wallThickness).map(screen),
        { fill: selected ? ACCENT : '#738f9f', stroke: 'none', 'data-space-part': 'plan-wall', 'data-space-wall': wall.index, cursor: 'pointer' });
      // Label position follows the exterior normal, independent of winding.
      const mid = screen(at(wall, wall.length / 2, 0, model.wallThickness + .25));
      output += targetLabel(mid, '牆 ' + (wall.index + 1), { 'data-space-wall': wall.index }, selected);
      if (opts.showDimensions !== false && (selected || walls.length <= 6)) {
        const normal = { x: wall.nx, y: wall.ny }, leftNormal = { x: -(b.y - a.y), y: b.x - a.x };
        const sign = normal.x * leftNormal.x + normal.y * leftNormal.y > 0 ? 1 : -1;
        output += dimension(a, b, measure(wall.length), sign * 42);
      }
      for (const item of openings) {
        const a = screen(at(wall, item.offset, 0)), b = screen(at(wall, item.offset + item.width, 0)), active = item.id === opts.selectedOpening;
        const attrs = { 'data-space-opening': item.id, 'data-space-wall': wall.index, role: 'button', tabindex: 0,
          'aria-label': openingName(item) + '，' + measure(item.width), 'aria-pressed': String(active), cursor: 'pointer' };
        let contents = '';
        if (item.type === 'window') {
          const glass = [screen(at(wall, item.offset, 0, model.wallThickness / 2)), screen(at(wall, item.offset + item.width, 0, model.wallThickness / 2))];
          contents += el('path', { d: path(glass), fill: 'none', stroke: active ? ACCENT : '#62aabe', 'stroke-width': Math.max(2, Math.min(4, wallWidth * .35)), 'data-space-part': 'plan-window' });
          contents += stroke(glass, '#eefbff', 1);
        } else {
          const right = item.hinge === 'right', angle = number(item.openAngle, 35) * Math.PI / 180, hinge = right ? b : a;
          const direction = right ? -1 : 1, tipWorld = at(wall, right ? item.offset + item.width : item.offset, 0);
          tipWorld.x += (wall.ux * Math.cos(angle) * direction - wall.nx * Math.sin(angle)) * item.width;
          tipWorld.y += (wall.uy * Math.cos(angle) * direction - wall.ny * Math.sin(angle)) * item.width;
          const tip = screen(tipWorld);
          contents += el('path', { d: path([hinge, tip]), fill: 'none', stroke: active ? ACCENT : '#a48964', 'stroke-width': 3 });
          // The projected sweep is sampled in world space so CW and CCW
          // footprints and either hinge share exactly the same geometry.
          const arc = [];
          for (let step = 0; step <= 14; step++) {
            const t = angle * step / 14, p = at(wall, right ? item.offset + item.width : item.offset, 0);
            p.x += (wall.ux * Math.cos(t) * direction - wall.nx * Math.sin(t)) * item.width;
            p.y += (wall.uy * Math.cos(t) * direction - wall.ny * Math.sin(t)) * item.width;
            arc.push(screen(p));
          }
          contents += stroke(arc, active ? ACCENT : '#b3a18a', 1, { 'stroke-dasharray': '3 3' });
          contents += el('path', { d: path([a, b]), fill: 'none', stroke: 'transparent', 'stroke-width': Math.max(12, wallWidth) });
        }
        output += el('g', attrs, title(openingName(item)) + contents);
      }
    }
    if (opts.showLamps) for (const lamp of opts.lamps || []) if (lamp && Number.isFinite(lamp.x) && Number.isFinite(lamp.y)) {
      const fixture = Downlight.plan(lamp, { state: lampState(lamp), segments: Downlight.segmentsForRadius(Downlight.SPEC.outerDiameter / 2 * view.scale) });
      if (!fixture) continue;
      output += el('g', { 'data-space-lamp': lamp.id, 'data-lamp-state': fixture.lampState, 'pointer-events': 'none' }, title(lampTitle(lamp)) +
        polygon(fixture.outer.map(screen), { fill: fixture.colors.trim, stroke: '#8ea6b5', 'stroke-width': .8, 'data-space-part': 'lamp-plan-trim' }) +
        polygon(fixture.aperture.map(screen), { fill: fixture.colors.reflector, stroke: 'none' }) +
        polygon(fixture.emitter.map(screen), { fill: fixture.colors.emitter, stroke: 'none', 'data-space-part': 'lamp-plan-emitter' }));
    }
    const selected = model.openings.find(item => item.id === opts.selectedOpening), wall = selected && walls[selected.wallIndex];
    if (wall) output += targetLabel(screen(at(wall, selected.offset + selected.width / 2, 0, -.28)), openingName(selected), { 'data-space-opening': selected.id }, true);
    output += lampIdentityLabels(opts, view, screen);
    return { view, output };
  }
  function drawElevation({ model, walls }, opts) {
    const chosen = model.openings.find(item => item.id === opts.selectedOpening);
    const wall = walls[Number.isInteger(opts.selectedWall) ? opts.selectedWall : chosen?.wallIndex] || walls[0];
    const view = viewport(opts, [{ x: 0, y: -model.ceiling.thickness }, { x: wall.length, y: model.height }]);
    const screen = (u, z) => view.transform({ x: u, y: model.height - z });
    const rectPoints = (x0, x1, z0, z1) => [screen(x0, z0), screen(x1, z0), screen(x1, z1), screen(x0, z1)];
    let output = polygon(rectPoints(0, wall.length, 0, model.height), { fill: model.wallColor, stroke: ACCENT, 'stroke-width': 2, 'data-space-wall': wall.index });
    output += polygon(rectPoints(0, wall.length, model.height, model.height + model.ceiling.thickness), { fill: model.ceiling.color, stroke: '#9eb2bf', 'stroke-width': 1 });
    for (const item of model.openings.filter(item => item.wallIndex === wall.index)) {
      const r = openingRect(item), selected = item.id === opts.selectedOpening;
      const valid = r.x0 >= -EPS && r.x1 <= wall.length + EPS && r.z0 >= -EPS && r.z1 <= model.height + EPS;
      const fill = item.type === 'window' ? '#d2edf3' : '#eee5d9', color = valid ? selected ? ACCENT : '#7d929d' : '#b63737';
      let content = polygon(rectPoints(r.x0, r.x1, r.z0, r.z1), { fill, stroke: color, 'stroke-width': selected ? 2.5 : 1.5, 'stroke-dasharray': valid ? undefined : '5 3' });
      if (item.type === 'window') {
        content += stroke([screen((r.x0 + r.x1) / 2, r.z0), screen((r.x0 + r.x1) / 2, r.z1)], '#fff', 3);
        content += stroke([screen(r.x0, (r.z0 + r.z1) / 2), screen(r.x1, (r.z0 + r.z1) / 2)], '#fff', 3);
      } else {
        const handle = screen(item.hinge === 'right' ? r.x0 + Math.min(.1, item.width * .2) : r.x1 - Math.min(.1, item.width * .2), Math.min(1, item.height * .5));
        content += el('circle', { cx: handle.x, cy: handle.y, r: 3.5, fill: '#7f6b53' });
      }
      const center = screen((r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2);
      content += text({ x: center.x, y: center.y - 10 }, openingName(item), { fill: color, 'font-size': 13, 'font-weight': 650 });
      content += text({ x: center.x, y: center.y + 10 }, measure(item.width) + ' × ' + measure(item.height), { fill: color, 'font-size': 11 });
      output += el('g', { 'data-space-opening': item.id, 'data-space-wall': wall.index, role: 'button', tabindex: 0,
        'aria-label': openingName(item) + '，寬 ' + measure(item.width) + '，高 ' + measure(item.height), 'aria-pressed': String(selected), cursor: 'pointer' }, content);
      if (selected && opts.showDimensions !== false) {
        if (item.offset > EPS) output += dimension(screen(0, 0), screen(item.offset, 0), '距起點 ' + measure(item.offset), 26);
        output += dimension(screen(r.x0, r.z1), screen(r.x1, r.z1), measure(item.width), -24);
        output += dimension(screen(r.x1, r.z0), screen(r.x1, r.z1), measure(item.height), 23);
        if (item.sill > EPS) output += dimension(screen(r.x0, 0), screen(r.x0, item.sill), '窗台 ' + measure(item.sill), -24);
      }
    }
    if (opts.showDimensions !== false) {
      output += dimension(screen(0, 0), screen(wall.length, 0), '牆 ' + (wall.index + 1) + ' · ' + measure(wall.length), 52);
      output += dimension(screen(0, 0), screen(0, model.height), measure(model.height), -36);
    }
    const start = screen(0, 0), end = screen(wall.length, 0);
    output += text({ x: start.x, y: start.y + 16 }, '起點', { fill: MUTED, 'font-size': 11 });
    output += text({ x: end.x, y: end.y + 16 }, '終點', { fill: MUTED, 'font-size': 11 });
    return { view, output };
  }
  function render(rawRoom, rawModel, options = {}) {
    const scene = prepareScene(rawRoom, rawModel);
    const opts = { mode: '3d', ceiling: 'cutaway', ...options };
    const result = opts.mode === 'plan' ? drawPlan(scene, opts) : opts.mode === 'elevation' ? drawElevation(scene, opts) : draw3D(scene, opts);
    const labels = { '3d': '房間三維模型', plan: '房間平面圖', elevation: '牆面正視圖' };
    const variant = opts.previewVariant;
    const preview = variant === 'mobile' || variant === 'desktop';
    const label = labels[opts.mode] || labels['3d'];
    const drawing = preview
      ? result.output.replace(/\s(?:role="button"|tabindex="[^"]*"|aria-pressed="[^"]*"|cursor="pointer"|data-space-(?:wall|opening)="[^"]*")/g, '')
      : result.output;
    return el('svg', { xmlns: 'http://www.w3.org/2000/svg', width: '100%', height: '100%', viewBox: '0 0 ' + result.view.width + ' ' + result.view.height,
      role: preview ? 'img' : 'group', focusable: preview ? 'false' : undefined, 'aria-label': label,
      class: preview ? 'preview-' + variant : 'space-svg', 'data-space-mode': opts.mode,
      style: 'font-family:system-ui,-apple-system,BlinkMacSystemFont,Segoe UI,Noto Sans TC,sans-serif;user-select:none;overflow:hidden' },
    title(label) + drawing);
  }
  function renderDownlight(lamp, options = {}) {
    const angles = { below: -.65, side: 0, above: Math.PI / 2 }, names = { below: '斜下方', side: '側面', above: '上方' };
    const viewName = Object.hasOwn(angles, options.view) ? options.view : 'below';
    const opts = { width: 480, height: 300, ...options, yaw: 0, pitch: angles[viewName], showDimensions: false, zoom: 1, panX: 0, panY: 0 };
    // Reuse the actual room fixture, translated to the origin for inspection.
    const centered = { ...lamp, x: 0, y: 0 }, faces = Downlight.geometry(centered, 0, { state: lampState(centered), segments: Downlight.SPEC.detailSegments });
    const toCamera = projection(opts), view = viewport(opts, faces.flatMap(face => face.points).map(toCamera)), screen = p => view.transform(toCamera(p));
    let output = drawFaces(faces, screen, opts);
    if (viewName === 'side') {
      const a = screen(point(-.1, 0, 0)), b = screen(point(.1, 0, 0));
      output += stroke([a, b], MUTED, 1, { 'stroke-dasharray': '4 4' });
      output += text({ x: view.width / 2, y: a.y + 25 }, '天花板底面 · 發光面朝下', { fill: MUTED, 'font-size': 12 });
    }
    const label = lampTitle(lamp) + '，崁燈' + names[viewName] + '，示例尺寸';
    return el('svg', { xmlns: 'http://www.w3.org/2000/svg', width: '100%', height: '100%', viewBox: '0 0 ' + view.width + ' ' + view.height,
      role: 'img', 'aria-label': label, 'data-downlight-view': viewName, class: 'space-downlight-svg',
      style: 'display:block;font-family:system-ui,-apple-system,BlinkMacSystemFont,Segoe UI,Noto Sans TC,sans-serif;overflow:hidden' }, title(label) + output);
  }
  return Object.freeze({ render, renderDownlight, mesh, project });
});
