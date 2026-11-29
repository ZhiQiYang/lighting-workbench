
(function (root, factory) {
  'use strict';
  const api = typeof module === 'object' && module.exports
    ? factory(require('./layout-model.js'), require('../shared/project.js'), require('../simulator/graph-model.js'), require('../shared/wire-splice.js'), require('../shared/room-geometry.js'))
    : factory(root.LayoutModel, root.LightingProject, root.GraphModel, root.WireSplice, root.RoomGeometry);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.LayoutPlanning = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (M, P, G, S, Geometry) {
  'use strict';

  const COLORS = S.COLORS;
  const LABELS = Object.freeze({ red: '紅線', black: '黑線', blue: '藍線', yellow: '黃線', white: '白線', unknown: '未指定線色' });
  const PORT_COLORS = S.PORT_COLORS;
  const SOURCES = ['box:live', 'box:control', 'box:neutral', 'ic:blue', 'ic:yellow', 'ic:white'];
  const LAMP_SOURCES = Object.freeze({ 'ic:blue': 'blue', 'ic:yellow': 'yellow', 'ic:white': 'white', 'box:control': 'switchedLive', 'box:live': 'live' });
  const DEFAULT_SETTINGS = Object.freeze({ endAllowanceM: 0.2, lampDropM: 0 });
  const EPS = 1e-7;
  const copy = value => JSON.parse(JSON.stringify(value));
  const round = value => Math.round(value * 1e6) / 1e6;
  const order = (a, b) => a < b ? -1 : a > b ? 1 : 0;
  const pairKey = (a, b) => [a, b].sort(order).join('|');
  const distance = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
  const samePoint = (a, b) => Math.abs(a.x - b.x) < EPS && Math.abs(a.y - b.y) < EPS;
  function requireValue(ok, message) { if (!ok) throw new TypeError(message); }
  function own(object, key) { return Object.prototype.hasOwnProperty.call(object, key); }
  function uf(ids) {
    const parent = new Map(ids.map(id => [id, id]));
    function find(id) { let p = id; while (parent.get(p) !== p) p = parent.get(p); while (id !== p) { const next = parent.get(id); parent.set(id, p); id = next; } return p; }
    function join(a, b) { a = find(a); b = find(b); if (a === b) return false; parent.set(b, a); return true; }
    return { find, join };
  }
  function topology(state, ports) {
    const dsu = uf(Object.keys(ports));
    // The product's internal black-to-COM connection is not a purchased wire.
    dsu.join('ic:neutral', 'ic:common');
    const attached = new Set();
    state.wires.forEach(wire => { dsu.join(wire.from, wire.to); attached.add(wire.from); attached.add(wire.to); });
    const nets = new Map(), byPort = {};
    Object.keys(ports).sort(order).forEach(id => {
      const root = dsu.find(id);
      if (!nets.has(root)) nets.set(root, { members: [], wires: [] });
      const net = nets.get(root); net.members.push(id); byPort[id] = net;
    });
    state.wires.forEach(wire => byPort[wire.from].wires.push(wire));
    nets.forEach(net => { net.key = net.members.join('|'); net.sources = SOURCES.filter(id => net.members.includes(id)); net.colors = [...new Set(net.members.map(id => PORT_COLORS[id]).filter(Boolean))].sort(order); });
    return { nets: [...nets.values()].sort((a, b) => order(a.key, b.key)), byPort, attached };
  }
  function wireColors(raw, nColor = 'white') {
    const state = M.sanitize(raw), ports = M.endpoints(state);
    const resolved = S.colors(state, ports, nColor);
    const result = {};
    state.wires.forEach(wire => {
      const { kind, sourcePort, candidates, overridden, color } = resolved[wire.id];
      if (kind === 'neutral' || kind === 'com') {
        result[wire.id] = { kind, sourcePort, color, candidates:[color], overridden:false, reason:kind === 'neutral'
          ? '中性線 N 使用專案設定的線色。' : 'IC 黑線（COM），接到中性線時仍保留黑線標示。' };
        return;
      }
      result[wire.id] = { kind, sourcePort, color, candidates: [...candidates], overridden,
        reason: overridden ? '使用這條線指定的實際線色。' : color ? '依這條線所接節點的固定線色分類，不隨開關或段位改變。' : candidates.length ? '這個節點連到不同線色，請指定這條線的實際線色。' : '沒有可辨識線色的來源，請指定這條線的實際線色。' };
    });
    return result;
  }
  function lampAssignments(raw) {
    const state = M.sanitize(raw), graph = topology(state, M.endpoints(state));
    // Use actual conductors, with the wall switch treated as open. An optional
    // upstream L must not make an ordinary L′ connection look like two feeds.
    const assignments = {};
    for (const lamp of state.lamps) {
      const aPort = 'lamp:' + lamp.id + ':a', bPort = 'lamp:' + lamp.id + ':b';
      const a = graph.byPort[aPort], b = graph.byPort[bPort];
      const aAttached = graph.attached.has(aPort), bAttached = graph.attached.has(bPort);
      const assignment = { empty: !aAttached && !bAttached, side: null, source: null, blockedReason: '' };
      const aSource = LAMP_SOURCES[a.sources[0]], bSource = LAMP_SOURCES[b.sources[0]];
      if (assignment.empty) assignment.side = 'a';
      else if (a.sources.length > 1 || b.sources.length > 1) assignment.blockedReason = '這盞燈接到多個電源，請先分開衝突接線。';
      else if (a === b) assignment.blockedReason = '兩端接在同一節點，請直接選 A／B 端改接。';
      else if (aSource && bSource) assignment.blockedReason = '兩端都是供電線，請直接選 A／B 端改接。';
      else if (aSource || bSource) { assignment.side = aSource ? 'a' : 'b'; assignment.source = aSource || bSource; }
      else if (a.sources[0] === 'box:neutral' || b.sources[0] === 'box:neutral') assignment.side = a.sources[0] === 'box:neutral' ? 'b' : 'a';
      else if (aAttached !== bAttached) assignment.side = aAttached ? 'b' : 'a';
      else assignment.blockedReason = '無法辨認供電端，請直接選 A／B 端改接。';
      assignments[lamp.id] = assignment;
    }
    return assignments;
  }
  function lampAssignment(raw, id) {
    const assignments = lampAssignments(raw);
    requireValue(own(assignments, id), '找不到這組燈具。');
    return assignments[id];
  }
  function neutralTargets(layout) {
    const graph = topology(layout, M.endpoints(layout));
    const neutral = graph.byPort['box:neutral'];
    const plan = { add: [], done: [], kept: [], reason: '' };
    if (neutral.sources.length !== 1 || neutral.members.includes('ic:red')) {
      plan.reason = '接線盒 N 已與供電端相連，請先排除接線衝突。';
      return plan;
    }
    for (const lamp of layout.lamps) {
      const a = 'lamp:' + lamp.id + ':a', b = 'lamp:' + lamp.id + ':b';
      if (graph.byPort[a] === neutral || graph.byPort[b] === neutral) {
        plan.done.push(lamp);
        continue;
      }
      const aWired = graph.attached.has(a), bWired = graph.attached.has(b);
      if (!aWired && !bWired) {
        plan.add.push({ ...lamp, terminal: 'b' });
        continue;
      }
      if (aWired && bWired) {
        plan.kept.push({ lamp, reason: '兩端都已有接線' });
        continue;
      }
      const feed = graph.byPort[aWired ? a : b];
      const source = feed.sources[0];
      const validFeed = feed.sources.length === 1 && own(LAMP_SOURCES, source) &&
        !feed.members.includes('ic:neutral') &&
        (!feed.members.includes('ic:red') || source === 'box:live' || source === 'box:control');
      if (validFeed) plan.add.push({ ...lamp, terminal: aWired ? 'b' : 'a' });
      else plan.kept.push({ lamp, reason: '已接的端子無法辨認為單一供電端' });
    }
    return plan;
  }
  function attachAddedNearby(state, previous) {
    const ports = M.endpoints(state), oldIds = new Set(previous.wires.map(wire => wire.id));
    for (const wire of state.wires.filter(wire => !oldIds.has(wire.id))) {
      const lampEnds = [wire.from, wire.to].filter(id => id.startsWith('lamp:'));
      if (lampEnds.length !== 1) continue;
      const target = lampEnds[0], anchor = wire.from === target ? wire.to : wire.from;
      const old = previous.wires.filter(wire => wire.from === target || wire.to === target);
      // A saved manual feed keeps its original approach to the lamp.
      if (old.length === 1 && old[0].routeOrigin === 'manual' && old[0].bends.length) continue;
      const remaining = topology({ ...state, wires: state.wires.filter(other => other.id !== wire.id) }, ports);
      const candidates = remaining.byPort[anchor].members.filter(id => ports[id].kind !== 'lamp' || ports[id].ownerId !== ports[target].ownerId);
      candidates.sort((a, b) => distance(ports[a], ports[target]) - distance(ports[b], ports[target]) || Number(b === anchor) - Number(a === anchor) || order(a, b));
      if (candidates.length) { if (wire.from === target) wire.to = candidates[0]; else wire.from = candidates[0]; }
    }
    return state;
  }
  function assignLamp(rawProject, id, source, options = {}) {
    requireValue(source === null || Object.values(LAMP_SOURCES).includes(source), '請選藍、黃、白、控制線 L′ 或火線 L。');
    requireValue(options && typeof options === 'object' && !Array.isArray(options), '接燈選項格式不正確。');
    for (const key of ['complete', 'connectInputs']) requireValue(options[key] === undefined || typeof options[key] === 'boolean', '接燈選項須為明確的開啟或關閉。');
    const project = P.sanitize(rawProject), previous = project.layout, assignment = lampAssignment(previous, id);
    const before = P.toGraph(project);
    // A disconnection is explicit even when a lamp's old supply is ambiguous.
    // applyGraph splices only its conductors; it never bridges the lamp load.
    if (source === null) return routeAdded(P.applyGraph(project, G.connectLamp(before, id, null), before).layout, previous);
    requireValue(!assignment.blockedReason, assignment.blockedReason);
    // Repainting the same source must not detach an existing junction branch.
    let requested = assignment.source === source ? before : G.connect(before, id, assignment.side, source);
    // New callers state this intention explicitly. Omitted `complete` retains
    // the existing three-argument empty-lamp shortcut for saved consumers.
    const complete = options.complete === undefined ? assignment.empty : options.complete;
    if (complete) {
      const other = assignment.side === 'a' ? 'b' : 'a', graph = topology(previous, M.endpoints(previous));
      // A return already reaching N through COM or a junction is complete;
      // do not detach its real branch merely to replace a projected alias.
      if (!graph.byPort['lamp:' + id + ':' + other].sources.includes('box:neutral')) requested = G.connect(requested, id, other, 'neutral');
    }
    let next = P.applyGraph(project, requested, before).layout;
    if (options.connectInputs !== false) {
      const graph = topology(next, M.endpoints(next));
      for (const [from, to] of [['box:control', 'ic:red'], ['box:neutral', 'ic:neutral']]) {
        if (!graph.byPort[to].wires.length) next = M.connect(next, from, to);
      }
    }
    next = attachAddedNearby(next, previous);
    return routeAdded(next, previous);
  }
  function points(ports, wire) {
    const stops = [ports[wire.from], ...wire.bends, ports[wire.to]], list = [];
    function push(p) { const q = { x: p.x, y: p.y }; if (!list.length || !samePoint(list[list.length - 1], q)) list.push(q); }
    stops.forEach(p => { const last = list[list.length - 1]; if (last && Math.abs(last.x - p.x) > EPS && Math.abs(last.y - p.y) > EPS) push({ x: p.x, y: last.y }); push(p); });
    return list;
  }
  function length(list) { return list.slice(1).reduce((sum, p, index) => sum + distance(list[index], p), 0); }
  function totalLength(state, ports) { return state.wires.reduce((sum, wire) => sum + length(points(ports, wire)), 0); }
  function isFeed(wire) {
    const ends = [wire.from, wire.to];
    return ends.includes('ic:red') && (ends.includes('box:control') || ends.includes('box:live')) || ends.includes('box:neutral') && (ends.includes('ic:neutral') || ends.includes('ic:common'));
  }
  function simplify(list) {
    const out = [];
    list.forEach(p => {
      p = { x: round(p.x), y: round(p.y) };
      if (out.length && samePoint(out[out.length - 1], p)) return;
      if (out.length > 1) {
        const a = out[out.length - 2], b = out[out.length - 1];
        if (Math.abs(a.x - b.x) < EPS && Math.abs(b.x - p.x) < EPS && (b.y - a.y) * (p.y - b.y) >= 0 || Math.abs(a.y - b.y) < EPS && Math.abs(b.y - p.y) < EPS && (b.x - a.x) * (p.x - b.x) >= 0) out.pop();
      }
      out.push(p);
    });
    return out;
  }
  function segments(list) { return list.slice(1).map((b, i) => ({ a: list[i], b })); }
  function collinearOverlap(a, b) {
    const horizontal = Math.abs(a.a.y - a.b.y) < EPS;
    if (horizontal !== (Math.abs(b.a.y - b.b.y) < EPS)) return 0;
    if (Math.abs((horizontal ? a.a.y : a.a.x) - (horizontal ? b.a.y : b.a.x)) > EPS) return 0;
    const axis = horizontal ? 'x' : 'y';
    return Math.max(0, Math.min(Math.max(a.a[axis], a.b[axis]), Math.max(b.a[axis], b.b[axis])) - Math.max(Math.min(a.a[axis], a.b[axis]), Math.min(b.a[axis], b.b[axis])));
  }
  function nearSegment(p, edge, margin) {
    const horizontal = Math.abs(edge.a.y - edge.b.y) < EPS;
    const axis = horizontal ? 'x' : 'y', other = horizontal ? 'y' : 'x';
    return p[axis] > Math.min(edge.a[axis], edge.b[axis]) + EPS && p[axis] < Math.max(edge.a[axis], edge.b[axis]) - EPS && Math.abs(p[other] - edge.a[other]) < margin;
  }
  function pathFitsRoom(path, room) {
    if (!room.outline) return true;
    if (path.length === 1) return Geometry.polygonContainsSegment(room.outline, path[0], path[0]);
    return segments(path).every(edge => Geometry.polygonContainsSegment(room.outline, edge.a, edge.b));
  }
  function route(ports, wire, room, occupied, netKey) {
    const a = ports[wire.from], b = ports[wire.to];
    const noRoute = '找不到完全位於房間輪廓內的走線。已保留原接線，請手動指定轉折點。';
    if (samePoint(a, b)) { requireValue(pathFitsRoom([a, b], room), noRoute); return []; }
    const clearance = Math.min(0.2, room.width / 20, room.depth / 20);
    const candidates = [[a, { x: b.x, y: a.y }, b], [a, { x: a.x, y: b.y }, b]];
    const yValues = new Set(), xValues = new Set();
    [a.y, b.y, (a.y + b.y) / 2].forEach(value => [-2, -1, 1, 2].forEach(k => yValues.add(round(Math.max(0, Math.min(room.depth, value + k * clearance))))));
    [a.x, b.x, (a.x + b.x) / 2].forEach(value => [-2, -1, 1, 2].forEach(k => xValues.add(round(Math.max(0, Math.min(room.width, value + k * clearance))))));
    for (const corner of room.outline || []) { xValues.add(corner.x); yValues.add(corner.y); }
    yValues.forEach(y => candidates.push([a, { x: a.x, y }, { x: b.x, y }, b]));
    xValues.forEach(x => candidates.push([a, { x, y: a.y }, { x, y: b.y }, b]));
    const owners = new Map();
    Object.values(ports).forEach(p => { if (p.ownerId !== a.ownerId || p.kind !== a.kind) if (p.ownerId !== b.ownerId || p.kind !== b.kind) owners.set(p.kind + ':' + p.ownerId, p); });
    const paths = candidates.map(simplify).filter(path => !room.outline || pathFitsRoom(points(ports, { ...wire, bends: path.slice(1, -1) }), room));
    requireValue(paths.length, noRoute);
    const scored = paths.map((path, index) => {
      const edges = segments(path);
      const obstructions = [...owners.values()].reduce((sum, p) => sum + (edges.some(edge => nearSegment(p, edge, clearance / 2)) ? 1 : 0), 0);
      const overlap = occupied.filter(item => item.netKey !== netKey).reduce((sum, item) => sum + edges.reduce((subtotal, edge) => subtotal + item.edges.reduce((n, prior) => n + collinearOverlap(edge, prior), 0), 0), 0);
      // A modest actual dogleg is preferable to coincident differently wired trunks.
      return { path, score: length(path) + obstructions * Math.max(room.width, room.depth) * 2 + overlap * 8, index };
    }).sort((a, b) => a.score - b.score || a.path.length - b.path.length || a.index - b.index);
    return scored[0].path.slice(1, -1);
  }
  // A direct edit should not rearrange the rest of the room. Route only newly
  // created wires; even a spliced old wire keeps the caller's exact geometry.
  function routeAdded(raw, previousRaw) {
    const state = M.sanitize(raw), previous = M.sanitize(previousRaw);
    const ports = M.endpoints(state), graph = topology(state, ports);
    const oldGraph = topology(previous, M.endpoints(previous));
    const previousWires = new Map(previous.wires.map(wire => [wire.id, wire]));
    const currentIds = new Set(state.wires.map(wire => wire.id));
    const added = state.wires.filter(wire => !previousWires.has(wire.id));
    const manual = wire => wire.routeOrigin === 'manual' && wire.bends.length > 0;
    const supply = net => net && net.sources.length === 1 && net.sources[0] !== 'box:neutral';
    for (const wire of added) {
      if (manual(wire)) continue;
      // A single replaced feed can retain its user's waypoints. Multiple
      // branches belong to the old shared net and must not be copied here.
      const matches = [wire.from, wire.to].filter(id => id.startsWith('lamp:')).flatMap(id => {
        const incident = previous.wires.filter(old => old.from === id || old.to === id);
        if (incident.length !== 1 || state.wires.filter(next => next.from === id || next.to === id).length !== 1) return [];
        const old = incident[0];
        if (currentIds.has(old.id) || !manual(old) && !COLORS.includes(old.color) || !supply(oldGraph.byPort[id]) || !supply(graph.byPort[id])) return [];
        if (old.bends.some(p => p.x < 0 || p.x > state.room.width || p.y < 0 || p.y > state.room.depth)) return [];
        return [{ id, old }];
      });
      if (matches.length === 1) {
        const { id, old } = matches[0];
        if (wire.color == null && COLORS.includes(old.color)) wire.color = old.color;
        if (manual(old)) {
          wire.bends = copy(old.bends);
          if ((old.from === id) !== (wire.from === id)) wire.bends.reverse();
          wire.routeOrigin = 'manual';
        }
      }
    }
    const pending = state.wires.filter(wire => {
      const old = previousWires.get(wire.id);
      if (!old && !manual(wire)) return true;
      // Reassigning a lamp may keep the wire ID and old waypoints while moving
      // the supply end to the other side of a cutout. Audit that path as drawn.
      if (!state.room.outline) return false;
      const changed = !old || old.from !== wire.from || old.to !== wire.to || JSON.stringify(old.bends) !== JSON.stringify(wire.bends);
      return changed && !pathFitsRoom(points(ports, wire), state.room);
    }).sort((a, b) => Number(isFeed(b)) - Number(isFeed(a)) || order(a.id, b.id));
    const pendingIds = new Set(pending.map(wire => wire.id));
    const occupied = state.wires.filter(wire => !pendingIds.has(wire.id)).map(wire => ({ netKey: graph.byPort[wire.from].key, edges: segments(points(ports, wire)) }));
    for (const wire of pending) {
      const netKey = graph.byPort[wire.from].key;
      wire.bends = route(ports, wire, state.room, occupied, netKey);
      wire.routeOrigin = 'suggested';
      occupied.push({ netKey, edges: segments(points(ports, wire)) });
    }
    return M.sanitize(state);
  }
  function propose(raw, options = {}) {
    const state = M.sanitize(raw), ports = M.endpoints(state), graph = topology(state, ports);
    requireValue(state.wires.length > 0, '請先指定各燈接哪條線，再產生建議路徑。');
    const tied = graph.nets.find(net => net.sources.length > 1);
    requireValue(!tied, '目前有不同供電來源或輸出端併接；請先處理接線衝突，再產生建議路徑。');
    const checks = M.stageSummary(state);
    requireValue(!checks.some(result => result.faults.length), '目前有短路或接線衝突；請先修正接法，再產生建議路徑。');
    requireValue(!checks.some(result => result.controllerWiring === 'reversed'), 'IC 紅黑輸入接反，請先修正輸入接法。');
    requireValue(!checks.some(result => result.lamps.some(lamp => lamp.isOn === null)), '目前有串接、跨輸出或未判定的負載回路；請先確認接法，再自動規劃。');
    const manual = wire => wire.routeOrigin !== 'suggested' && wire.routeOrigin !== 'planned' && wire.bends.length > 0;
    const locked = state.wires.filter(wire => !options.replaceManual && manual(wire));
    const fixed = state.wires.filter(wire => (isFeed(wire) || COLORS.includes(wire.color)) && !locked.includes(wire));
    const selected = locked.map(copy).sort((a, b) => order(a.id, b.id));
    const occupied = selected.map(wire => ({ netKey: graph.byPort[wire.from].key, edges: segments(points(ports, wire)) }));
    // Keep actual supply endpoints, but plan their geometry too. Otherwise the
    // red and black feed would occupy exactly the same centre-to-centre L path.
    fixed.sort((a, b) => order(a.id, b.id)).forEach(original => {
      const wire = { ...copy(original), routeOrigin: 'suggested' }, netKey = graph.byPort[wire.from].key;
      wire.bends = route(ports, wire, state.room, occupied, netKey);
      selected.push(wire); occupied.push({ netKey, edges: segments(points(ports, wire)) });
    });
    const existing = new Map(state.wires.map(wire => [pairKey(wire.from, wire.to), wire]));
    const used = new Set(selected.map(wire => wire.id)), tree = uf(Object.keys(ports));
    tree.join('ic:neutral', 'ic:common'); selected.forEach(wire => tree.join(wire.from, wire.to));
    let nextId = state.nextWireId;
    const nets = graph.nets.filter(net => net.wires.length).sort((a, b) => {
      const colorA = a.colors.length === 1 ? COLORS.indexOf(a.colors[0]) : 99, colorB = b.colors.length === 1 ? COLORS.indexOf(b.colors[0]) : 99;
      return colorA - colorB || order(a.key, b.key);
    });
    nets.forEach(net => {
      const members = net.members.filter(id => graph.attached.has(id) || (id === 'ic:neutral' || id === 'ic:common') && (graph.attached.has('ic:neutral') || graph.attached.has('ic:common')));
      const candidates = [];
      for (let i = 0; i < members.length; i++) for (let j = i + 1; j < members.length; j++) candidates.push({ from: members[i], to: members[j], cost: distance(ports[members[i]], ports[members[j]]), key: pairKey(members[i], members[j]) });
      candidates.sort((a, b) => a.cost - b.cost || order(a.key, b.key));
      candidates.forEach(edge => {
        if (!tree.join(edge.from, edge.to)) return;
        const previous = existing.get(edge.key);
        let id;
        if (previous && !used.has(previous.id)) id = previous.id;
        else { while (state.wires.some(wire => wire.id === 'w' + nextId) || used.has('w' + nextId)) nextId++; id = 'w' + nextId++; }
        used.add(id);
        const wire = { id, from: edge.from, to: edge.to, bends: [], color: previous && previous.color || null, routeOrigin: 'suggested' };
        wire.bends = route(ports, wire, state.room, occupied, net.key);
        selected.push(wire); occupied.push({ netKey: net.key, edges: segments(points(ports, wire)) });
      });
    });
    const next = M.sanitize({ ...state, wires: selected, nextWireId: nextId });
    const warnings = [];
    if (locked.length) warnings.push('已保留 ' + locked.length + ' 條有手動轉折的導線；勾選重畫手動路徑才會重新安排。');
    if (state.wires.some(wire => COLORS.includes(wire.color))) warnings.push('已保留指定實際線色之導線的兩端接點與線色，避免重新規劃後遺失備料設定。');
    if (checks.some(result => result.controllerWiring === 'missing')) warnings.push('IC 輸入尚未接齊；建議路徑保留目前接法，不會自動補接供電。');
    const after = topology(next, ports);
    requireValue(graph.nets.map(net => net.key).sort(order).join('\n') === after.nets.map(net => net.key).sort(order).join('\n'), '建議路徑未能保留原有接點關係，尚未套用。');
    const beforePlanM = round(totalLength(state, ports)), afterPlanM = round(totalLength(next, ports));
    return { state: next, changed: JSON.stringify(next) !== JSON.stringify(state),
      summary: { beforePlanM, afterPlanM, savedPlanM: round(beforePlanM - afterPlanM), wireCount: next.wires.length, previousWireCount: state.wires.length, manualWiresKept: locked.length, netCount: nets.length }, warnings };
  }
  function settings(raw = {}, ports) {
    requireValue(raw && typeof raw === 'object' && !Array.isArray(raw), '備料設定格式不正確。');
    const next = { endAllowanceM: raw.endAllowanceM === undefined ? DEFAULT_SETTINGS.endAllowanceM : raw.endAllowanceM, lampDropM: raw.lampDropM === undefined ? DEFAULT_SETTINGS.lampDropM : raw.lampDropM, endpointDropsM: {} };
    for (const [key, label] of [['endAllowanceM', '每端預留'], ['lampDropM', '每個燈具線端的垂直落差']]) requireValue(typeof next[key] === 'number' && Number.isFinite(next[key]) && next[key] >= 0 && next[key] <= 100, label + '須為 0 至 100 公尺。');
    const overrides = raw.endpointDropsM === undefined ? {} : raw.endpointDropsM;
    requireValue(overrides && typeof overrides === 'object' && !Array.isArray(overrides), '個別端點落差設定格式不正確。');
    Object.keys(overrides).forEach(id => {
      requireValue(!ports || own(ports, id), '個別落差設定的端點不存在。');
      requireValue(Number.isFinite(overrides[id]) && overrides[id] >= 0 && overrides[id] <= 100, '個別端點落差須為 0 至 100 公尺。');
      Object.defineProperty(next.endpointDropsM, id, { value: overrides[id], enumerable: true, configurable: true, writable: true });
    });
    return next;
  }
  function materials(raw, rawSettings = {}, nColor = 'white') {
    const state = M.sanitize(raw), ports = M.endpoints(state), config = settings(rawSettings, ports), colors = wireColors(state, nColor);
    const blank = color => ({ color, label: LABELS[color || 'unknown'], planM: 0, reserveM: 0, dropM: 0, totalM: 0, wireCount: 0, endCount: 0, lampEndCount: 0 });
    const rows = COLORS.map(blank), unknown = blank(null), byColor = Object.fromEntries(rows.map(row => [row.color, row]));
    function drop(id) { return own(config.endpointDropsM, id) ? config.endpointDropsM[id] : id.startsWith('lamp:') ? config.lampDropM : 0; }
    const wires = state.wires.map(wire => {
      const color = colors[wire.id].color, planM = length(points(ports, wire));
      const reserveM = 2 * config.endAllowanceM, dropM = drop(wire.from) + drop(wire.to);
      const row = color ? byColor[color] : unknown;
      const lampEndCount = Number(wire.from.startsWith('lamp:')) + Number(wire.to.startsWith('lamp:'));
      const detail = { id: wire.id, from: wire.from, to: wire.to, fromLabel: ports[wire.from].label, toLabel: ports[wire.to].label, color, colorLabel: LABELS[color || 'unknown'], colorReason: colors[wire.id].reason, overridden: colors[wire.id].overridden, planM: round(planM), reserveM: round(reserveM), dropM: round(dropM), totalM: round(planM + reserveM + dropM), endCount: 2, lampEndCount };
      row.planM += planM; row.reserveM += reserveM; row.dropM += dropM; row.totalM += planM + reserveM + dropM; row.wireCount++; row.endCount += 2; row.lampEndCount += lampEndCount;
      return detail;
    });
    if (unknown.wireCount) rows.push(unknown);
    const totals = blank(null); delete totals.color; delete totals.label;
    rows.forEach(row => { Object.keys(totals).forEach(key => { totals[key] += row[key]; }); ['planM', 'reserveM', 'dropM', 'totalM'].forEach(key => { row[key] = round(row[key]); }); });
    ['planM', 'reserveM', 'dropM', 'totalM'].forEach(key => { totals[key] = round(totals[key]); });
    const warnings = [];
    if (unknown.wireCount) warnings.push(unknown.wireCount + ' 條線尚未指定線色，已列入總長；請確認後再依顏色備料。');
    if (state.lamps.some(lamp => lamp.quantity > 1)) warnings.push('燈具組數量不會乘上共用幹線；各盞之間未畫出的實際接線尚未計入。');
    return { settings: config, rows, totals, wires, warnings };
  }
  function csv(report) {
    requireValue(report && Array.isArray(report.rows) && report.totals && report.settings, '請先計算備料清單再匯出。');
    function cell(value) { return '"' + String(value).replace(/"/g, '""') + '"'; }
    const data = [['線色', '導線段數', '端頭數', '燈具線端數', '平面長度(m)', '預留(m)', '垂直落差(m)', '合計(m)']];
    function row(label, item) { return [label, item.wireCount, item.endCount, item.lampEndCount, item.planM.toFixed(3), item.reserveM.toFixed(3), item.dropM.toFixed(3), item.totalM.toFixed(3)]; }
    report.rows.forEach(item => data.push(row(item.label, item))); data.push(row('總計', report.totals));
    data.push([], ['每個導線端預留(m)', report.settings.endAllowanceM], ['每個接到燈具的導線端頭垂直落差(m)', report.settings.lampDropM], ['計量方式', '每段線的平面長度＋兩端預留＋各端垂直落差；菊鍊中途進出燈具的兩根線分別計量。'], ['範圍', '按圖上實際導線計算，不乘燈具組數量；未繪出的現場路徑、管線與耗損未計入。']);
    if (Object.keys(report.settings.endpointDropsM).length) {
      data.push([], ['個別端點落差覆寫', '每條線接到該端的落差(m)']);
      Object.entries(report.settings.endpointDropsM).sort((a, b) => order(a[0], b[0])).forEach(entry => data.push(entry));
    }
    if (report.warnings.length) data.push([], ...report.warnings.map(message => ['提醒', message]));
    return '\uFEFF' + data.map(row => row.map(cell).join(',')).join('\r\n');
  }
  function lampPortSnapshot(layout, id) {
    const ports = M.evaluate(layout).ports;
    const result = {};
    for (const pin of ['a','b']) {
      const port = 'lamp:' + id + ':' + pin;
      const connected = layout.wires.filter(w => w.from === port || w.to === port);
      const sources = ['white','blue','yellow','neutral'].filter(name => {
        const source = name === 'neutral' ? 'box:neutral' : 'ic:' + name;
        return ports[port]?.nodeId && ports[port].nodeId === ports[source]?.nodeId;
      });
      const ends = connected.map(w => [w.id,w.from === port ? w.to : w.from])
        .sort((a,b) => a[0].localeCompare(b[0]));
      result[pin] = {scope:JSON.stringify(ends), value:!ends.length ? 'open' : sources.length === 1 ? sources[0] : 'other'};
    }
    return result;
  }
  function applyLampRewire(latest, draft, quickConnect = false) {
    if (latest.id !== draft.project.id || (latest.resetToken || '') !== (draft.project.resetToken || '')
      || latest.activeRoomId !== draft.room || !latest.layout.lamps.some(lamp => lamp.id === draft.id)) {
      throw new Error('房間或燈具已變更，請重新選取。');
    }
    const current = lampPortSnapshot(latest.layout,draft.id);
    const pins = ['a','b'];
    if (pins.some(pin => current[pin].scope !== draft.initial[pin].scope || current[pin].value !== draft.initial[pin].value)) {
      throw new Error('這盞燈的接線已變更，請取消草稿後重新檢查。');
    }
    // The layout quick connection also supplies missing IC inputs for a new, empty lamp.
    if (quickConnect && current.a.value === 'open' && current.b.value === 'open'
      && ['white','blue','yellow'].includes(draft.a) && draft.b === 'neutral') {
      return P.replaceLayout(latest,assignLamp(latest,draft.id,draft.a,{complete:true}),latest.layout);
    }
    let next = latest.layout;
    for (const pin of pins.filter(p => draft[p] !== current[p].value)) {
      const value = draft[pin];
      requireValue(pin === 'a' ? ['white','blue','yellow','open'].includes(value) : ['neutral','open'].includes(value),
        '燈腳接法無效，請重新選取。');
      const port = 'lamp:' + draft.id + ':' + pin;
      const source = value === 'open' ? null : value === 'neutral' ? 'box:neutral' : 'ic:' + value;
      const incident = next.wires.filter(w => w.from === port || w.to === port);
      const lead = incident.length === 1 && incident[0];
      const bridge = lead && [lead.from,lead.to].every(p => p.startsWith('lamp:'))
        && lead.from.split(':')[1] !== lead.to.split(':')[1];
      if (source && lead && !bridge) {
        next = P.editLampBranch({...latest,layout:next},port,source,lead).layout;
      } else {
        next = S.detach(next,port,M.endpoints(next),M.LIMITS).state;
        if (source) next = M.connectReviewed(next,source,port);
      }
    }
    return P.replaceLayout(latest,next,latest.layout);
  }
  return Object.freeze({ COLORS, LABELS, DEFAULT_SETTINGS, propose, routeAdded, lampPortSnapshot, applyLampRewire, lampAssignments, lampAssignment, neutralTargets, assignLamp, wireColors, settings, materials, csv });
});
