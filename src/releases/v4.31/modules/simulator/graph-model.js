(function (root, factory) {
  'use strict';
  const model = typeof module === 'object' && module.exports
    ? factory(require('../shared/controller-profiles.js'),require('../shared/lamp-numbers.js'))
    : factory(root.ControllerProfiles,root.LampNumbers);
  if (typeof module === 'object' && module.exports) module.exports = model;
  if (root) root.GraphModel = model;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (C,LampNumbers) {
  'use strict';

  const OUTPUTS = Object.freeze([
    Object.freeze({ id: 'white', label: '白線', color: '#ffffff', outline: '#526173' }),
    Object.freeze({ id: 'blue', label: '藍線', color: '#2868db', outline: '#184a9f' }),
    Object.freeze({ id: 'yellow', label: '黃線', color: '#efbb36', outline: '#815b05' })
  ]);
  const DIRECT_SOURCES = Object.freeze([
    Object.freeze({ id: 'live', label: '火線 L', color: '#c52e35', outline: '#87252c' }),
    Object.freeze({ id: 'switchedLive', label: '紅色控制線 L′', color: '#e15c44', outline: '#963327' })
  ]);
  const LAMP_SOURCES = Object.freeze([...OUTPUTS, ...DIRECT_SOURCES]);
  const SOURCES = Object.freeze([
    ...OUTPUTS,
    Object.freeze({ id: 'neutral', label: '中性線 N', color: '#28333f', outline: '#17212c' }),
    ...DIRECT_SOURCES
  ]);
  const OUTPUT_IDS = OUTPUTS.map(output => output.id);
  const SOURCE_IDS = SOURCES.map(source => source.id);
  // Default-profile aliases remain for older consumers; live calculations use
  // the profile stored with each state, never mutable global configuration.
  const PROFILE = C.get(), STAGES = PROFILE.stages;
  const CAPACITY = Object.freeze({ id: PROFILE.id, ...PROFILE.capacity });
  function profileFor(state) { return C.forState(state); }
  function stagesFor(state) { return profileFor(state).stages; }
  const LIMITS = Object.freeze({ minGroups: 0, maxGroups: 48, maxNameLength: 40, maxQuantity: 1000, maxWatts: 2000, maxJunctions: 4, maxLinks: 30 });

  function requireValue(condition, message) { if (!condition) throw new TypeError(message); }
  function isRecord(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const prototype = Object.getPrototypeOf(value);
    return prototype === null || Object.getPrototypeOf(prototype) === null && Object.prototype.toString.call(value) === '[object Object]';
  }
  function integerIn(value, min, max) { return Number.isSafeInteger(value) && value >= min && value <= max; }
  function requireNextGroupId(value) { requireValue(integerIn(value, 1, Number.MAX_SAFE_INTEGER - LIMITS.maxGroups), '燈具識別編號不正確。'); }
  function validName(name) { return typeof name === 'string' && name.trim().length > 0 && Array.from(name).length <= LIMITS.maxNameLength; }
  function exceedsRating(watts, rating) {
    return watts - rating > 64 * Number.EPSILON * Math.max(1, Math.abs(watts), rating);
  }
  function newGroup(id, number) {
    return { id, number, name:'燈具 ' + number, quantity: 1, watts: null, connections: { a: null, b: null } };
  }
  function defaultState() {
    return {
      schemaVersion: 3, profileId: PROFILE.id, stageIndex: 0, powerOn: true,
      groups: [newGroup('g1', 1), newGroup('g2', 2), newGroup('g3', 3)], nextId: 4, nextLampNumber:4,
      junctions: [], links: [], nextJunctionId: 1, nextLinkId: 1
    };
  }

  // Lamp leads and detachable node links are separate. A junction has no
  // built-in voltage: only zero-ohm links determine its electrical node.
  // Controller inputs and its product-specific black common remain fixed.
  function sanitize(raw) {
    requireValue(isRecord(raw), '接線設定必須是物件。');
    requireValue(raw.schemaVersion === 2 || raw.schemaVersion === 3 || raw.schemaVersion === 4, '請使用圖上接線版匯出的設定檔（版本 2 或 3）。');
    const profile = profileFor(raw);
    requireValue(integerIn(raw.stageIndex, 0, profile.stages.length - 1), '段位必須是第 1 至 ' + profile.stages.length + ' 段。');
    requireValue(typeof raw.powerOn === 'boolean', '供電狀態格式不正確。');
    requireValue(Array.isArray(raw.groups) && integerIn(raw.groups.length, LIMITS.minGroups, LIMITS.maxGroups), '燈具須為 0 至 48 組。');
    const numbering = LampNumbers.normalize(raw.groups,raw.nextLampNumber);
    requireNextGroupId(raw.nextId);
    const legacy = raw.schemaVersion === 2;
    const rawJunctions = legacy ? [] : raw.junctions;
    const rawLinks = legacy ? [] : raw.links;
    requireValue(Array.isArray(rawJunctions) && rawJunctions.length <= (raw.schemaVersion === 4 ? 160 : LIMITS.maxJunctions), '最多可設定 4 個共接點。');
    requireValue(Array.isArray(rawLinks) && rawLinks.length <= (raw.schemaVersion === 4 ? 512 : LIMITS.maxLinks), '連接線格式或數量不正確。');
    const nextJunctionId = legacy ? 1 : raw.nextJunctionId;
    const nextLinkId = legacy ? 1 : raw.nextLinkId;
    requireValue(integerIn(nextJunctionId, 1, 999999999999995), '共接點識別編號不正確。');
    requireValue(integerIn(nextLinkId, 1, 999999999999970), '連接線識別編號不正確。');
    const nodeIds = new Set(SOURCE_IDS);
    const junctions = rawJunctions.map(junction => {
      requireValue(isRecord(junction) && typeof junction.id === 'string' && /^j[1-9][0-9]{0,14}$/.test(junction.id), '共接點識別碼不正確。');
      requireValue(!nodeIds.has(junction.id), '共接點識別碼不能重複。');
      requireValue(validName(junction.name), '共接點名稱須為 1 至 40 個字。');
      nodeIds.add(junction.id);
      return { id: junction.id, name: junction.name };
    });
    const usedIds = new Set();
    const groups = raw.groups.map((group, index) => {
      const label = `第 ${index + 1} 組燈具`;
      requireValue(isRecord(group), `${label}格式不正確。`);
      requireValue(typeof group.id === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,47}$/.test(group.id), `${label}識別碼不正確。`);
      requireValue(!usedIds.has(group.id), '燈具識別碼不能重複。');
      usedIds.add(group.id);
      requireValue(validName(group.name), `${label}名稱須為 1 至 40 個字。`);
      requireValue(integerIn(group.quantity, 1, LIMITS.maxQuantity), `${label}數量須為 1 至 1000 的整數。`);
      requireValue(group.watts === null || (typeof group.watts === 'number' && Number.isFinite(group.watts) && group.watts >= 0 && group.watts <= LIMITS.maxWatts), `${label}每盞瓦數須留白，或介於 0 至 2000 W。`);
      requireValue(isRecord(group.connections), `${label}必須包含 A、B 兩個端點。`);
      for (const terminal of ['a', 'b']) {
        requireValue(group.connections[terminal] === null || nodeIds.has(group.connections[terminal]), `${label}端點 ${terminal.toUpperCase()} 須接已存在的線頭或共接點，也可留空。`);
      }
      return { id: group.id, number:numbering.numbers[index], name: group.name, quantity: group.quantity, watts: group.watts, connections: { a: group.connections.a, b: group.connections.b } };
    });
    const linkIds = new Set(), pairs = new Set();
    const links = rawLinks.map(link => {
      requireValue(isRecord(link) && typeof link.id === 'string' && /^l[1-9][0-9]{0,14}$/.test(link.id), '連接線識別碼不正確。');
      requireValue(!linkIds.has(link.id), '連接線識別碼不能重複。');
      requireValue(nodeIds.has(link.a) && nodeIds.has(link.b), '連接線兩端須接已存在的線頭或共接點。');
      requireValue(link.a !== link.b, '連接線不能連回同一個端點。');
      requireValue(!SOURCE_IDS.includes(link.a) || !SOURCE_IDS.includes(link.b), '兩個固定來源端點不能直接合併，請透過共接點接線。');
      const pair = [link.a, link.b].sort().join(':');
      requireValue(!pairs.has(pair), '同一對端點已有連接線，不能重複接線。');
      pairs.add(pair); linkIds.add(link.id);
      return { id: link.id, a: link.a, b: link.b };
    });
    return { schemaVersion: raw.schemaVersion === 4 ? 4 : 3, profileId: profile.id, stageIndex: raw.stageIndex, powerOn: raw.powerOn, groups, nextId: raw.nextId, nextLampNumber:numbering.nextLampNumber, junctions, links, nextJunctionId, nextLinkId };
  }

  function sourceList(state) {
    return [...SOURCES, ...state.junctions.map(junction => ({ id: junction.id, label: junction.name, code: junction.id.toUpperCase(), color: '#526a83', outline: '#263e56', kind: 'junction' }))];
  }
  function sourcesFor(state) { return sourceList(sanitize(state)); }

  function topologyFor(state, powerOn) {
    const ids = sourceList(state).map(source => source.id);
    const parents = new Map(ids.map(id => [id, id]));
    function find(id) {
      let root = id;
      while (parents.get(root) !== root) root = parents.get(root);
      while (parents.get(id) !== id) { const next = parents.get(id); parents.set(id, root); id = next; }
      return root;
    }
    function unite(a, b) { a = find(a); b = find(b); if (a !== b) parents.set(b, a); }
    state.links.forEach(link => unite(link.a, link.b));
    // Preserve the user's attachment side before the fixed wall switch closes.
    // L and L′ are one ideal node when closed, but their load accounting differs.
    const wireSources = new Map(ids.map(id => [id, SOURCE_IDS.filter(source => find(source) === find(id))]));
    const wallSwitchBypassed = find('live') === find('switchedLive');
    if (powerOn) unite('live', 'switchedLive');
    const byRoot = new Map();
    ids.forEach(id => { const root = find(id); if (!byRoot.has(root)) byRoot.set(root, []); byRoot.get(root).push(id); });
    const components = [], byId = new Map();
    for (const members of byRoot.values()) {
      // Stable node ids prefer the fixed source, so source-connected COM nodes
      // do not change identity when wire insertion order changes.
      const sources = SOURCE_IDS.filter(id => members.includes(id));
      const nodeId = sources[0] || [...members].sort()[0];
      const component = { nodeId, members, sources, terminals: [], edges: [] };
      components.push(component);
      members.forEach(id => byId.set(id, component));
    }
    const loads = state.groups.map(group => {
      const a = group.connections.a === null ? null : byId.get(group.connections.a);
      const b = group.connections.b === null ? null : byId.get(group.connections.b);
      for (const terminal of ['a', 'b']) {
        const component = terminal === 'a' ? a : b;
        if (component) component.terminals.push({ groupId: group.id, terminal });
      }
      return { group, a, b };
    });
    // These edges are loads, never ideal wires. They only propagate possible
    // coupling and identify unmodelled series/cross-output paths.
    for (const load of loads) {
      if (load.a && load.b && load.a !== load.b) { load.a.edges.push(load.b); load.b.edges.push(load.a); }
    }
    return { components, byId, loads, wireSources, wallSwitchBypassed };
  }

  function couplingFor(topology, activeSources) {
    const affected = new Set(), possibleLive = new Set();
    const traversable = component => componentKind(component) !== 'neutral';
    const visited = new Set();
    for (const start of topology.components.filter(traversable)) {
      if (visited.has(start)) continue;
      const queue = [start]; visited.add(start);
      for (let i = 0; i < queue.length; i++) {
        for (const neighbor of queue[i].edges) {
          if (traversable(neighbor) && !visited.has(neighbor)) { visited.add(neighbor); queue.push(neighbor); }
        }
      }
      const outputs = queue.flatMap(component => component.sources.filter(id => OUTPUT_IDS.includes(id)));
      const hasDirectSupply = queue.some(component => component.sources.some(id => id === 'live' || id === 'switchedLive'));
      if (outputs.length > 1 || outputs.length && hasDirectSupply) outputs.forEach(id => affected.add(id));
      if (queue.some(component => component.sources.some(id => activeSources.includes(id)))) {
        queue.forEach(component => possibleLive.add(component.nodeId));
        const red = topology.byId.get('switchedLive');
        if (queue.includes(red) && !red.sources.includes('live') && componentKind(red) !== 'neutral') affected.add('switchedLive');
      }
    }
    // Floating-node components with two distinct anchored boundaries can carry
    // load current through other lamps, even when their common return is open.
    const complexFloating = new Set(), floatingVisited = new Set();
    for (const start of topology.components.filter(component => !component.sources.length)) {
      if (floatingVisited.has(start)) continue;
      const queue = [start], boundaries = new Set(); floatingVisited.add(start);
      for (let i = 0; i < queue.length; i++) {
        for (const neighbor of queue[i].edges) {
          if (neighbor.sources.length) boundaries.add(neighbor.nodeId);
          else if (!floatingVisited.has(neighbor)) { floatingVisited.add(neighbor); queue.push(neighbor); }
        }
      }
      if (boundaries.size > 1) queue.forEach(component => complexFloating.add(component.nodeId));
    }
    return { affected, possibleLive, complexFloating };
  }

  function electricalNode(id, drive, potential, nominalVolts, label, detail) {
    return { id, nodeId: id, members: [id], sources: [], drive, potential, nominalVolts, label, detail, terminals: [], directTerminals: [], current: 'none' };
  }
  // The wall switch is the only internal connection modelled here. An IC output
  // tied to another source stays a conflict because its internal switch is unknown.
  function componentKind(component) {
    const sources = component.sources;
    if (sources.some(id => OUTPUT_IDS.includes(id))) return sources.length > 1 ? 'conflict' : 'output';
    if (sources.includes('live') && sources.includes('neutral')) return 'short';
    if (sources.includes('neutral')) return 'neutral';
    if (sources.includes('live')) return 'live';
    if (sources.includes('switchedLive')) return 'switched';
    return 'floating';
  }
  function buildElectrical(state, topology, activeSources, controllerPowered, coupling) {
    const nets = {}, physicalNets = {}, faults = [];
    for (const component of topology.components) {
      const { nodeId, sources, members } = component;
      const kind = componentKind(component);
      let node;
      if (kind === 'conflict' || kind === 'short') {
        const shorted = kind === 'short' || sources.includes('neutral') && sources.some(id => activeSources.includes(id));
        const message = shorted ? '供電火線經導線直接接到 N，形成短路；不推測保護動作或故障後電壓。' : 'IC 輸出與其他來源經導線併接，超出正常接法；不能視為一般供電回路。';
        faults.push({ type: shorted ? 'short-circuit' : 'source-tie', nodeId, sources: [...sources], members: [...members], message });
        node = electricalNode(nodeId, 'fault', 'fault', null, shorted ? '短路 · 電位未定' : '來源併接 · 未判定', message);
        node.current = 'unknown';
      } else if (kind === 'neutral') {
        node = electricalNode(nodeId, 'reference', 'neutral', 0, 'N 參考電位', '此節點經實際接線連到 N。0 V 是相對 N 的參考，不代表接地或沒有負載電流。');
      } else if (kind === 'live' || kind === 'output' && activeSources.includes(sources[0])) {
        node = electricalNode(nodeId, 'on', 'live', 110, '火線電位', kind === 'live'
          ? '此節點經導線或閉合的牆壁開關連到上游火線 L；110 V~ 是相對 N 的標稱值。'
          : '此節點經導線連到本段啟用的輸出；110 V~ 是標稱值，不是現場量測值。');
      } else if (coupling.possibleLive.has(nodeId)) {
        node = sources.length
          ? electricalNode(nodeId, 'off', 'backfeed', null, '可能回送帶電', '此端沒有確定的直接供電，但可經燈具連到火線；電位取決於未知的控制器與負載內部。')
          : electricalNode(nodeId, 'floating', 'possible-live', null, '浮接 · 可能經燈具帶電', '共接點未連到確定電源節點，但仍可能經燈具接到火線；不把它當成 N 或 0 V。');
      } else if (kind === 'output' && controllerPowered === null) {
        node = electricalNode(nodeId, 'uncertain', 'possible-live', null, '控制器供電未判定', '紅色控制線涉及可能回送或來源衝突；沒有控制器內部模型，不能判定此輸出的電位。');
      } else {
        node = electricalNode(nodeId, sources.length ? 'off' : 'floating', 'unknown', null, sources.length ? '電位未定' : '浮接 · 電位未定', sources.length
          ? '未供電不等於 N 或 0 V；未假定控制器關閉時完全隔離，亦未推算漏電或殘留電荷。'
          : '這個共接點未經導線連到任何固定來源；COM 名稱本身不賦予電位。');
      }
      if (sources.some(id => coupling.affected.has(id))) node.detail += ' 此節點涉及跨來源接法，相關負載亮滅與電流超出本模型。';
      Object.assign(node, { members: [...members], sources: [...sources], terminals: component.terminals.map(t => ({ ...t })) });
      physicalNets[nodeId] = node;
      for (const id of members) {
        nets[id] = { ...node, id, directTerminals: component.terminals.filter(t => state.groups.find(g => g.id === t.groupId).connections[t.terminal] === id).map(t => ({ ...t })) };
      }
    }
    const inputs = {
      upstreamLive: { ...nets.live, id: 'upstreamLive', detail: nets.live.detail + ' 牆壁開關不切斷上游 L 的直接分支。' },
      switchedLive: { ...nets.switchedLive, id: 'switchedLive', detail: nets.switchedLive.detail + ' 紅線固定接控制器輸入，可從線上分接。' },
      neutral: { ...nets.neutral, id: 'neutral', detail: nets.neutral.detail + ' 輸入黑線與黑色共用端 COM 內部相連；COM 本身不產生中性線電位。' }
    };
    return {
      model: 'conservative-label', nets, physicalNets, inputs, links: {}, faults,
      controllerPowered, wallSwitchBypassed: topology.wallSwitchBypassed,
      affectedOutputs: OUTPUT_IDS.filter(id => coupling.affected.has(id)),
      backfeedOutputs: OUTPUT_IDS.filter(id => nets[id].potential === 'backfeed'),
      currentLegend: { expected: '預期有負載電流', none: '無預期負載電流；不代表現場量測為 0 A', unknown: '負載電流無法判定' }
    };
  }

  function classifyLoad(load, topology, coupling) {
    const { a, b, group } = load;
    if (!a || !b) return { wiringStatus: 'incomplete', channel: null, reason: '未接完整' };
    if ([a, b].some(component => ['conflict', 'short'].includes(componentKind(component)))) {
      return { wiringStatus: 'source-conflict', channel: null, reason: '導線併接產生來源衝突，回路電位與亮滅無法判定' };
    }
    if (a === b) return { wiringStatus: 'same-source', channel: null, reason: '兩端同源，無有效電壓' };
    if (!a.sources.length || !b.sources.length) {
      if (coupling.complexFloating.has(a.nodeId) || coupling.complexFloating.has(b.nodeId)) return { wiringStatus: 'complex-network', channel: null, reason: '浮接共用線仍經其他燈具連到不同來源，可能形成串聯或回送；亮滅無法判定' };
      return { wiringStatus: 'floating-return', channel: null, reason: '共接點未接回電源，沒有完整供電回路' };
    }
    const aNeutral = componentKind(a) === 'neutral', bNeutral = componentKind(b) === 'neutral';
    if (aNeutral || bNeutral) {
      const reference = aNeutral ? group.connections.b : group.connections.a;
      const origins = topology.wireSources.get(reference);
      const channel = LAMP_SOURCES.some(source => source.id === reference) ? reference
        : origins.find(id => LAMP_SOURCES.some(source => source.id === id));
      return { wiringStatus: 'valid', channel, supplyKind: OUTPUT_IDS.includes(channel) ? 'ic' : 'direct', reason: '' };
    }
    return { wiringStatus: 'crossed-outputs', channel: null, reason: a.sources.every(id => OUTPUT_IDS.includes(id)) && b.sources.every(id => OUTPUT_IDS.includes(id)) ? '輸出互接，無法判定' : '跨來源接法，無法判定' };
  }

  function terminalStatesFor(group, nets) {
    const states = {};
    for (const terminal of ['a', 'b']) {
      const source = group.connections[terminal];
      if (source !== null) {
        const node = nets[source];
        states[terminal] = { nodeId: node.nodeId, potential: node.potential, nominalVolts: node.nominalVolts, label: node.label, detail: node.detail };
      } else {
        const otherSource = group.connections[terminal === 'a' ? 'b' : 'a'];
        const otherPotential = otherSource === null ? 'unknown' : nets[otherSource].potential;
        const possiblyLive = ['live', 'backfeed', 'possible-live', 'fault'].includes(otherPotential);
        states[terminal] = {
          nodeId: `isolated:${group.id}:${terminal}`, potential: possiblyLive ? 'possible-live' : 'unknown', nominalVolts: null,
          label: possiblyLive ? '可能經燈具帶電' : '未接線，電位未定',
          detail: possiblyLive ? '此端沒有接外線，但另一端連到可能帶電的節點，仍可能經燈具阻抗或耦合而帶電；不指定電壓。' : '沒有接外線不等於已確認無電。未建立燈具內部模型，因此保留電位未定。'
        };
      }
    }
    return states;
  }
  function mergeCurrent(first, second) {
    if (first === 'unknown' || second === 'unknown') return 'unknown';
    if (first === 'expected' || second === 'expected') return 'expected';
    return 'none';
  }

  function applyCurrents(state, topology, electrical, groups, powerOn) {
    const groupById = new Map(groups.map(group => [group.id, group]));
    for (const node of Object.values(electrical.physicalNets)) {
      node.current = node.terminals.reduce((current, terminal) => mergeCurrent(current, groupById.get(terminal.groupId).current), node.current);
      node.members.forEach(id => { electrical.nets[id].current = node.current; });
    }
    const outputLoadCurrent = OUTPUT_IDS.reduce((current, id) => mergeCurrent(current, electrical.nets[id].current), 'none');
    const outputCurrent = electrical.controllerPowered === null ? 'unknown' : electrical.controllerPowered ? outputLoadCurrent : 'none';
    if (electrical.controllerPowered === null) {
      const neutralNode = electrical.physicalNets[electrical.nets.neutral.nodeId];
      neutralNode.current = 'unknown';
      neutralNode.members.forEach(id => { electrical.nets[id].current = 'unknown'; });
    }
    const redNode = electrical.physicalNets[electrical.nets.switchedLive.nodeId];
    redNode.current = mergeCurrent(redNode.current, outputCurrent);
    redNode.members.forEach(id => { electrical.nets[id].current = redNode.current; });
    const adjacency = new Map(sourceList(state).map(s => [s.id, []]));
    const edges = [...state.links, ...(powerOn ? [{ id: 'wall-switch', a: 'live', b: 'switchedLive' }] : [])];
    edges.forEach(link => { adjacency.get(link.a).push({ to: link.b, id: link.id }); adjacency.get(link.b).push({ to: link.a, id: link.id }); });
    function reachable(start, excludedLink) {
      const reached = new Set([start]), queue = [start];
      for (let i = 0; i < queue.length; i++) for (const edge of adjacency.get(queue[i])) {
        if (edge.id !== excludedLink && !reached.has(edge.to)) { reached.add(edge.to); queue.push(edge.to); }
      }
      return reached;
    }
    function demandAcross(side) {
      const lamps = groups.reduce((acc, group) => {
        const aIn = side.has(group.connections.a), bIn = side.has(group.connections.b);
        return aIn !== bIn ? mergeCurrent(acc, group.current) : acc;
      }, 'none');
      return side.has('switchedLive') ? mergeCurrent(lamps, outputCurrent) : lamps;
    }
    for (const link of state.links) {
      const net = electrical.nets[link.a];
      const sideA = reachable(link.a, link.id);
      let current = 'none';
      if (sideA.has(link.b)) {
        // An ideal parallel wire loop has no resistance model to split current.
        current = net.current === 'none' ? 'none' : 'unknown';
      } else {
        const sideB = new Set(net.members.filter(id => !sideA.has(id)));
        // L′ is a tap on a conductor, not an independent voltage source.
        const anchors = net.sources.filter(id => id !== 'switchedLive');
        const sourcesA = anchors.filter(id => sideA.has(id));
        const sourcesB = anchors.filter(id => sideB.has(id));
        if (sourcesA.length && sourcesB.length) current = 'unknown';
        else {
          const demandSide = sourcesA.length ? sideB : sourcesB.length ? sideA : null;
          const currents = (demandSide ? [demandSide] : [sideA, sideB]).map(demandAcross);
          current = demandSide ? currents[0] : currents.every(value => value !== 'none') ? 'unknown' : 'none';
        }
      }
      if (net.potential === 'fault') current = 'unknown';
      electrical.links[link.id] = { ...link, nodeId: net.nodeId, net: net.nodeId, potential: net.potential, nominalVolts: net.nominalVolts, label: net.label, detail: net.detail, current };
    }
    const redDemand = groups.reduce((current, group) => group.channel === 'switchedLive'
      || group.isOn === null && ['a', 'b'].some(side => group.connections[side] && topology.wireSources.get(group.connections[side]).includes('switchedLive'))
      ? mergeCurrent(current, group.current) : current, outputCurrent);
    // External lamp returns join the drawn N rail, not the controller's black
    // input stub. Its own consumption is unknown without an internal model.
    electrical.controllerInputCurrent = outputCurrent;
    electrical.controllerNeutralCurrent = electrical.controllerPowered === false && electrical.nets.neutral.potential !== 'fault' ? 'none' : 'unknown';
    electrical.inputs.upstreamLive.current = electrical.nets.live.current;
    electrical.inputs.switchedLive.current = electrical.nets.switchedLive.potential === 'fault' ? 'unknown' : redDemand;
    electrical.inputs.neutral.current = electrical.nets.neutral.current;
    electrical.inputs.neutral.terminals = electrical.nets.neutral.terminals.map(terminal => ({ ...terminal }));
    const downstream = reachable('switchedLive', 'wall-switch');
    electrical.wallSwitchCurrent = !powerOn ? 'none'
      : electrical.nets.switchedLive.potential === 'fault' ? 'unknown'
      : downstream.has('live') ? electrical.nets.live.current === 'none' ? 'none' : 'unknown'
      : demandAcross(downstream);
  }

  function evaluateValidated(state, stageIndex, powerOn) {
    const profile = profileFor(state), stages = profile.stages, capacity = profile.capacity;
    requireValue(integerIn(stageIndex, 0, stages.length - 1), '預覽段位必須是第 1 至 ' + stages.length + ' 段。');
    requireValue(typeof powerOn === 'boolean', '預覽供電狀態格式不正確。');
    const topology = topologyFor(state, powerOn);
    const redKind = componentKind(topology.byId.get('switchedLive'));
    let controllerPowered = redKind === 'live' ? true : ['short', 'conflict'].includes(redKind) ? null : false;
    const activeChannels = controllerPowered === true ? [...stages[stageIndex]] : [];
    const activeSources = ['live', ...(controllerPowered === true ? ['switchedLive', ...activeChannels] : [])];
    const coupling = couplingFor(topology, activeSources);
    if (controllerPowered === false && redKind !== 'neutral' && coupling.possibleLive.has(topology.byId.get('switchedLive').nodeId)) controllerPowered = null;
    if (controllerPowered === null) OUTPUT_IDS.forEach(id => coupling.affected.add(id));
    const electrical = buildElectrical(state, topology, activeSources, controllerPowered, coupling);
    const channelWatts = { white: 0, blue: 0, yellow: 0 }, channelUnknownCounts = { white: 0, blue: 0, yellow: 0 };
    const directWatts = { live: 0, switchedLive: 0 }, directUnknownCounts = { live: 0, switchedLive: 0 };
    let directConnectedWatts = 0, directLiveWatts = 0, directUnknownWattsGroups = 0, directLoadCount = 0;
    let litGroupCount = 0, litLampCount = 0, validGroupCount = 0, incompleteGroupCount = 0, sameSourceGroupCount = 0, crossedGroupCount = 0, affectedGroupCount = 0;
    let floatingGroupCount = 0, complexGroupCount = 0, faultGroupCount = 0, liveWatts = 0, connectedWatts = 0, unknownWattsGroups = 0, unknownLiveGroups = 0;
    const groups = topology.loads.map(load => {
      const group = load.group, wiring = classifyLoad(load, topology, coupling);
      const powerWatts = group.watts === null ? null : group.quantity * group.watts;
      let isOn = false, reason = wiring.reason, status = wiring.wiringStatus, current = 'none', voltageAcross = null;
      if (wiring.wiringStatus === 'valid') {
        validGroupCount++;
        if (coupling.affected.has(wiring.channel)) {
          affectedGroupCount++; isOn = null; current = 'unknown'; status = 'affected-output';
          reason = '供電來源涉及跨接或可能回送，相關負載亮滅與電流無法判定';
        } else {
          isOn = activeSources.includes(wiring.channel); current = isOn ? 'expected' : 'none'; voltageAcross = isOn ? 110 : null;
          status = isOn ? 'on' : 'off';
          reason = isOn ? wiring.channel === 'live' ? '直接接 L 與 N，牆壁開關不切斷此支路'
            : wiring.channel === 'switchedLive' ? '紅色控制線已獲供電，不受 IC 段位控制' : '接線完整，這段輸出開啟'
            : controllerPowered === false ? '牆壁開關已斷開，控制器與紅線支路未獲供電' : '接線完整，這段輸出關閉';
        }
        if (wiring.supplyKind === 'direct') {
          directLoadCount++;
          if (powerWatts === null) { directUnknownWattsGroups++; directUnknownCounts[wiring.channel]++; }
          else { directConnectedWatts += powerWatts; directWatts[wiring.channel] += powerWatts; if (isOn) directLiveWatts += powerWatts; }
        } else {
          if (powerWatts === null) { unknownWattsGroups++; channelUnknownCounts[wiring.channel]++; }
          else { connectedWatts += powerWatts; channelWatts[wiring.channel] += powerWatts; }
        }
        if (isOn) { litGroupCount++; litLampCount += group.quantity; if (powerWatts === null) unknownLiveGroups++; else liveWatts += powerWatts; }
      } else if (wiring.wiringStatus === 'incomplete') incompleteGroupCount++;
      else if (wiring.wiringStatus === 'same-source') { sameSourceGroupCount++; voltageAcross = 0; }
      else if (wiring.wiringStatus === 'floating-return') floatingGroupCount++;
      else {
        if (wiring.wiringStatus === 'crossed-outputs') crossedGroupCount++;
        else if (wiring.wiringStatus === 'source-conflict') faultGroupCount++;
        else complexGroupCount++;
        isOn = null; current = 'unknown';
      }
      return { ...group, connections: { ...group.connections }, ...wiring, status, reason, isOn, powerWatts, terminalStates: terminalStatesFor(group, electrical.nets), current, voltageAcross };
    });
    applyCurrents(state, topology, electrical, groups, powerOn);
    const overloadedChannels = Number.isFinite(capacity.perChannelWatts) ? OUTPUT_IDS.filter(channel => exceedsRating(channelWatts[channel], capacity.perChannelWatts)) : [];
    const capacityKnown = Number.isFinite(capacity.perChannelWatts) && Number.isFinite(capacity.totalWatts);
    const indeterminateGroupCount = groups.filter(group => group.isOn === null).length;
    return {
      stageIndex, powerOn, controllerPowered, wallSwitchBypassed: topology.wallSwitchBypassed, activeChannels, groups, litGroupCount, litLampCount, validGroupCount, incompleteGroupCount, sameSourceGroupCount,
      crossedGroupCount, affectedGroupCount, floatingGroupCount, complexGroupCount, faultGroupCount, indeterminateGroupCount,
      invalidGroupCount: groups.length - validGroupCount, unassessedGroupCount: indeterminateGroupCount,
      liveWatts, connectedWatts, knownWatts: connectedWatts, unknownWattsGroups, unknownLiveGroups, channelWatts, channelUnknownCounts,
      directWatts, directUnknownCounts, directConnectedWatts, directLiveWatts, directUnknownWattsGroups, directLoadCount, allConnectedWatts: connectedWatts + directConnectedWatts,
      capacityProfile: { id: profile.id, ...capacity }, capacityKnown, overloadedChannels, totalOverload: Number.isFinite(capacity.totalWatts) ? exceedsRating(connectedWatts, capacity.totalWatts) : null, electrical
    };
  }
  function evaluate(state, stageIndex = state.stageIndex, powerOn = state.powerOn) { return evaluateValidated(sanitize(state), stageIndex, powerOn); }
  function setTerminal(state, groupId, terminal, source) {
    const next = sanitize(state);
    requireValue(terminal === 'a' || terminal === 'b', '燈具端點必須是 a 或 b。');
    requireValue(source === null || sourceList(next).some(item => item.id === source), '請選擇 L、紅色控制線 L′、白、藍、黃、N 或已存在的共接點。');
    const group = next.groups.find(item => item.id === groupId);
    requireValue(Boolean(group), '找不到這組燈具。');
    group.connections[terminal] = source;
    return next;
  }
  function connect(state, groupId, terminal, source) {
    requireValue(source !== null, '請選擇接線來源；移除接線請使用 disconnect。');
    return setTerminal(state, groupId, terminal, source);
  }
  function disconnect(state, groupId, terminal) { return setTerminal(state, groupId, terminal, null); }
  function outputTerminal(state, group) {
    const { a, b } = group.connections, topology = topologyFor(state, false);
    const supply = ref => ref !== null && topology.byId.get(ref).sources.some(source => LAMP_SOURCES.some(item => item.id === source));
    if (supply(a)) return 'a';
    if (supply(b)) return 'b';
    // With no identified supply yet, retain an existing N/common attachment.
    // An entirely empty lamp starts at A; choosing an output never fills B.
    return a === 'neutral' || state.junctions.some(junction => junction.id === a) ? 'b' : 'a';
  }
  function lampOutputTerminal(state, groupId) {
    const clean = sanitize(state), group = clean.groups.find(item => item.id === groupId);
    requireValue(Boolean(group), '找不到這組燈具。');
    return outputTerminal(clean, group);
  }
  function recommendOutputForStages(stages, allowSwitchedLive = false, profileId = C.DEFAULT_ID) {
    const profile = typeof profileId === 'object' ? profileFor(profileId) : C.get(profileId);
    requireValue(Array.isArray(stages) && stages.length === profile.stages.length && stages.every(value => typeof value === 'boolean'), '請選擇 ' + profile.stages.length + ' 個段位的亮滅。');
    const pattern = stages.map(value => value ? '1' : '0').join('');
    const source = profile.outputs.find(id => profile.stages.every((active, index) => active.includes(id) === stages[index]));
    if (source) return { possible: true, pattern, source, direct: false, reason: '可用單一 IC ' + LAMP_SOURCES.find(item => item.id === source).label + ' 達成；另一端須有完整中性線回路。' };
    if (stages.every(Boolean)) return allowSwitchedLive
      ? { possible: true, pattern, source: 'switchedLive', direct: true, reason: '改接牆壁開關控制線 L′：開關開時所有段位皆亮，不經 IC 輸出。' }
      : { possible: false, pattern, source: null, direct: true, reason: '單一 IC 輸出不能所有段位皆亮。若要跟隨牆壁開關，請明確勾選改用控制線 L′。' };
    return { possible: false, pattern, source: null, direct: false, reason: stages.every(value => !value)
      ? '未選任何亮燈段位。若要這組一直不亮，可拔除供電線；不會自動修改接線。'
      : '這個組合無法由這顆 IC 的單一路輸出達成；不能把不同輸出併接。' };
  }
  function connectLamp(state, groupId, source, returnNode) {
    requireValue(source === null || LAMP_SOURCES.some(item => item.id === source), '請選 L、紅色控制線 L′、白、藍或黃線。');
    const next = sanitize(state);
    const group = next.groups.find(item => item.id === groupId);
    requireValue(Boolean(group), '找不到這組燈具。');
    const junctionIds = next.junctions.map(junction => junction.id);
    requireValue(returnNode === undefined || returnNode === 'neutral' || junctionIds.includes(returnNode), '回線須接中性線 N 或已存在的共接點。');
    if (source === null) { group.connections = { a: null, b: null }; return next; }
    // Quick channel changes preserve a user's common-return wiring, including
    // an unplugged node link. They must not silently reconnect a floating COM to N.
    if (returnNode === undefined) {
      const { a, b } = group.connections;
      returnNode = a === 'neutral' || b === 'neutral' ? 'neutral'
        : junctionIds.includes(b) ? b : junctionIds.includes(a) ? a : 'neutral';
    }
    group.connections = group.connections.a === returnNode ? { a: returnNode, b: source } : { a: source, b: returnNode };
    return next;
  }
  function demoState() {
    const state = defaultState();
    ['blue', 'yellow', 'white'].forEach((source, index) => { state.groups[index].connections = { a: source, b: 'neutral' }; });
    return state;
  }
  function addJunction(state, name) {
    const next = sanitize(state);
    requireValue(next.junctions.length < (next.schemaVersion === 4 ? 160 : LIMITS.maxJunctions), next.schemaVersion === 4 ? '共接點數量已達上限。' : '最多可設定 4 個共接點。');
    while (next.junctions.some(j => j.id === `j${next.nextJunctionId}`)) next.nextJunctionId++;
    const sequence = next.nextJunctionId++;
    const junctionName = name === undefined ? `共接點 ${sequence}` : name;
    requireValue(validName(junctionName), '共接點名稱須為 1 至 40 個字。');
    next.junctions.push({ id: `j${sequence}`, name: junctionName });
    return next;
  }
  function removeJunction(state, id) {
    const next = sanitize(state);
    requireValue(next.junctions.some(j => j.id === id), '找不到這個共接點。');
    next.junctions = next.junctions.filter(j => j.id !== id);
    next.links = next.links.filter(link => link.a !== id && link.b !== id);
    next.groups.forEach(group => { for (const t of ['a', 'b']) if (group.connections[t] === id) group.connections[t] = null; });
    return next;
  }
  function connectNodes(state, a, b) {
    const next = sanitize(state);
    const nodes = sourceList(next).map(source => source.id);
    requireValue(nodes.includes(a) && nodes.includes(b), '連接線兩端須接已存在的線頭或共接點。');
    requireValue(a !== b, '連接線不能連回同一個端點。');
    requireValue(!SOURCE_IDS.includes(a) || !SOURCE_IDS.includes(b), '兩個固定來源端點不能直接合併，請透過共接點接線。');
    requireValue(!next.links.some(link => (link.a === a && link.b === b) || (link.a === b && link.b === a)), '同一對端點已有連接線，不能重複接線。');
    requireValue(next.links.length < (next.schemaVersion === 4 ? 512 : LIMITS.maxLinks), '連接線數量已達上限。');
    while (next.links.some(link => link.id === `l${next.nextLinkId}`)) next.nextLinkId++;
    next.links.push({ id: `l${next.nextLinkId++}`, a, b });
    return next;
  }
  function disconnectLink(state, id) {
    const next = sanitize(state);
    requireValue(next.links.some(link => link.id === id), '找不到這條連接線。');
    next.links = next.links.filter(link => link.id !== id);
    return next;
  }
  // Mutate only the private, validated copy owned by addGroup/setGroupCount.
  function appendGroups(next, count) {
    const usedIds = new Set(next.groups.map(group => group.id));
    while (next.groups.length < count) {
      requireNextGroupId(next.nextId);
      while (usedIds.has(`g${next.nextId}`)) next.nextId++;
      const sequence = next.nextId++;
      next.groups.push(newGroup(`g${sequence}`, LampNumbers.allocate(next)));
    }
    return next;
  }
  function addGroup(state) {
    const next = sanitize(state);
    requireValue(next.groups.length < LIMITS.maxGroups, '最多可設定 48 組燈具。');
    return appendGroups(next, next.groups.length + 1);
  }
  function removeGroup(state, groupId) {
    const next = sanitize(state);

    requireValue(next.groups.some(group => group.id === groupId), '找不到這組燈具。');
    next.groups = next.groups.filter(group => group.id !== groupId);
    return next;
  }
  function setGroupCount(state, count) {
    requireValue(integerIn(count, LIMITS.minGroups, LIMITS.maxGroups), '燈具組數必須是 0 至 48 的整數。');
    const next = sanitize(state);
    if (next.groups.length > count) next.groups = next.groups.slice(0, count);
    return appendGroups(next, count);
  }
  function stageSummary(state) {
    const valid = sanitize(state);
    return stagesFor(valid).map((_, stageIndex) => ({ label: `第 ${stageIndex + 1} 段`, ...evaluateValidated(valid, stageIndex, true) }));
  }
  return Object.freeze({ OUTPUTS, LAMP_SOURCES, SOURCES, STAGES, PROFILE, CAPACITY, profileFor, stagesFor, LIMITS, defaultState, demoState, sanitize, sourcesFor, evaluate, connect, disconnect, connectLamp, lampOutputTerminal, recommendOutputForStages, addJunction, removeJunction, connectNodes, disconnectLink, addGroup, removeGroup, setGroupCount, stageSummary });
});
