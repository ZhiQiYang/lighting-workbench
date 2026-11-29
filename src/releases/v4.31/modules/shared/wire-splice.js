(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.WireSplice = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const PORT_COLORS = Object.freeze({ 'box:live': 'red', 'box:control': 'red', 'box:neutral': 'black', 'ic:red': 'red', 'ic:neutral': 'black', 'ic:common': 'black', 'ic:blue': 'blue', 'ic:yellow': 'yellow', 'ic:white': 'white' });
  const COLORS = Object.freeze(['red', 'black', 'blue', 'yellow', 'white']);
  // Physical wire colors are independent of the currently selected stage.
  // Callers provide a validated layout and its endpoints to avoid a model cycle.
  function colors(state, ports, nColor) {
    const parents = new Map(Object.keys(ports).map(port => [port, port]));
    function find(port) { let next = port; while (parents.get(next) !== next) next = parents.get(next); while (parents.get(port) !== port) { const prior = parents.get(port); parents.set(port, next); port = prior; } return next; }
    function join(a, b) { if (parents.has(a) && parents.has(b)) parents.set(find(b), find(a)); }
    join('ic:neutral', 'ic:common');
    state.wires.forEach(wire => join(wire.from, wire.to));
    const byNet = new Map(), sources = new Map();
    for (const [port, color] of Object.entries(PORT_COLORS)) if (parents.has(port)) {
      const root = find(port); if (!byNet.has(root)) byNet.set(root, new Set()); byNet.get(root).add(color);
      if (!['ic:neutral','ic:common','ic:red'].includes(port)) {
        if (!sources.has(root)) sources.set(root, []);
        sources.get(root).push(port);
      }
    }
    const result = {};
    for (const wire of state.wires) {
      const net = find(wire.from), source = sources.get(net) || [];
      const sourcePort = source.length===1 ? source[0] : null;
      const candidates = [...(byNet.get(net) || [])].sort();
      const overridden = COLORS.includes(wire.color);
      const factoryBlack = [wire.from,wire.to].some(port => port === 'ic:neutral' || port === 'ic:common');
      const kind = factoryBlack ? 'com' : sourcePort==='box:neutral' ? 'neutral'
        : sourcePort==='ic:white' ? 'white-output' : null;
      // Without a project setting, wire splicing still compares the original insulation metadata.
      if (nColor !== undefined && (kind === 'neutral' || kind === 'com')) {
        const color = kind === 'neutral' ? nColor : 'black';
        result[wire.id] = { kind, sourcePort, color, candidates:[color], overridden:false };
      } else {
        result[wire.id] = { kind, sourcePort, color: overridden ? wire.color : candidates.length === 1 ? candidates[0] : null, candidates, overridden };
      }
    }
    return result;
  }
  function merge(wires, resolvedColors, options = {}) {
    const unknown = options.allowUnknown === true && resolvedColors.every(color => color === null) && wires.every(wire => !wire.color);
    if (!wires.length || wires.length !== resolvedColors.length || (!unknown && (resolvedColors.some(color => !COLORS.includes(color)) || new Set(resolvedColors).size !== 1))) return null;
    return { color: wires.some(wire => COLORS.includes(wire.color)) ? resolvedColors[0] : null,
      routeOrigin: wires.some(wire => wire.routeOrigin === 'manual') ? 'manual' : wires.some(wire => wire.routeOrigin === 'planned') ? 'planned' : 'suggested' };
  }
  function points(ports, wire) {
    const stops = [ports[wire.from], ...wire.bends, ports[wire.to]], result = [];
    function push(point) { const last = result.at(-1); if (!last || last.x !== point.x || last.y !== point.y) result.push({ x: point.x, y: point.y }); }
    push(stops[0]);
    for (let index = 1; index < stops.length; index++) {
      const last = result.at(-1), next = stops[index];
      if (last.x !== next.x && last.y !== next.y) push({ x: next.x, y: last.y });
      push(next);
    }
    return result;
  }
  function simplify(route) {
    const result = [];
    for (const point of route) {
      const last = result.at(-1); if (last && last.x === point.x && last.y === point.y) continue;
      result.push({ x: point.x, y: point.y });
      while (result.length >= 3) {
        const [a, b, c] = result.slice(-3);
        if (a.x === b.x && b.x === c.x && (b.y - a.y) * (c.y - b.y) >= 0 || a.y === b.y && b.y === c.y && (b.x - a.x) * (c.x - b.x) >= 0) result.splice(result.length - 2, 1);
        else break;
      }
    }
    return result;
  }
  // Pure terminal removal for both schematic edits and layout resizing.
  // Callers supply validated state, its endpoint map and the model limits.
  // Only a compatible two-wire chain is merged; all other shared conductors
  // retain their IDs, colors, routes and physical tap at a new junction.
  // This never allocates a wire or bridges a lamp's separate load terminals.
  function detach(state, port, ports, limits) {
    const incident = state.wires.filter(wire => wire.from === port || wire.to === port);
    if (!incident.length) return { state, reconnectedWireIds: [] };
    const remaining = state.wires.filter(wire => !incident.includes(wire));
    if (incident.length === 1) return { state: { ...state, wires: remaining }, reconnectedWireIds: [] };
    function retainSegments() {
      if (state.junctions.length >= limits.maxJunctions) throw new TypeError('保留原有分段需要一個共接點；共接點已達上限，請先移除不用的接點。');
      let sequence = state.nextJunctionId;
      while (state.junctions.some(junction => junction.id === 'j' + sequence)) sequence++;
      if (sequence >= 999999000) throw new TypeError('共接點識別編號已達上限，原接線尚未更動。');
      const id = 'j' + sequence, point = ports[port], destination = 'junction:' + id;
      const junction = { id, name: Array.from(point.label).slice(0, 35).join('') + ' 接續', x: point.x, y: point.y };
      return { state: { ...state, nextJunctionId: sequence + 1, junctions: [...state.junctions, junction],
        wires: state.wires.map(wire => incident.includes(wire) ? { ...wire, from: wire.from === port ? destination : wire.from, to: wire.to === port ? destination : wire.to } : wire) },
        reconnectedWireIds: incident.map(wire => wire.id) };
    }
    // A branch's upstream segment belongs to all downstream paths only once.
    if (incident.length > 2) return retainSegments();
    const resolved = colors(state, ports), metadata = merge(incident, incident.map(wire => resolved[wire.id].color));
    if (!metadata) return retainSegments();
    const [first, second] = incident;
    const from = first.from === port ? first.to : first.from, to = second.from === port ? second.to : second.from;
    // A second route between existing endpoints is still purchased conductor;
    // keeping its tap avoids silently dropping it as a duplicate endpoint pair.
    if (from === to || remaining.some(wire => wire.from === from && wire.to === to || wire.from === to && wire.to === from)) return retainSegments();
    const firstPoints = points(ports, first), secondPoints = points(ports, second);
    if (first.from === port) firstPoints.reverse();
    if (second.to === port) secondPoints.reverse();
    const bends = simplify([...firstPoints, ...secondPoints.slice(1)]).slice(1, -1);
    if (bends.length > limits.maxBends) return retainSegments();
    const replacement = { ...second, ...metadata, from, to, bends };
    return { state: { ...state, wires: [...remaining, replacement] }, reconnectedWireIds: [replacement.id] };
  }
  return Object.freeze({ PORT_COLORS, COLORS, colors, merge, points, detach });
});
