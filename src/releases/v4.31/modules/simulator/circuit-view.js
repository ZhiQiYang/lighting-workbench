(function (root, factory) {
  'use strict';
  const commonJS = typeof module === 'object' && module.exports;
  const model = commonJS ? require('./graph-model.js') : root.GraphModel;
  const routing = commonJS ? require('./graph-routing.js') : root.GraphRouting;
  const numbers = commonJS ? require('../shared/lamp-numbers.js') : root.LampNumbers;
  const neutral = commonJS ? require('../shared/neutral-wire.js') : root.NeutralWire;
  const view = factory(model, routing, numbers, neutral);
  if (commonJS) module.exports = view;
  if (root) root.CircuitView = view;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (M, R, numbers, N) {
  'use strict';
  const SOURCES = Object.fromEntries(M.SOURCES.map(s => [s.id, s]));
  const CODES = { white: '白', blue: '藍', yellow: '黃', neutral: 'N', live: 'L', switchedLive: 'L′' };
  const POTENTIALS = {
    live: { color: '#ba6205', halo: '#ffd790', fill: '#fff2d8', text: '110 V~', short: '110 V~', dash: '' },
    neutral: { color: '#CBD5E1', halo: '#A8B5C4', fill: '#07111E', text: 'N · 0 V', short: 'N · 0 V', dash: '' },
    unknown: { color: '#775198', halo: '#d5c2e7', fill: '#f4eef9', text: '? 電位未定', short: '? 未定', dash: '4 3' },
    backfeed: { color: '#9c4c17', halo: '#f9bf85', fill: '#fff0df', text: '可能回送', short: '可能回送', dash: '4 3' },
    fault: { color: '#b62f36', halo: '#ffb1b6', fill: '#fff0f1', text: '接線衝突', short: '接線衝突', dash: '3 2' },
    'possible-live': { color: '#9c4c17', halo: '#f9bf85', fill: '#fff0df', text: '可能帶電', short: '可能帶電', dash: '4 3' }
  };
  function escape(v) { return String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]); }
  function el(tag, attrs, content) {
    attrs = { ...attrs };
    // Explicit opacity is also understood by SVG-only file previewers.
    if (attrs.fill === 'transparent') { attrs.fill = '#fff'; attrs['fill-opacity'] = 0; }
    if (attrs.stroke === 'transparent') { attrs.stroke = '#000'; attrs['stroke-opacity'] = 0; }
    return '<' + tag + Object.entries(attrs).map(([k, v]) => ' ' + k + '="' + escape(v) + '"').join('') + '>' + (content || '') + '</' + tag + '>';
  }
  function text(x, y, v, attrs) { return el('text', { x, y, fill: '#263b4d', 'font-size': 13, ...attrs }, escape(v)); }
  function path(d, stroke, width, attrs) { return el('path', { d, stroke, 'stroke-width': width, fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', ...attrs }); }
  function circle(x, y, r, attrs) { return el('circle', { cx: x, cy: y, r, ...attrs }); }
  function code(id) { return CODES[id] || (/^j\d+$/.test(id || '') ? Number(id.slice(1)) >= 900000000000 ? 'C' + id.slice(-4) : id.toUpperCase() : id ? 'COM' : '未接'); }
  function sourceName(id, state) {
    const junction = state && (state.junctions || []).find(item => item.id === id);
    return id === 'neutral' ? '中性線 N' : SOURCES[id] ? SOURCES[id].label : junction ? junction.name : code(id) + ' 共接點';
  }
  function wireStyle(id, electrical) {
    if (SOURCES[id]) return SOURCES[id];
    if (id === 'open') return { color: '#c8d1d8', outline: '#758491' };
    if (id === 'red') return { color: '#ce3f46', outline: '#952d38' };
    const sources = electrical && electrical.sources || (electrical && electrical.potential !== 'fault' && SOURCES[electrical.nodeId] ? [electrical.nodeId] : []);
    return sources.length === 1 && SOURCES[sources[0]] ? SOURCES[sources[0]] : { color: '#738697', outline: '#3a4b5a' };
  }
  function pot(state) { return POTENTIALS[state.potential] || POTENTIALS.unknown; }
  function statusLabel(g) {
    if (g.panelUnassigned && g.reasonCode === 'panel-unassigned') return '未指派・不亮';
    if (g.reasonCode === 'switched-live-backfeed') return 'L′ 可能回送 · 未判定';
    if (g.reasonCode === 'controller-inputs-same-node') return 'IC 輸入同點 · 預期滅';
    if (g.status === 'controller-feed-unknown') return 'IC 供電未判定';
    if (g.status === 'controller-feed') return 'IC 輸入未接齊 · 不亮';
    if (g.status === 'source-conflict') return '接線衝突 · 未判定';
    if (g.status === 'floating-return') return '共用回線未接通 · 不亮';
    if (g.status === 'complex-network') return '共接回路複雜 · 未判定';
    if (g.isOn === null) return g.status === 'affected-output' ? '受跨接影響 · 未判定' : '跨輸出 · 未判定';
    if (g.wiringStatus === 'incomplete') return !g.connections.a && !g.connections.b ? '尚未接線' : '缺 ' + (g.connections.a ? 'B' : 'A') + ' 端 · 不亮';
    if (g.wiringStatus === 'same-source') return '兩端同節點 · 不亮';
    return g.isOn ? '預期亮' + (g.quantity > 1 ? ' · ' + g.quantity + ' 盞' : '') : '未啟用 · 預期滅';
  }

  function lampEnd(port) {
    const match = /^lamp:([^:]+):([ab])$/.exec(port);
    return match && { groupId: match[1], terminal: match[2] };
  }

  // A physical daisy-chain has one conductor per pair of lamp terminals.
  // The graph's projected common net still supplies its electrical state.

  // A schematic link may stand in for a physical path through several lamp
  // terminals. Once that path is drawn explicitly it must not appear twice.
  function branchLinks(state, physical, directWires) {
    const links = state.links || [];
    if (!links.length) return links;
    const refs = { live: 'box:live', switchedLive: 'box:control', neutral: 'box:neutral',
      white: 'ic:white', blue: 'ic:blue', yellow: 'ic:yellow' };
    for (const junction of physical.junctions || []) refs[junction.id] = 'junction:' + junction.id;
    const components = new Map(), directIds = new Set(directWires.map(wire => wire.id));
    function component(port) {
      let root = port;
      while (components.has(root)) root = components.get(root);
      return root;
    }
    function join(a, b) {
      const first = component(a), second = component(b);
      if (first !== second) components.set(first, second);
    }
    join('ic:neutral', 'ic:common');
    for (const wire of physical.wires || []) if (!directIds.has(wire.id)) join(wire.from, wire.to);
    const sameBranch = (a, b) => refs[a] && refs[b] && component(refs[a]) === component(refs[b]);
    return links.filter(link => {
      if (refs[link.a] && refs[link.b]) return sameBranch(link.a, link.b);
      const synthetic = refs[link.a] ? link.b : link.a;
      const peer = link.a === synthetic ? link.b : link.a;
      if (!refs[peer]) return true;
      // A synthetic source junction is meaningful only where at least two
      // sources still meet without travelling through a drawn lamp conductor.
      return links.some(other => other !== link && (
        other.a === synthetic && sameBranch(peer, other.b) || other.b === synthetic && sameBranch(peer, other.a)));
    });
  }

  // In the tidy view each lamp terminal is drawn as one tap on its net's
  // trunk. Common points merge along the graph's own links: a net with one
  // source uses that source's trunk, a net without a source keeps one local
  // trunk, and a net joining several sources stays as drawn so the conflict
  // remains visible. The physical path is kept only as a note.
  const SOURCE_PORTS = { 'box:live': 'live', 'box:control': 'switchedLive', 'box:neutral': 'neutral',
    'ic:white': 'white', 'ic:blue': 'blue', 'ic:yellow': 'yellow' };
  const INPUT_PINS = ['ic:red', 'ic:neutral', 'ic:common'];
  // Trace the installed conductor on each pin independently. The two black
  // pins share potential inside the IC, but can have different external leads.
  function installedDestination(pin, adjacent) {
    const pending = [...(adjacent.get(pin) || [])];
    if (!pending.length) return 'open';
    const visited = new Set([pin]), sources = new Set();
    let attachment = 'junction';
    while (pending.length) {
      const next = pending.pop();
      if (visited.has(next)) continue;
      visited.add(next);
      if (SOURCE_PORTS[next]) { sources.add(SOURCE_PORTS[next]); continue; }
      if (lampEnd(next)) attachment = 'load';
      else if (INPUT_PINS.includes(next)) { attachment = 'controller'; continue; }
      for (const peer of adjacent.get(next) || []) pending.push(peer);
    }
    return sources.size > 1 ? 'conflict' : sources.values().next().value || attachment;
  }
  function installedInputs(physical) {
    const adjacent = new Map();
    const connect = (a, b) => { if (!adjacent.has(a)) adjacent.set(a, []); adjacent.get(a).push(b); };
    for (const wire of physical.wires || []) { connect(wire.from, wire.to); connect(wire.to, wire.from); }
    const inputLeads = Object.fromEntries(INPUT_PINS.map(pin => [pin, installedDestination(pin, adjacent)]));
    return { adjacent, connect, inputLeads };
  }
  function tidyNets(state, physical) {
    const junctionIds = new Set((state.junctions || []).map(item => item.id)), root = new Map();
    const find = id => root.has(id) && root.get(id) !== id ? find(root.get(id)) : id;
    for (const link of state.links || []) { const a = find(link.a), b = find(link.b); if (a !== b) root.set(a, b); }
    const members = new Map();
    for (const id of [...junctionIds, ...(state.links || []).flatMap(link => [link.a, link.b])]) {
      const key = find(id);
      if (!members.has(key)) members.set(key, new Set());
      members.get(key).add(id);
    }
    const alias = new Map();
    for (const ids of members.values()) {
      const sources = [...ids].filter(id => !junctionIds.has(id));
      if (sources.length > 1) continue;
      const target = sources[0] || [...junctionIds].find(id => ids.has(id));
      for (const id of ids) if (junctionIds.has(id) && id !== target) alias.set(id, target);
    }
    const { adjacent, connect, inputLeads } = installedInputs(physical);
    const names = new Map(state.groups.map(group => [group.id, numbers.label(group)]));
    for (const junction of physical.junctions || []) names.set('junction:' + junction.id, junction.name);
    connect('ic:neutral', 'ic:common');
    connect('ic:common', 'ic:neutral');
    const parent = new Map(), queue = [];
    for (const port of adjacent.keys()) if (SOURCE_PORTS[port]) { parent.set(port, null); queue.push(port); }
    while (queue.length) {
      const port = queue.shift();
      for (const next of adjacent.get(port)) {
        if (parent.has(next) || SOURCE_PORTS[next]) continue;
        parent.set(next, port);
        queue.push(next);
      }
    }
    const notes = new Map();
    for (const [port, from] of parent) {
      const end = lampEnd(port), hop = from && lampEnd(from);
      if (!end || !from) continue;
      if (hop && hop.groupId !== end.groupId) notes.set(port, '經' + names.get(hop.groupId) + ' 跳接');
      else if (from.startsWith('junction:') && alias.has(from.slice(9)) && !junctionIds.has(alias.get(from.slice(9)))) notes.set(port, '經' + names.get(from));
    }
    return { alias, notes, inputLeads };
  }

  function diagramWires(state, physical = {}, { organized = false } = {}) {
    const peers = new Map(), external = new Set(), directWires = [];
    function addPeer(port, endpoint, wireId) {
      if (!peers.has(port)) peers.set(port, []);
      peers.get(port).push({ ...endpoint, wireId });
    }
    for (const wire of physical.wires || []) {
      const a = lampEnd(wire.from), b = lampEnd(wire.to);
      if (a && b && wire.from !== wire.to) {
        directWires.push(wire);
        addPeer(wire.from, b, wire.id);
        addPeer(wire.to, a, wire.id);
      } else {
        if (a) external.add(wire.from);
        if (b) external.add(wire.to);
      }
    }
    const links = state.links || [], junctions = state.junctions || [];
    if (organized) {
      const { alias, notes, inputLeads } = tidyNets(state, physical);
      const net = id => alias.get(id) || id;
      const groups = state.groups.map(group => ({ ...group, connections: { a: net(group.connections.a), b: net(group.connections.b) } }));
      const used = new Set(groups.flatMap(group => [group.connections.a, group.connections.b]));
      const tidyLinks = links.map(link => ({ ...link, a: net(link.a), b: net(link.b) })).filter(link => link.a !== link.b);
      const linked = new Set(tidyLinks.flatMap(link => [link.a, link.b]));
      const physicalIds = new Set((physical.junctions || []).map(item => item.id));
      // Keep an unused physical terminal below the rack so the user can pick it
      // up again. Only a net with lamp taps has a span for a local trunk.
      const kept = junctions.filter(item => !alias.has(item.id) && (physicalIds.has(item.id) || used.has(item.id) || linked.has(item.id)))
        .map(item => used.has(item.id) && !linked.has(item.id) ? { ...item, tidyLocal: true } : item);
      const shown = new Set(kept.map(item => item.id)), all = new Set(junctions.map(item => item.id));
      return { groups, links: tidyLinks.filter(link => [link.a, link.b].every(id => !all.has(id) || shown.has(id))), junctions: kept, peers,
        directWires: directWires.filter(w => lampEnd(w.from).groupId === lampEnd(w.to).groupId), jumpers: notes, inputLeads };
    }
    const {inputLeads} = installedInputs(physical);
    if (!directWires.length) return { groups: state.groups, links, junctions, peers, directWires, inputLeads };
    const groups = state.groups.map(group => {
      const connections = { ...group.connections };
      for (const terminal of ['a', 'b']) {
        const port = 'lamp:' + group.id + ':' + terminal;
        if (peers.has(port) && !external.has(port)) connections[terminal] = null;
      }
      return { ...group, connections };
    });
    const used = new Set((physical.junctions || []).map(junction => junction.id));
    for (const group of groups) { used.add(group.connections.a); used.add(group.connections.b); }
    const visibleLinks = branchLinks(state, physical, directWires);
    for (const link of visibleLinks) { used.add(link.a); used.add(link.b); }
    return { groups, links: visibleLinks, junctions: junctions.filter(item => used.has(item.id)), peers, directWires, inputLeads };
  }

  // Give each overlapping run its own track. Disjoint intervals can share the
  // same track, so chains of many lamps do not spread across the whole canvas.
  function reserveTrack(lanes, key, low, high) {
    if (!lanes.has(key)) lanes.set(key, []);
    const slots = lanes.get(key);
    let rank = slots.findIndex(slot => slot.every(span => high + 1 < span[0] || low > span[1] + 1));
    if (rank < 0) { rank = slots.length; slots.push([]); }
    slots[rank].push([low, high]);
    return rank;
  }
  function directRoutes(layout, wires, groups) {
    const runs = new Map(), spans = new Map();
    const lamps = Object.values(layout.lamps);
    const endsFor = port => {
      const { groupId, terminal } = lampEnd(port), lamp = layout.lamps[groupId];
      return { ...lamp[terminal], side: terminal === 'a' ? -1 : 1, cx: lamp.cx };
    };
    const usedExits = new Map();
    const organizedDegrees = new Map();
    if (layout.organized) {
      for (const { from, to } of wires) for (const port of [from, to]) {
        organizedDegrees.set(port, (organizedDegrees.get(port) || 0) + 1);
      }
    }
    const branches = new Map(groups.map(group => [group.id, group.connections]));
    function offsetExit(port, end, other) {
      const key = lampEnd(port), used = usedExits.get(port) || 0;
      usedExits.set(port, used + 1);
      const hasHorizontalBranch = branches.get(key.groupId)[key.terminal] &&
        (layout.branchOffsets[key.groupId][key.terminal] === 0 || Number.isFinite(layout.branchApproaches?.[key.groupId]?.[key.terminal]));
      if (!used && !hasHorizontalBranch) return 0;
      if (layout.organized) {
        // Allocate exits per terminal. Neighbors above and below the pin must
        // never give two real wires the very same horizontal run.
        const slot = hasHorizontalBranch ? used : used - 1;
        const count = organizedDegrees.get(port) - (hasHorizontalBranch ? 0 : 1);
        if (!hasHorizontalBranch && branches.get(key.groupId)[key.terminal]) {
          // A reversed feed already approaches from above the pin.
          return (slot + 1) * Math.min(11, 18 / count);
        }
        const step = Math.min(11, 18 / Math.ceil(count / 2));
        return (slot % 2 ? -1 : 1) * (1 + Math.floor(slot / 2)) * step;
      }
      const direction = other.y >= end.y ? 1 : -1;
      return direction * (used % 2 ? -1 : 1) * Math.min(17, 11 + Math.floor(used / 2) * 3);
    }
    const plans = wires.map(wire => {
      const a = endsFor(wire.from), b = endsFor(wire.to);
      a.exit = offsetExit(wire.from, a, b); b.exit = offsetExit(wire.to, b, a);
      const left = a.x < b.x ? a : b, right = left === a ? b : a;
      const straight = !a.exit && !b.exit && a.y === b.y && left.side === 1 && right.side === -1 &&
        !lamps.some(lamp => lamp.cy === a.y && lamp.cx > left.x && lamp.cx < right.x);
      const sameTrack = a.x === b.x && a.side === b.side;
      const row = Math.max(a.y, b.y);
      const crossRank = !straight && !sameTrack ? reserveTrack(spans, row, left.x - 40, right.x + 40) : 0;
      const legs = [a, b].map((end, index) => {
        const key = end.cx + ':' + end.side;
        const far = sameTrack ? (index ? a.y : b.y) : row - 49;
        const rank = straight || (sameTrack && index) ? 0 : reserveTrack(runs, key, Math.min(end.y, far), Math.max(end.y, far));
        return { key, rank };
      });
      return { wire, a, b, legs, straight, sameTrack, row, crossRank };
    });
    return plans.map(({ wire, a, b, legs, straight, sameTrack, row, crossRank }) => {
      const points = [a];
      if (!straight) {
        const sideX = (end, leg) => {
          const count = runs.get(leg.key).length;
          const room = Math.max(9, layout.lampRailGap / 2 - Math.abs(end.x - end.cx) - 3);
          const inner = Math.min(layout.mobile ? 30 : 41, room / (count > 1 ? 1.7 : 1));
          const gap = Math.min(10, (room - inner) / Math.max(1, count - 1));
          return end.x + end.side * (inner + leg.rank * gap);
        };
        const ax = sideX(a, legs[0]), bx = sameTrack ? ax : sideX(b, legs[1]);
        if (a.exit) points.push({ x: a.x, y: a.y + a.exit });
        points.push({ x: ax, y: a.y + a.exit });
        if (!sameTrack) {
          const ranks = spans.get(row).length;
          const crossY = row - 50 - crossRank * Math.min(8, 13 / Math.max(1, ranks - 1));
          points.push({ x: ax, y: crossY }, { x: bx, y: crossY });
        }
        points.push({ x: bx, y: b.y + b.exit });
        if (b.exit) points.push({ x: b.x, y: b.y + b.exit });
      }
      points.push(b);
      return { ...wire, points, source: 'direct:' + wire.id };
    });
  }

  function phoneCaptionRows(caption, width) {
    const rows = [];
    let line = '', used = 0;
    for (const char of caption) {
      const advance = char.codePointAt(0) < 128 ? 8 : 13;
      if (line && used + advance > width) { rows.push(line); line = ''; used = 0; }
      line += char;
      used += advance;
    }
    if (line) rows.push(line);
    return rows;
  }
  function phoneLayout(width, groups, junctions, links, notes, physicalJunctions, states) {
    const sources = {}, railXs = {}, lamps = {}, commonPoints = {}, linkYs = {};
    const railBounds = {}, branchOffsets = {}, branchApproaches = {};
    const neutralX = width - 14;
    const cardWidth = Math.min(120, width - 233);
    const bx = neutralX - 44, ax = bx - cardWidth;
    const exteriorSwitchedBranch = groups.some(group => Object.values(group.connections).includes('switchedLive')) ||
      links.some(link => link.a === 'switchedLive' || link.b === 'switchedLive');
    // Route a lamp on L′ below the rocker. Running its return bend through
    // the line feeding the other side of the switch visually shorts L to L′.
    const inputChannel = exteriorSwitchedBranch ? 32 : 0;
    const chip = {x:Math.max(20, width - 334), y:64 + inputChannel, w:Math.min(260, width - 110), h:132};
    const switchGeometry = {a:56, b:100, y:40, inputX:150};
    const channelNames={white:'白線組',blue:'藍線組',yellow:'黃線組',live:'火線組',switchedLive:'控制線組',neutral:'中性線組'};
    const channels=new Map();
    for(const g of groups){
      const net=R.rackChannel(g);
      if(!channels.has(net)) channels.set(net,[]);
      channels.get(net).push(g);
    }
    const outputIds=M.OUTPUTS.map(output=>output.id);
    const order=[...outputIds.filter(id=>channels.has(id)),...outputIds.filter(id=>!channels.has(id))];
    for(const [i,id] of order.entries()){
      railXs[id]=ax-44-44*i;
      sources[id]={x:railXs[id],y:chip.y+chip.h};
      railBounds[id]={start:sources[id].y,end:sources[id].y};
    }
    Object.assign(railXs, {live:20, switchedLive:35, neutral:neutralX});
    sources.live = {x:railXs.live, y:switchGeometry.y};
    sources.switchedLive = {x:switchGeometry.inputX, y:chip.y};
    sources.neutral = {x:neutralX, y:chip.y + 32};
    railBounds.live={start:40,end:40};
    const branchY = switchGeometry.y + inputChannel;
    const injectionPoints = {switchedLive:[
      sources.switchedLive, {x:switchGeometry.inputX, y:branchY}, {x:railXs.switchedLive, y:branchY}
    ]};
    const otherChannels = [...channels.keys()].filter(id => id != null && !order.includes(id));
    const clusters = [], keyOrder = [...order, ...otherChannels, null];
    let cy=266 + inputChannel;
    for(const id of keyOrder){
      const members=channels.get(id);
      if(!members?.length)continue;
      const junction = junctions.find(j => j.id === id);
      const label = channelNames[id] || (junction ? junction.name + '組' : id ? '其他接線組' : 'A 端待接組');
      const quantity = members.reduce((sum, group) => sum + (group.quantity || 1), 0);
      const captionWidth = neutralX - ax - 16;
      const rows = phoneCaptionRows(label + '・' + quantity + ' 盞', captionWidth);
      clusters.push({key:id, rows, x:ax, y:cy - 36});
      cy += (rows.length - 1) * 17;
      for(const g of members){
        const titles=cardTitles(g,numbers.label(g),cardWidth-40);
        const extraNotes=['a','b'].flatMap(t=>{
          const port='lamp:'+g.id+':'+t, note=notes?.get(port);
          return note ? phoneCaptionRows(t.toUpperCase() + ' ' + note, captionWidth).map(text => ({port, text})) : [];
        });
        const height=52+(titles.length-1)*17;
        const detail=states.get(g.id)?.panelUnassigned?'未指派・不亮':'';
        const left={x:ax,y:cy},right={x:bx,y:cy};
        lamps[g.id]={cx:(ax+bx)/2,cy,a:left,b:right,cardWidth,height,titles,notes:extraNotes,detail};
        branchOffsets[g.id]={a:0,b:0};
        branchApproaches[g.id]={};
        // Bring a return wired to the left rail around the card, including
        // miswires. The endpoint and the net retain their electrical identity.
        const noteRows = extraNotes.length + (detail ? 1 : 0);
        const reversedLeads=g.connections.a==='neutral' && g.connections.b && g.connections.b!=='neutral';
        if (g.connections.a === 'neutral') {
          branchOffsets[g.id].a = -33;
          branchApproaches[g.id].a = ax - 14;
        }
        if (g.connections.b && g.connections.b !== 'neutral') {
          branchOffsets[g.id].b = reversedLeads ? height-26+noteRows*17+8 : -33;
          branchApproaches[g.id].b = bx + 14;
        }
        cy += height + 16 + noteRows * 17 + (reversedLeads ? 12 : 0);
      }
      cy+=26;
    }
    const rackBottom=groups.length?cy-42:238;
    railBounds.neutral={start:30,end:Math.max(160,...Object.values(lamps).map(p=>p.cy))};
    // Labels for physical common points stay accessible even where the tidy
    // projection folds a junction into a source's conductor.
    const terminalJunctions=(physicalJunctions||junctions).slice();
    for(const j of junctions)if(!terminalJunctions.some(p=>p.id===j.id))terminalJunctions.push(j);
    // The space between the rightmost output and A belongs to local nets.
    // Separate them even when a project has more than twelve common points.
    const rightmostOutput = Math.max(...order.map(id => railXs[id]));
    const localJunctions = new Map(junctions.map((j, i) => [j.id, {
      x:rightmostOutput + (ax - rightmostOutput) * (i + 1) / (junctions.length + 1), tidyLocal:j.tidyLocal
    }]));
    const localTrunks={};
    for(const [i,j] of terminalJunctions.entries()){
      const y=rackBottom+52+i*76;
      commonPoints[j.id]={x:Math.max(54,ax-30),y};
      sources[j.id]=commonPoints[j.id];
      const local = localJunctions.get(j.id);
      if (!local) continue;
      railXs[j.id] = local.x;
      railBounds[j.id]={start:y,end:y};
      if (local.tidyLocal) localTrunks[j.id] = {start:y, end:y};
    }
    const linkStart=rackBottom+terminalJunctions.length*76+36;
    links.forEach((link,i)=>{linkYs[link.id]=linkStart+i*24;});
    return {width,mobile:true,phoneRack:true,organized:true,chip,sources,railXs,rightmostOutput,
      lamps,commonPoints,linkYs,junctions,terminalJunctions,clusters,railBounds,localTrunks,branchOffsets,branchApproaches,injectionPoints,switchGeometry,
      terminalOffsets:{a:0,b:0},lampRailGap:neutralX-ax,height:Math.max(240,linkStart+links.length*24)};
  }

  function measure(width, groups, junctions = [], links = [], { organized = false, jumpers, physicalJunctions, evaluatedGroups=[], lampIssues, desktop=false } = {}) {
    if (desktop) return R.desktopLayout(groups, junctions, links, {
      organized, physicalJunctions, jumpers, evaluatedGroups, lampIssues,
      nameLines:g=>cardTitles(g,numbers.label(g),organized ? 86 : 116)
    });
    if (organized && width <= 430) {
      const states = new Map(evaluatedGroups.map(group => [group.id, group]));
      return phoneLayout(Math.round(width), groups, junctions, links, jumpers, physicalJunctions, states);
    }
    width = Math.max(320, Math.round(width));
    const mobile = width < 820;
    // Only the viewport and lamp count affect the rack. A wire cannot move its own target.
    const gallery = width >= 640 && groups.length > 1;
    const margin = gallery ? 38 : mobile ? 24 : 90;
    const spacing = gallery ? 46 : mobile ? 32 : 58;
    const chip = { x: margin + (mobile ? 48 : 80), y: 76, w: gallery ? Math.min(350, width * .42) : mobile ? width - 128 : 410, h: 108 };
    const sources = {}, railXs = {}, lamps = {}, commonPoints = {}, linkYs = {}, railBounds = {}, branchOffsets = {}, branchApproaches = {}, injectionPoints = {};
    M.OUTPUTS.forEach((s, i) => {
      const column = organized ? M.OUTPUTS.length - 1 - i : i;
      const x = chip.x + 16 + column * spacing;
      sources[s.id] = { x, y: 220 };
      railXs[s.id] = x;
    });
    railXs.live = margin;
    sources.live = { x: margin, y: 26 };
    railXs.switchedLive = margin + (mobile ? 24 : 40);
    const switchGeometry = { a: margin + 46, b: margin + 74, y: 26, inputX: chip.x + chip.w * .68 };
    sources.switchedLive = { x: switchGeometry.inputX, y: chip.y };
    injectionPoints.switchedLive = [sources.switchedLive, { x: sources.switchedLive.x, y: 58 }, { x: railXs.switchedLive, y: 58 }];
    railXs.neutral = width - margin;
    sources.neutral = { x: railXs.neutral, y: chip.y + 52 };
    junctions.forEach((junction, index) => {
      railXs[junction.id] = railXs.neutral + (index + 1) * (mobile ? 22 : 32);
    });
    const rightmostOutput = Math.max(...M.OUTPUTS.map(source => railXs[source.id]));
    const lampX = (rightmostOutput + railXs.neutral) / 2;
    const galleryLeft = rightmostOutput + 30;
    const galleryWidth = railXs.neutral - 18 - galleryLeft;
    const columns = !organized && gallery ? Math.max(1, Math.min(3, Math.floor(galleryWidth / 172))) : 1;
    const cellWidth = galleryWidth / columns;
    // Each pin gets an approach above the badges, clear of direct lamp-wire
    // crossings (50–63 px above the pin) and of the preceding row's labels.
    const firstTrack = 70, trackGap = 8;
    const trackBand = firstTrack + (2 * columns - 1) * trackGap;
    const firstLampY = organized ? 288 : columns > 1 ? 244 + trackBand : 304;
    // The organized rack reserves the band 50–63 px above each pin for
    // cross-lamp conductors. The preceding name ends below its own pin at +36.
    const nameWidth = width <= 430 ? 50 : organized ? 94 : 116;
    const maxNameLines = groups.reduce((n,g) => Math.max(n,cardTitles(g,numbers.label(g),nameWidth).length),1);
    const extraNameHeight = (maxNameLines - 1) * 16;
    const rowHeight = (organized ? 108 : columns > 1 ? 124 + trackBand : 176) + extraNameHeight;
    // The tidy rack groups lamps by their connected controller output,
    // other nets, then unwired lamps. A gap separates consecutive clusters.
    const cluster = g => {
      const channel = R.rackChannel(g);
      const output = M.OUTPUTS.findIndex(s => s.id === channel);
      return channel === null ? 4 : output >= 0 ? output : 3;
    };
    const rack = organized ? groups.map((g, i) => ({ g, i, c: cluster(g) })).sort((x, y) => x.c - y.c || x.i - y.i) : groups.map((g, i) => ({ g, i, c: 0 }));
    let gaps = 0;
    rack.forEach(({ g, c }, i) => {
      if (i && c !== rack[i - 1].c) gaps++;
      const col = i % columns;
      const cx = gallery ? galleryLeft + (col + .5) * cellWidth : lampX;
      const row = Math.floor(i / columns);
      const cy = firstLampY + row * rowHeight + gaps * 28;
      const offset = width <= 430 ? 48 : organized ? 70 : 64;
      lamps[g.id] = { cx, cy, a: { x: cx - offset, y: cy }, b: { x: cx + offset, y: cy } };
      // A conventional left-to-right branch is a single straight run. Route
      // exceptional swapped/crossed endpoints around the bulb, never through it.
      branchOffsets[g.id] = {
        a: railXs[g.connections.a] < cx - offset ? 0 : organized ? -28 : -44,
        b: railXs[g.connections.b] > cx + offset ? 0 : organized ? -39 : 44
      };
      if (columns > 1) {
        branchApproaches[g.id] = {};
        for (const [index, terminal] of ['a', 'b'].entries()) {
          const atOutsideEdge = terminal === 'a' ? col === 0 : col === columns - 1;
          if (atOutsideEdge && branchOffsets[g.id][terminal] === 0) continue;
          const direction = terminal === 'a' ? -1 : 1;
          const elbow = Math.min(36, cellWidth / 2 - offset - 4);
          branchOffsets[g.id][terminal] = -firstTrack - (2 * col + index) * trackGap;
          branchApproaches[g.id][terminal] = lamps[g.id][terminal].x + direction * elbow;
        }
      }
    });
    const last = rack.length ? lamps[rack.at(-1).g.id] : null;
    const rackBottom = last ? last.cy + (organized ? 66 : 136) + extraNameHeight : firstLampY;
    // Junctions and links extend the diagram below or beside the rack. New
    // terminals remain accessible without translating or shrinking existing ones.
    // In the tidy view a net without any source becomes a short trunk beside
    // its own lamps instead of a common terminal below the rack.
    const stacked = organized && rack.length ? junctions.filter(junction => !junction.tidyLocal) : junctions, localTrunks = {};
    if (organized && rack.length) {
      const lanes = new Map();
      const plans = junctions.filter(junction => junction.tidyLocal).map(junction => {
        const taps = groups.flatMap(g => ['a', 'b'].filter(t => g.connections[t] === junction.id).map(t => ({ g, t })));
        const side = taps.some(tap => tap.t === 'a') ? 'a' : 'b';
        const ys = taps.map(({ g }) => lamps[g.id].cy), start = Math.min(...ys), end = Math.max(...ys);
        return { junction, taps, side, start, end, rank: reserveTrack(lanes, side, start, end) };
      });
      // Trunks whose spans do not overlap share a track. Tracks keep a fixed,
      // clickable spacing; when they need more room than the rack offers, the
      // lamps and the N trunk move right and the board scrolls instead.
      const first = 24, spacing = mobile ? 14 : 10, clearance = 10;
      const need = side => lanes.has(side) ? first + (lanes.get(side).length - 1) * spacing + clearance : 0;
      const sample = lamps[rack[0].g.id];
      const shiftA = Math.max(0, need('a') - (sample.a.x - rightmostOutput));
      const shiftB = Math.max(0, need('b') - (railXs.neutral - sample.b.x));
      if (shiftA || shiftB) {
        for (const lamp of Object.values(lamps)) { lamp.cx += shiftA; lamp.a.x += shiftA; lamp.b.x += shiftA; }
        railXs.neutral += shiftA + shiftB;
        sources.neutral = { ...sources.neutral, x: railXs.neutral };
        width = Math.max(width, railXs.neutral + margin);
      }
      for (const { junction, taps, side, start, end, rank } of plans) {
        const direction = side === 'a' ? -1 : 1;
        const x = sample[side].x + direction * (first + rank * spacing);
        railXs[junction.id] = x;
        sources[junction.id] = { x, y: start };
        localTrunks[junction.id] = { start, end };
        for (const { g, t } of taps) {
          const lampEnd = lamps[g.id][t];
          branchOffsets[g.id][t] = (t === 'a' ? x < lampEnd.x : x > lampEnd.x) ? 0 : t === 'a' ? -28 : -39;
        }
      }
      // Terminals kept below the rack line up after N without gaps.
      stacked.forEach((junction, index) => { railXs[junction.id] = railXs.neutral + (index + 1) * (mobile ? 22 : 32); });
    }
    stacked.forEach((junction, index) => {
      const p = { x: organized && rack.length ? lamps[rack[0].g.id].cx : lampX, y: rackBottom + 34 + index * 66 };
      sources[junction.id] = commonPoints[junction.id] = p;
    });
    const linkStart = rackBottom + stacked.length * 66 + 20;
    links.forEach((link, index) => { linkYs[link.id] = linkStart + index * 22; });
    const footerHeight = links.length ? links.length * 22 + 36 : stacked.length ? 24 : 0;
    const height = rackBottom + stacked.length * 66 + footerHeight;
    if (stacked.length) width = Math.max(width, railXs[stacked[stacked.length - 1].id] + 24);
    Object.keys(sources).forEach(id => {
      // L and N are supply rails. L′ is the actual post-switch tap: its lead
      // extends alongside the IC only when a lamp or node is connected to it.
      // Organized outputs stop at their last tap so later branches can pass below.
      const output = organized && M.OUTPUTS.some(source => source.id === id);
      if (id !== 'switchedLive') railBounds[id] = localTrunks[id] || { start: id === 'neutral' || id === 'live' ? 20 : sources[id].y, end: output ? sources[id].y : height - 20 };
    });
    return { width, mobile, organized, chip, sources, railXs, rightmostOutput, lamps, commonPoints, linkYs, junctions, railBounds, localTrunks, branchOffsets, branchApproaches, injectionPoints, switchGeometry,
      terminalOffsets: { a: -44, b: 44 }, lampRailGap: gallery ? cellWidth : railXs.neutral - rightmostOutput, height };
  }
  function selectedNet(ctx) {
    if (ctx.inspectedSource) return ctx.inspectedSource;
    if (ctx.selectedSource) return ctx.selectedSource;
    if (ctx.selectedLink) {
      const link = (ctx.state.links || []).find(item => item.id === ctx.selectedLink);
      if (link) return link.a;
    }
    const endpoint = ctx.selectedWire || ctx.selectedTerminal;
    const g = endpoint && ctx.state.groups.find(g => g.id === endpoint.groupId);
    return g ? g.connections[endpoint.terminal] : null;
  }
  function focusedNet(ctx, source) {
    const selected = selectedNet(ctx);
    if (!selected) return false;
    if (selected === source) return true;
    const nets = ctx.result.electrical.nets;
    return Boolean(nets[selected] && nets[source] && nets[selected].nodeId && nets[selected].nodeId === nets[source].nodeId);
  }
  const conductorColors = {
    live: '#F43F5E', switchedLive: '#F43F5E', red: '#F43F5E', white: '#F8FAFC',
    blue: '#3B82F6', yellow: '#FACC15', neutral: '#F8FAFC'
  };
  function wireOrigin(source, electrical) {
    if (conductorColors[source]) return source;
    const sources = electrical.sources?.filter(id => conductorColors[id]) || [];
    return sources.length === 1 ? sources[0] : null;
  }
  function conductor(d, source, electrical, attrs, powered = true, nColor = 'white') {
    const origin = wireOrigin(source, electrical);
    const fault = electrical.potential === 'fault';
    const uncertain = ['backfeed', 'possible-live'].includes(electrical.potential);
    const idle = !fault && !uncertain && (electrical.potential === 'unknown' ||
      (electrical.potential === 'neutral' && !powered && electrical.current !== 'expected'));
    if (origin === 'neutral') return N.svg(d, {color:nColor, outlineAttrs:attrs, idle});
    const width = idle || electrical.potential === 'neutral' ? 2.5 : 3.5;
    const color = fault ? '#EF4444' : conductorColors[origin] || '#64748B';
    return path(d, color, width, {
      ...attrs, 'data-wire-role': origin || 'unidentified', opacity: idle ? .28 : 1
    });
  }
  function wirePaint(d, source, electrical, selected) {
    return (selected ? path(d, '#38BDF8', 8, { class: 'wire-path net-focus', opacity: .32 }) : '') +
      conductor(d, source, electrical, { class: 'wire-path wire-core' });
  }
  function currentTrace(d, source, attrs) {
    const color = source === 'white' ? '#0B1A2B' : source === 'yellow' ? '#3B2A00' : '#F8FAFC';
    return path(d, color, source === 'neutral' ? N.style().flowWidth : 2, { class: 'wire-path current-flow', 'stroke-dasharray': '1 14', ...attrs });
  }
  function wire(d, source, electrical, current, selected, attrs) {
    const base = wirePaint(d, source, electrical, selected) + (current === 'expected' ? currentTrace(d, source) : '');
    return el('g', { class: 'electrical-wire', 'data-net': source, 'data-potential': electrical.potential, 'data-current': current, ...attrs }, base);
  }
  function railCurrent(events, midY) {
    const above = events.filter(event => event.y < midY && event.current !== 'none');
    const below = events.filter(event => event.y > midY && event.current !== 'none');
    if (!above.length || !below.length) return 'none';
    return [...above, ...below].some(event => event.current === 'unknown') ? 'unknown' : 'expected';
  }
  function candidateAttrs(ctx, key) {
    return ctx.wiringActions?.candidates.has(key) ? { 'data-wire-candidate': 'connect', 'aria-description': '可選為接線終點' } : {};
  }
  function wireIdAttrs(ctx, key) {
    const id = ctx.wiringActions?.wireIds.get(key);
    return id ? { 'data-wire-id': id } : {};
  }
  function network(ctx, routing) {
    const { result, layout, state } = ctx;
    const groups = Object.fromEntries(result.groups.map(g => [g.id, g]));
    const linkStates = result.electrical.links || {};
    const parts = [];
    let wireSelections = '';
    function addWireSelection(id,paths,ends) {
      if(!layout.columnBus || !id)return;
      // Each physical conductor may include common trunk sections. Show all
      // its sections and its two real terminals when linked from another view.
      // Keep picking on the branch, rail or jumper controls underneath.
      const terminals=ends.map(p=>'M'+(p.x-5)+','+p.y+'a5,5 0 1 0 10,0a5,5 0 1 0 -10,0');
      wireSelections+=path([...paths,...terminals].join(' '),'transparent',5,{
        'data-wire-id':id,'data-wire-projection':'','pointer-events':'none','aria-hidden':'true'
      });
    }
    let hits = '';
    Object.values(routing.nets).forEach(net => {
      const source = net.source;
      const electrical = result.electrical.nets[source];
      const focus = focusedNet(ctx, source);
      const conductor = [net.injectionPath, net.railPath, ...net.branches.map(b => b.path)].join(' ');
      const externalCurrents = [...net.branches.map(branch => groups[branch.groupId].current), ...(net.linkTaps || []).map(tap => linkStates[tap.linkId] && linkStates[tap.linkId].current || 'unknown')];
      const injectionCurrent = source === 'switchedLive'
        ? externalCurrents.includes('unknown') ? 'unknown' : externalCurrents.includes('expected') ? 'expected' : 'none'
        : electrical.current;
      let flow = SOURCES[source] && injectionCurrent === 'expected' ? currentTrace(net.injectionPath, source, { 'data-part': 'injection' }) : '';
      const sourceY = ['live', 'neutral'].includes(source) ? layout.railBounds[source].start : net.injectionPoints[net.injectionPoints.length - 1].y;
      const events = net.branches.map(branch => ({ y: branch.points[0].y, current: groups[branch.groupId].current }));
      for (const tap of net.linkTaps || []) events.push({ y: tap.y, current: linkStates[tap.linkId] && linkStates[tap.linkId].current || 'unknown' });
      // A common terminal has no source of its own. Build these current events
      // once per net, then inspect them for each segment of the same rail.
      if (SOURCES[source]) events.push({ y: sourceY, current: 'expected' });
      const ys = [...new Set([sourceY, ...events.map(event => event.y)])].sort((a, b) => a - b);
      if (net.trunkSections) {
        for (const section of net.trunkSections) {
          const carriesCurrent = section.branchKeys.some(key => groups[key.split(':')[0]]?.current === 'expected') ||
            section.linkIds.some(id => linkStates[id]?.current === 'expected');
          if (carriesCurrent) flow += currentTrace(section.path, source, {'data-part':'rail'});
        }
      } else for (let i = 0; i + 1 < ys.length; i++) {
        const x = layout.railXs[source];
        const d = 'M' + x + ',' + ys[i] + 'V' + ys[i + 1];
        if (railCurrent(events, (ys[i] + ys[i + 1]) / 2) === 'expected') flow += currentTrace(d, source, { 'data-part': 'rail' });
      }
      if (ctx.wiringActions?.candidates.has(source)) hits += path(net.railPath, 'currentColor', 1.5, {
        class: 'candidate-rail-mark', 'pointer-events': 'none', 'aria-hidden': 'true'
      });
      hits += path(net.railPath, 'transparent', layout.mobile && state.junctions.length ? 18 : 26, {
        class: 'net-hit rail-hit', ...candidateAttrs(ctx, source), ...(layout.organized ? { 'data-net-trunk': source } : {}), 'data-source': source, 'data-rail': source, role: 'button', tabindex: 0,
        'aria-pressed': ctx.selectedSource === source, 'aria-label': sourceName(source, state) + '母線；' + electrical.label + '；點線或拖曳接線'
      });
      if (net.injectionPoints.some(point => point.x !== net.injectionPoints[0].x || point.y !== net.injectionPoints[0].y)) hits += path(net.injectionPath, 'transparent', 16, {
        class: 'net-injection-hit', 'data-source': source, 'aria-hidden': 'true', focusable: 'false'
      });
      net.branches.forEach(b => {
        const g = groups[b.groupId];
        if(net.trunkSections) {
          const sourcePath=net.trunkSections.filter(section=>section.branchKeys.includes(b.key)).map(section=>section.path);
          addWireSelection(ctx.wiringActions?.wireIds.get(b.key),[...sourcePath,b.path],[layout.sources[source],layout.lamps[b.groupId][b.terminal]]);
        }
        const picked = ctx.selectedWire && ctx.selectedWire.groupId === g.id && ctx.selectedWire.terminal === b.terminal;
        if (g.current === 'expected') flow += currentTrace(b.path, source, { 'data-part': 'branch', 'data-wire': b.key });
        hits += el('g', { class: 'branch-wire', 'data-wire': b.key },
          path(b.path, 'transparent', 16, { class: 'wire-hit', ...wireIdAttrs(ctx, b.key), ...(layout.organized ? { 'data-net-tap': 'lamp:' + b.groupId + ':' + b.terminal } : {}), 'data-wire': b.key, 'data-node': electrical.nodeId || source, role: 'button', tabindex: 0, 'aria-pressed': Boolean(picked), 'aria-label': sourceName(source, state) + ' 接到 '  + numbers.label(g) + ' ' + b.terminal.toUpperCase() + ' 端的線；' + electrical.label }));
      });
      const dots = net.junctions.map(j => el('g', { class: 'junction', 'data-net': source, 'data-junction': source, 'data-degree': j.degree, 'pointer-events': 'none' },
        wireOrigin(source,electrical) === 'neutral' ? N.dot(j.x,j.y,{color:ctx.nColor}) : circle(j.x, j.y, 4.5, { fill: conductorColors[source] || '#64748B' }))).join('');
      let marks = dots;
      if (source==='neutral' && layout.desktopRack) {
        for (const point of net.placedNeutralDots || []) marks += N.dot(point.x, point.y, {color:ctx.nColor});
        for (const point of layout.neutralBadges || []) marks += N.badge(point.x, point.y, {color:ctx.nColor});
      } else if (source==='neutral' && layout.phoneRack) {
        for(const group of layout.clusters.slice(1))marks+=N.badge(layout.railXs.neutral,group.y-4,{color:ctx.nColor});
      } else if (source === 'neutral' && layout.organized) {
        const marked = new Set();
        const byHeight = [...net.branches].sort((a,b)=>layout.lamps[a.groupId].cy-layout.lamps[b.groupId].cy);
        for (const b of byHeight) {
          const group = groups[b.groupId], channel = group.channel;
          if (!channel || marked.has(channel)) continue;
          marked.add(channel);
          marks += N.badge(layout.railXs.neutral,layout.lamps[group.id].cy-30,{color:ctx.nColor});
        }
      }
      parts.push({ key: source, source, electrical, focus, conductor, flow, dots:marks, railPath: net.railPath,
        branchConductor: [net.injectionPath, ...net.branches.map(b => b.path)].join(' ') });
    });
    for (const link of routing.links || []) {
      const electrical = { ...result.electrical.nets[link.a], ...linkStates[link.id] };
      if(layout.columnBus) {
        const feeds=[link.a,link.b].flatMap(id=>routing.nets[id].trunkSections.filter(s=>s.linkIds.includes(link.id)).map(s=>s.path));
        addWireSelection(ctx.wiringActions?.wireIds.get(link.id),[...feeds,link.path],[layout.sources[link.a],layout.sources[link.b]]);
      }
      const focus = focusedNet(ctx, link.a);
      const flow = electrical.current === 'expected' ? currentTrace(link.path, link.a, { 'data-part': 'link', 'data-link-flow': link.id }) : '';
      parts.push({ key: link.source, source: link.a, electrical, focus, conductor: link.path, flow, dots: '', linkId: link.id });
      hits += path(link.path, 'transparent', 18, { class: 'link-hit', ...wireIdAttrs(ctx, link.id), 'data-link': link.id, role: 'button', tabindex: 0, 'aria-pressed': ctx.selectedLink === link.id,
        'aria-label': '連接線：' + sourceName(link.a, state) + ' 接 ' + sourceName(link.b, state) + '；' + electrical.label + '；點選可拔除' });
    }

    for (const route of routing.directWires || []) {
      const a = lampEnd(route.from), b = lampEnd(route.to);
      const from = groups[a.groupId], to = groups[b.groupId];
      const source = from.connections[a.terminal];
      const electrical = result.electrical.nets[source] || from.terminalStates[a.terminal];
      const selected = ctx.selectedDirectWireId === route.id;
      addWireSelection(route.id,[route.path],[route.points[0],route.points.at(-1)]);
      const label = numbers.label(from) + ' ' + a.terminal.toUpperCase() + ' 端 ↔ ' + numbers.label(to) + ' ' + b.terminal.toUpperCase() + ' 端';
      // The net's potential is known independently of how current splits among
      // parallel conductors. Do not animate a specific branch based on a total.
      parts.push({ key: route.source, source: source || route.source, electrical,
        focus: selected || (source && focusedNet(ctx, source)), conductor: route.path,
        flow: '', dots: '', directId: route.id });
      hits += path(route.path, 'transparent', layout.mobile ? 24 : 18, {
        class: 'direct-wire-hit', 'data-wire-id': route.id, 'data-direct-wire': route.id, 'data-node': electrical.nodeId,
        role: 'button', tabindex: 0, 'aria-pressed': selected, 'aria-label': label + ' 的接線；' + electrical.label
      });
    }
    // Crossovers belong to branches. Rails are never masked, split, or bent;
    // their core is painted as one uninterrupted straight stroke after branches.
    const phases = ['focus', 'core', 'rail-core', 'flow', 'dots'];
    const layers = phases.map(phase => el('g', { class: 'network-' + phase + '-layer', 'pointer-events': 'none' }, parts.map(part => {
      const attrs = { class: phase === 'core' ? 'electrical-wire network-wire' : 'network-part', 'data-net': part.key, 'data-node': part.electrical.nodeId || part.source,
        'data-potential': part.electrical.potential, 'data-current': part.electrical.current };
      if (part.linkId) attrs['data-link-wire'] = part.linkId;
      if (part.directId) attrs['data-direct-conductor'] = part.directId;
      let paint = '';
      if (phase === 'focus' && part.focus) paint = path(part.conductor, '#38BDF8', 8, { class: 'wire-path net-focus', opacity: .32 });
      if (phase === 'core') paint = conductor(part.branchConductor || part.conductor, part.source, part.electrical, { class: 'wire-path wire-core' }, result.powerOn, ctx.nColor);
      if (phase === 'rail-core' && part.railPath) paint = conductor(part.railPath, part.source, part.electrical, { class: 'wire-path power-rail', 'data-rail-core': part.source }, result.powerOn, ctx.nColor);
      if (phase === 'flow') paint = part.flow;
      if (phase === 'dots') paint = part.dots;
      return paint ? el('g', attrs, paint) : '';
    }).join(''))).join('');
    return layers + el('g', {class:'physical-wire-selections','pointer-events':'none'}, wireSelections) + el('g', { class: 'network-hit-targets' }, hits);
  }
  function bridgeHitTargets(ctx, routing) {
    if (!routing.bridges.length) return '';
    const { layout } = ctx;
    // SVG masks affect painting, but not pointer hit testing. Give each visible
    // overpass priority over the hidden rail and the wider ordinary wire hits.
    // Keep the actual painted port circles clickable; their 23 px invisible
    // touch padding must not capture a neighbouring visible bridge instead.
    const clipId = 'bridge-hit-clearance';
    let clearance = 'M0,0H' + layout.width + 'V' + layout.height + 'H0Z';
    Object.keys(layout.sources).forEach(id => {
      const p = layout.sources[id];
      const r = ctx.selectedSource === id || focusedNet(ctx, id) ? 21 : 16.25;
      clearance += 'M' + (p.x + r) + ',' + p.y + 'A' + r + ',' + r + ' 0 1 0 ' + (p.x - r) + ',' + p.y + 'A' + r + ',' + r + ' 0 1 0 ' + (p.x + r) + ',' + p.y + 'Z';
    });
    const clip = el('clipPath', { id: clipId, clipPathUnits: 'userSpaceOnUse' },
      el('path', { d: clearance, 'clip-rule': 'evenodd', 'fill-rule': 'evenodd' }));
    const hits = routing.bridges.map(bridge => {
      const source = bridge.horizontalSource;
      const owner = bridge.horizontalSegment.replace(/:\d+$/, '');
      const link = (routing.links || []).find(item => item.source === source);
      const branch = routing.nets[source] && routing.nets[source].branches.find(item => item.key === owner);
      const attrs = {
        class: 'bridge-hit', 'data-bridge-hit': bridge.id,
        'pointer-events': 'stroke', 'aria-hidden': 'true', focusable: 'false',
        style: 'cursor:pointer;touch-action:none'
      };
      const direct = (routing.directWires || []).find(wire => wire.source === source);
      if (direct) attrs['data-direct-wire'] = direct.id;
      else if (link) attrs['data-link'] = link.id;
      else if (branch) attrs['data-wire'] = branch.key;
      else attrs['data-source'] = source;
      // Match the visible bridge's clearance exactly. A wider target would
      // steal a click from the still-visible portion of the underpassing rail.
      return path(bridge.path, 'transparent', Math.min(focusedNet(ctx, link ? link.a : source) ? 8 : 7, Math.max(1, bridge.radius * 2 - 2)), attrs);
    }).join('');
    return el('defs', {}, clip) + el('g', { class: 'bridge-hit-targets', 'clip-path': 'url(#' + clipId + ')' }, hits);
  }
  function badge(x, y, electrical, opts) {
    const p = pot(electrical);
    const label = opts && opts.label || p.short;
    const width = opts && opts.width || (label.length > 6 ? 82 : 70);
    return el('g', { class: 'voltage-badge', 'data-potential': electrical.potential, 'pointer-events': 'none' },
      el('rect', { x: x - width / 2, y: y - 11, width, height: 21, rx: 5, fill: p.fill, stroke: p.color, 'stroke-width': .8, 'stroke-dasharray': p.dash }) +
      text(x, y + 3.5, label, { 'text-anchor': 'middle', fill: p.color, 'font-size': opts && opts.small ? 10.5 : 11.5, 'font-weight': 650 }));
  }
  function terminalRings(p, electrical, selected, fill, stroke, unwired = false) {
    const style = unwired ? { fill: 'transparent', color: stroke, dash: '' } : pot(electrical);
    return circle(p.x, p.y, 23, { fill: 'transparent', class: 'hit-area' }) +
      (selected ? circle(p.x, p.y, 17, { fill: '#dff4ee', stroke: '#007c6d', 'stroke-width': 2 }) : '') +
      circle(p.x, p.y, 11, { fill: style.fill, stroke: style.color, 'stroke-width': 2.5, 'stroke-dasharray': style.dash, class: 'voltage-ring' }) +
      circle(p.x, p.y, 6, { fill, stroke, 'stroke-width': 2 });
  }
  function phonePort(ctx,key,point,color,description,attrs={},face) {
    const selected=ctx.selectedSource===key,e=ctx.result.electrical.nets[key];
    return el('g',{class:'port'+(selected?' is-selected':''),role:'button',tabindex:0,'data-source':key,
      ...candidateAttrs(ctx,key),'data-potential':e?.potential,'data-node':e?.nodeId||key,'aria-pressed':selected,'aria-label':description,...attrs},
      phoneHit(point) + (face||circle(point.x,point.y,5.5,{fill:color,stroke:'#07111E','stroke-width':2})));
  }
  function phoneHit(p) {
    return circle(p.x,p.y,22,{'data-port-hit':'',class:'hit-area',fill:'transparent','pointer-events':'all'});
  }
  function leadLabel(destination) {
    return CODES[destination] || ({open:'未接', load:'至燈', junction:'共接點', controller:'至 IC', conflict:'接線衝突'})[destination];
  }
  // Legacy projects can land a wire on either drawing of the same factory COM
  // conductor. Draw installed leads only, or a single open pin if both are empty.
  function commonLeads(pins) {
    const connected = ['ic:neutral','ic:common'].filter(id => pins[id] !== 'open');
    return connected.length ? connected : ['ic:neutral'];
  }
  function phoneInputLead(ctx, id, label, y) {
    const {chip, sources} = ctx.layout;
    const edge = chip.x + chip.w, neutralX = sources.neutral.x;
    const destination = ctx.diagramWires.inputLeads[id];
    const returnsToBus = destination === 'neutral';
    const end = Math.min(edge + (returnsToBus ? 28 : 13), neutralX - 8);
    const common = id === 'ic:common';
    let line = text(edge - 14, y + 4, label, {'text-anchor':'end', 'font-size':12, fill:'#A8C0D8', 'font-weight':700}) +
      circle(edge, y, 5, {fill:'#1E293B', stroke:'#94A3B8', 'stroke-width':2}) +
      path('M' + (edge + 5) + ',' + y + 'H' + end, '#64748B', 2.5, {
        'data-wire-role':common ? 'ic-common' : 'ic-black', 'data-input':common ? 'common' : 'actual-controller-neutral',
        'data-connected':String(returnsToBus), 'data-destination':destination
      });
    if (returnsToBus) {
      line += N.svg('M' + end + ',' + y + 'H' + neutralX, {color:ctx.nColor, idle:!ctx.result.powerOn,
        attrs:{'data-part':'neutral-input', 'data-input':'neutral', 'data-input-port':id}}) +
        N.dot(neutralX, y, {color:ctx.nColor});
    } else if (destination !== 'open') {
      line += text(edge - 14, y + 20, '接' + leadLabel(destination), {'text-anchor':'end', 'font-size':12, fill:'#FCA5A5'});
    }
    return line;
  }
  function phoneController(ctx){
    const {layout:l,result,state}=ctx,c=l.chip,elc=result.electrical,profile=M.profileFor(state);
    const {a,b,y,inputX}=l.switchGeometry,red=l.sources.switchedLive,neutral=l.sources.neutral;
    const redDestination = ctx.diagramWires.inputLeads['ic:red'];
    const redConnected = redDestination === 'switchedLive';
    const status=result.controllerPowered===null?'IC 供電未判定':result.controllerPowered?'第 '+(state.stageIndex+1)+' 段啟用':result.powerOn || result.panelShortTrip?'IC 未供電':'已斷電';
    const review=result.controllerWiring && result.controllerWiring!=='ready';
    let content=text(14,y-20,'L 火線',{'font-size':12,fill:'#FF496C','font-weight':700})+
      wire('M'+l.sources.live.x+','+y+'H'+a,'live',elc.inputs.upstreamLive,elc.wallSwitchCurrent,false,{'data-input':'upstreamLive'})+
      wire('M'+b+','+y+'H'+inputX+'V'+red.y,'switchedLive',elc.inputs.switchedLive,elc.wallSwitchCurrent,false,{'data-input':'switchedLive'})+
      text((b+inputX)/2,y-10,'L′',{'text-anchor':'middle',fill:'#FCA5A5','font-weight':700})+
      el('g',{class:'wall-switch',role:'button',tabindex:0,'data-wall-switch':'true','aria-label':'牆壁開關，'+(result.powerOn?'開':'關')},
        el('image',{x:a,y:y-24,width:44,height:48,preserveAspectRatio:'none','data-equipment-art':'wall-switch',href:result.powerOn?WiringComponentArt.wallOn:WiringComponentArt.wallOff}))+
      el('g',{'data-context-controller':'true',class:'controller-body',role:'button',tabindex:0,'aria-haspopup':'dialog','aria-label':profile.modelLabel+'，'+status+'，查看控制器及輸入接線'},
        el('rect',{x:c.x,y:c.y,width:c.w,height:c.h,rx:12,fill:'#0F1D2E',stroke:'#3B5578','stroke-width':2})+
        el('image',{x:c.x,y:c.y,width:c.w,height:c.h,preserveAspectRatio:'none','data-equipment-art':'controller',href:WiringComponentArt.controller,'pointer-events':'none'})+
        text(c.x+16,c.y+28,profile.modelLabel,{'font-size':16,fill:'#F8FAFC','font-weight':700})+
        text(c.x+16,c.y+47,profile.typeLabel,{'font-size':12,fill:'#A8C0D8'})+
        el('rect',{class:'mobile-stage-pill',x:c.x+16,y:c.y+56,width:104,height:24,rx:12,style:'fill:#0E314B;stroke:#38BDF8'})+
        text(c.x+68,c.y+72,status,{'text-anchor':'middle','font-size':12,fill:'#38BDF8','font-weight':700})+
        (review?text(c.x+128,c.y+72,'輸入見布局 ›',{'font-size':12,fill:'#FCA5A5'}):''));
    if (!redConnected && redDestination === 'neutral') {
      const route = 'M' + neutral.x + ',' + (c.y - 7) + 'H' + inputX + 'V' + c.y;
      content += N.svg(route, {color:ctx.nColor, idle:!result.powerOn, attrs:{'data-input':'actual-controller-red'}}) +
        N.dot(neutral.x, c.y - 7, {color:ctx.nColor});
    }
    if (!redConnected) {
      content += text(inputX + 12, c.y + 18, '紅入' + (redDestination === 'open' ? '未接' : '接' + leadLabel(redDestination)),
        {'font-size':12, fill:'#FCA5A5'});
    }
    content += circle(inputX, c.y, 4, {fill:redConnected ? '#FB4968' : '#0F1D2E', stroke:'#FB7185',
      'stroke-width':2, 'data-controller-red-terminal':'', 'data-destination':redDestination});
    for(const key of ['live','switchedLive'])content+=phonePort(ctx,key,l.sources[key],'#FF496C',sourceName(key)+' 接點，'+elc.nets[key].label,{'data-tap':key==='live'?'supply':'red-wire',...(key==='switchedLive'?{'data-input-wire':'switchedLive'}:{})});
    for(const s of M.OUTPUTS){
      const p=l.sources[s.id],electrical=elc.nets[s.id];
      content+=text(p.x,p.y-10,CODES[s.id],{'text-anchor':'middle','font-size':12,fill:conductorColors[s.id],'font-weight':700})+
        phonePort(ctx,s.id,p,conductorColors[s.id],sourceName(s.id)+' 接點，'+electrical.label);
    }
    const commonPins = ctx.diagramWires.inputLeads;
    commonLeads(commonPins).forEach((id,index) => {
      const label = index ? '同一 COM' : 'IC 黑線（COM）';
      const y = neutral.y + index * 48;
      content += phoneInputLead(ctx,id,label,y);
      if (commonPins[id] === 'open') content += text(c.x+c.w-14,y+21,'未接 N',{'text-anchor':'end','font-size':12,fill:'#FCA5A5'});
    });
    const neutralTap = {x:neutral.x, y:30};
    content+=phonePort(ctx,'neutral',neutralTap,N.style(ctx.nColor).outline,'中性線 N 接點',{},N.badge(neutralTap.x,neutralTap.y,{color:ctx.nColor}))+
      text(neutral.x-15,20,'中性線 N',{'text-anchor':'end','font-size':12,fill:'#F8FAFC','font-weight':700})+
      text(neutral.x-15,39,'現場'+(ctx.nColor==='black'?'黑':'白')+'線',{'text-anchor':'end','font-size':12,fill:'#A8C0D8'});
    return el('g',{id:'controller','aria-label':profile.modelLabel+' 控制器與實際電源接線'},content);
  }
  function faultRing(point,radius) {
    return circle(point.x,point.y,radius,{'data-fault-terminal':'wrong',fill:'none',stroke:'#EF4444','stroke-width':2.5,
      style:'fill:none;stroke:#EF4444;stroke-width:2.5;pointer-events:none'});
  }
  function phoneLamp(ctx,g){
    const l=ctx.layout,p=l.lamps[g.id],left=p.a.x,top=p.cy-26,right=p.b.x;
    const issue=ctx.lampIssues?.get(g.id),selected=ctx.selectedLampId===g.id;
    const label=numbers.label(g),desc=label+'，'+(g.panelUnassigned?g.reason:issue?.label||statusLabel(g));
    const projected=ctx.diagramWires.groups.find(group=>group.id===g.id);
    const yName=p.cy-3, yPin=top+p.height-7;
    let card=el('title',{},escape(desc))+el('rect',{class:'lamp-card',x:left,y:top,width:p.cardWidth,height:p.height,rx:10,fill:'#0F1D2E',stroke:selected?'#38BDF8':issue?'#EF4444':'#2A4365','stroke-width':selected||issue?2.5:1.5});
    const bulbX=left+20,bulbY=p.cy-8;
    if(g.isOn)card+=circle(bulbX,bulbY,18,{fill:'url(#wiring-lamp-glow)'});
    card+=circle(bulbX,bulbY,9,{class:'lamp-face',fill:g.isOn?'#FDE047':'#182B42',stroke:'#64748B','stroke-width':2})+
      p.titles.map((s,i)=>text(left+36,yName+i*17,s,{class:'lamp-name','font-size':14,'font-weight':700})).join('');
    let out=el('g',{class:'lamp-node'+(g.isOn?' lit':'')+(selected?' is-selected':''),role:'button',tabindex:0,'data-edit-lamp':g.id,'aria-pressed':selected,'aria-expanded':selected,'aria-controls':'lamp-inline-tools','aria-label':desc},card);
    for (const terminal of ['a','b']) {
      const point = p[terminal], port = 'lamp:' + g.id + ':' + terminal;
      const net = projected.connections[terminal], electrical = g.terminalStates[terminal];
      const peers = ctx.diagramWires.peers.get(port) || [];
      const names = peers.map(peer => numbers.label(ctx.result.groups.find(item => item.id === peer.groupId)) + ' ' + peer.terminal.toUpperCase());
      if (net) names.unshift(sourceName(net, ctx.state));
      const description = names.join('、') || '未接線';
      const picked = ctx.selectedTerminal?.groupId === g.id && ctx.selectedTerminal?.terminal === terminal;
      const color = net === 'neutral' ? N.style(ctx.nColor).outline : conductorColors[net] || '#64748B';
      const fault = issue?.pins?.[terminal], bad = fault?.code === 'wrong', open = !net && !peers.length;
      const netLabel = net ? code(net) : peers.length ? '跳' : '空';
      const name = bad ? '⚠ ' + terminal.toUpperCase() + ' 接' + (fault.source === 'live' ? '火線' : leadLabel(fault.source) || '異常') : (open && terminal === 'b' ? '⚠ ' : '') + terminal.toUpperCase() + ' ' + netLabel;
      const caption = text(terminal === 'a' ? left + 12 : right - 12, yPin, name, {
        class:'pin-name' + (bad || open ? ' lamp-warning' : ''), 'text-anchor':terminal === 'a' ? 'start' : 'end',
        ...(bad || open ? {style:'fill:#FCA5A5'} : {})
      });
      const symbol = el('rect', {x:point.x - 5, y:point.y - 9, width:10, height:18, rx:3,
        fill:net === 'neutral' ? N.style(ctx.nColor).core : '#182B42', stroke:bad || open ? '#EF4444' : color,
        'stroke-width':2, ...(open ? {'stroke-dasharray':'3 2'} : {})
      });
      const warning = bad ? faultRing(point,14) : '';
      out += el('g', {class:'terminal', role:'button', tabindex:0, 'data-group':g.id, 'data-terminal':terminal,
        ...candidateAttrs(ctx, port), 'data-potential':electrical.potential, 'data-node':electrical.nodeId, 'aria-pressed':Boolean(picked),
        'aria-label':label + ' ' + terminal.toUpperCase() + ' 端，' + description + '；' + electrical.label
      }, el('title', {}, escape(description)) + phoneHit(point) + symbol + warning + caption);
      if (open && terminal === 'b' && issue?.fixB) {
        out += path('M' + (point.x + 6) + ',' + point.y + 'h16', '#EF4444', 2, {'stroke-dasharray':'3 2','data-pending-neutral':g.id});
      }
    }
    if(projected.connections.b==='neutral')out+=phonePort(ctx,'neutral',{x:l.railXs.neutral,y:p.cy},N.style(ctx.nColor).outline,'中性線 N，'+label+' 回流接點',{'data-neutral-tap':g.id},N.dot(l.railXs.neutral,p.cy,{color:ctx.nColor}));
    if(p.detail)out+=text(left,top+p.height+14+17*p.notes.length,p.detail,{class:'lamp-supply','font-size':12,fill:'#CBD5E1'});
    p.notes.forEach((n,i)=>{
      out+=text(left,top+p.height+14+17*i,n.text,{'data-jumper-note':n.port,'font-size':12,fill:'#A8C0D8'});
    });
    return el('g',{class:'lamp-assembly','data-lamp':g.id,'data-status':g.status,'data-current':g.current,'data-voltage-across':g.voltageAcross===null?'unknown':g.voltageAcross},out);
  }

  function desktopController(ctx) {
    const {layout:l,result,state,diagramWires}=ctx, c=l.chip, e=result.electrical, on=result.powerOn;
    const profile=M.profileFor(state), pins=diagramWires.inputLeads, {a,b,y}=l.switchGeometry;
    const edge=c.x+c.w, n=l.sources.neutral, tap=l.sources.switchedLive, red=pins['ic:red'], neutralColor=ctx.nColor;
    const status=result.controllerPowered===null?'IC 供電未判定':!on && !result.panelShortTrip?'已斷電':result.controllerPowered?'第 '+(state.stageIndex+1)+' 段啟用':'IC 未供電';
    const switchPath='M'+b+','+y+'H'+tap.x;
    const upstream=e.inputs.upstreamLive;
    const supplyText=upstream.potential==='live'?'帶電':upstream.label;
    let art=text(l.sources.live.x-20,34,'L 火線・'+supplyText,{'data-upstream-potential':'','font-size':14,style:'fill:#F43F5E','font-weight':700})+
      wire('M'+l.sources.live.x+','+l.sources.live.y+'V'+y+'H'+a,'live',e.inputs.upstreamLive,e.wallSwitchCurrent,focusedNet(ctx,'live'),{'data-input':'upstreamLive'})+
      el('g',{'data-wall-switch':'true',class:'wall-switch',role:'button',tabindex:0,'aria-label':'牆壁開關，'+(on?'開':'關')},
        el('image',{x:a,y:y-28,width:b-a,height:56,preserveAspectRatio:'none','data-equipment-art':'wall-switch',href:on?WiringComponentArt.wallOn:WiringComponentArt.wallOff}))+
      text((a+b)/2,y+46,'牆壁開關（'+(on?'開':'關')+'）',{'text-anchor':'middle','font-size':12,fill:'#A8C0D8'})+
      wire(switchPath,'switchedLive',e.inputs.switchedLive,e.wallSwitchCurrent,focusedNet(ctx,'switchedLive'),{'data-input':'switchedLive'})+
      text((b+c.x)/2,y-10,'紅線 L′',{'font-size':12,'text-anchor':'middle',style:'fill:#FCA5A5'})+
      el('g',{'data-context-controller':'true',class:'controller-body',role:'button',tabindex:0,'aria-haspopup':'dialog','aria-label':profile.modelLabel+'，'+status+'，查看控制器及接線'},
        el('rect',{x:c.x,y:c.y,width:c.w,height:c.h,rx:14,fill:'#0F1D2E',stroke:'#3B5578','stroke-width':2})+
        el('image',{x:c.x,y:c.y,width:c.w,height:c.h,preserveAspectRatio:'none','data-equipment-art':'controller',href:WiringComponentArt.controller,'pointer-events':'none'})+
        text(c.x+20,c.y+34,profile.modelLabel,{'font-size':18,'font-weight':700,fill:'#F8FAFC'})+
        text(c.x+20,c.y+54,profile.typeLabel.replace(/段$/,'段控制'),{'font-size':12,fill:'#A8C0D8'})+
        el('rect',{x:c.x+20,y:c.y+64,width:112,height:24,rx:12,style:on?'fill:#0E314B;stroke:#38BDF8':'fill:#1E293B;stroke:#475569'})+
        text(c.x+76,c.y+80,status,{'text-anchor':'middle','font-size':12,'font-weight':700,fill:on?'#38BDF8':'#A8C0D8'}));
    for(const key of ['live','switchedLive']){
      const p=l.sources[key], body=circle(p.x,p.y,6,{fill:conductorColors[key],stroke:'#07111E','stroke-width':2});
      const description=sourceName(key)+'；'+(key==='live'?upstream:e.inputs.switchedLive).label;
      art+=phonePort(ctx,key,p,conductorColors[key],description,{'data-tap':key==='live'?'supply':'red-wire',...(key==='switchedLive'?{'data-input-wire':'switchedLive'}:{})},
        el('title',{},escape(description))+body);
    }
    if(red!=='switchedLive'){
      const point={x:c.x,y};
      art+=circle(point.x,y,5,{fill:'#0F1D2E',stroke:'#F43F5E','stroke-width':2,'data-controller-red-terminal':'','data-destination':red});
      if(red==='neutral'){
        const returnY=c.y-8;
        art+=N.svg('M'+n.x+','+returnY+'H'+(c.x-8)+'V'+y+'H'+c.x,{color:neutralColor,idle:!on,attrs:{'data-input':'actual-controller-red'}});
      }
      art+=text(c.x+20,c.y+106,'紅入'+(red==='open'?'未接':'接'+leadLabel(red)),{'font-size':12,fill:'#FCA5A5'});
    }
    const joinX=edge+50, returnY=c.y+100;
    const connected=[];
    const comPins=commonLeads(pins);
    for(const [index,id] of comPins.entries()){
      const py=index ? returnY : c.y+46, label=index ? '同一 COM' : 'COM';
      const dest=pins[id], returns=dest==='neutral';
      if(returns)connected.push(label);
      const shortEnd=returns?joinX:edge+16;
      const lead='M'+(edge+6)+','+py+'H'+shortEnd+(returns && py!==returnY ? 'V'+returnY:'');
      art+=text(edge-16,py+4,label,{'text-anchor':'end','font-size':12,fill:'#A8C0D8','font-weight':700})+
        circle(edge,py,6,{fill:'#1E293B',stroke:'#94A3B8','stroke-width':2})+
        path(lead,'#64748B',3,{'data-wire-role':id==='ic:common'?'ic-common':'ic-black','data-input':id==='ic:common'?'common':'actual-controller-neutral',
          'data-connected':String(returns),'data-destination':dest});
      if(!returns)art+=text(edge+20,py-10,'IC 黑線（COM）'+(dest==='open'?'未接 N':'接'+leadLabel(dest)),{'font-size':12,fill:'#A8C0D8'});
    }
    if(connected.length) {
      const caption='IC 黑線（COM）在這裡接 N';
      art+=N.svg('M'+joinX+','+returnY+'H'+n.x,{color:neutralColor,idle:!on,attrs:{'data-input':'neutral','data-part':'neutral-input'}})+
        N.dot(joinX,returnY,{color:neutralColor})+N.dot(n.x,returnY,{color:neutralColor})+
        text(joinX+20,connected.length===2?returnY-14:returnY+20,caption,{'data-return-caption':'','font-size':12,style:'fill:#A8C0D8'});
    }
    art+=text(n.x-18,38,'中性線 N',{'text-anchor':'end','font-size':14,'font-weight':700,fill:N.style(neutralColor).markerInk})+
      text(n.x-18,58,'現場'+(neutralColor==='black'?'黑':'白')+'線',{'text-anchor':'end','font-size':12,fill:'#A8C0D8'})+
      phonePort(ctx,'neutral',n,N.style(neutralColor).outline,'中性線 N 接點',{},N.dot(n.x,n.y,{color:neutralColor}));
    for(const output of M.OUTPUTS){
      const id=output.id, p=l.sources[id], electric=e.nets[id];
      art+=text(p.x,c.y+c.h-12,CODES[id],{'text-anchor':'middle','font-size':12,'font-weight':700,style:'fill:'+conductorColors[id]})+
        wire('M'+p.x+','+(c.y+c.h)+'V'+(p.y+5),id,electric,electric.current,focusedNet(ctx,id),{'data-part':'output'})+
        phonePort(ctx,id,p,conductorColors[id],sourceName(id)+' 接點，'+electric.label,{},circle(p.x,p.y,6,{fill:conductorColors[id],stroke:'#07111E','stroke-width':2}));
    }
    return el('g',{id:'controller','data-desktop-ic':'','aria-label':profile.modelLabel+' 控制器與實際電源接線'},art);
  }

  function controller(ctx) {
    if(ctx.layout.desktopRack)return desktopController(ctx);
    if(ctx.layout.phoneRack)return phoneController(ctx);
    const { layout: l, result, state, switching } = ctx;
    const profile = M.profileFor(state), stages = profile.stages;
    const c = l.chip, electrical = result.electrical, inputs = electrical.inputs, on = result.powerOn;
    const { a: swA, b: swB, y: redY, inputX } = l.switchGeometry;
    const left = l.sources.live.x, tap = l.sources.switchedLive;
    const wallCurrent = electrical.wallSwitchCurrent;
    const redConnected = !electrical.inputConnections || electrical.inputConnections.red;
    const blackConnected = !electrical.inputConnections || electrical.inputConnections.neutral;
    const inputPath = 'M' + swB + ',' + redY + 'H' + inputX + 'V' + tap.y;
    const redBranchJoin = l.injectionPoints.switchedLive[1];
    const hasRedBranch = state.groups.some(group => Object.values(group.connections).includes('switchedLive')) ||
      (state.links || []).some(link => link.a === 'switchedLive' || link.b === 'switchedLive');
    const reviewInputs = Boolean(result.controllerWiring && result.controllerWiring !== 'ready');
    const icStatus = result.controllerPowered === null ? 'IC 供電未判定'
      : result.controllerPowered ? '第 ' + (state.stageIndex + 1) + ' 段 · ' + stages[state.stageIndex].map(id => SOURCES[id].label[0]).join('＋') + '啟用'
      : switching && !result.panelShortTrip ? '換段中' : 'IC 未供電';
    let out = text(left - 18, 14, 'L 火線', { 'font-size': 11.5, fill: '#a84d13', 'font-weight': 700 }) +
      wire('M' + left + ',' + redY + 'H' + swA, 'live', inputs.upstreamLive, wallCurrent, focusedNet(ctx, 'live'), { 'data-input': 'upstreamLive' }) +
      wire(inputPath, 'switchedLive', inputs.switchedLive, wallCurrent, focusedNet(ctx, 'switchedLive'), { 'data-input': 'switchedLive' }) +
      (!redConnected ? wire('M' + inputX + ',' + (c.y - 6) + 'V' + c.y, 'switchedLive', inputs.controllerInput, electrical.controllerInputCurrent, false, { 'data-input': 'actual-controller-red' }) + text(inputX + 10, c.y - 5, '輸入見布局', { 'font-size': 10, fill: '#a14e19', 'font-weight': 700 }) : '') +
      (hasRedBranch ? circle(redBranchJoin.x, redBranchJoin.y, 3.6, { fill: '#253b48', stroke: '#fff', 'stroke-width': .8, 'pointer-events': 'none', 'data-red-branch-junction': 'true' }) : '') +
      el('g', { 'data-source': 'switchedLive', 'data-input-wire': 'switchedLive',
        role: 'button', tabindex: 0, 'aria-pressed': ctx.selectedSource === 'switchedLive',
        'aria-label': '紅色控制線 L′，通往 IC 上緣輸入接點；點選或拖曳接線' },
        (l.width <= 430 ? el('rect', { x: (swB + inputX) / 2 - 22, y: redY - 22, width: 44, height: 44, fill: 'transparent' }) : '') +
        path(inputPath, 'transparent', 22, { class: 'net-injection-hit input-wire-hit' })) +
      el('g', { role: 'button', tabindex: 0, class: 'wall-switch', 'data-wall-switch': 'true', 'aria-label': on ? '牆壁開關：關閉開關' : '牆壁開關：開啟開關' },
        el('rect', { x: swA - 8, y: redY - 22, width: 44, height: 44, fill: 'transparent' }) +
        el('image', { x: swA - 7, y: redY - 20, width: 42, height: 36, 'pointer-events': 'none',
          'aria-hidden': 'true', 'data-equipment-art': 'wall-switch', href: on ? WiringComponentArt.wallOn : WiringComponentArt.wallOff })) +
      text(swA + 14, redY + 32, '牆壁開關', { 'text-anchor': 'middle', 'font-size': 11 }) +
      text(inputX + 16, c.y - (redConnected ? 16 : 30), '紅線 L′ 接點', { 'font-size': 11, fill: '#ab333b', 'font-weight': 700, 'pointer-events': 'none' }) +
      el('g', { 'data-context-controller': 'true', class: 'controller-body', tabindex: 0, role: 'button', 'aria-haspopup': 'dialog', 'aria-keyshortcuts': 'Shift+F10', 'aria-label': profile.modelLabel + (reviewInputs ? ' 控制 IC，檢查輸入接線' : ' 控制 IC，查看功能電路與段位') + '；右鍵或長按開啟更多操作' },
      el('rect', { x: c.x, y: c.y, width: c.w, height: c.h, rx: 8, fill: '#f4f7f9', stroke: '#788b99', 'stroke-width': 1.4 }) +
      el('image', { x: c.x, y: c.y, width: c.w, height: c.h, preserveAspectRatio: 'none',
        'aria-hidden': 'true', 'pointer-events': 'none', 'data-equipment-art': 'controller', href: WiringComponentArt.controller }) +
      text(c.x + 14, c.y + 25, profile.modelLabel, { 'text-anchor': 'start', 'font-size': 15, 'font-weight': 700 }) +
      text(c.x + 14, c.y + 52, '控制 IC', { 'text-anchor': 'start', 'font-size': 22, 'font-weight': 750 }) +
      text(c.x + 14, c.y + 76, reviewInputs ? icStatus + ' · 檢查輸入 ›' : icStatus, { 'text-anchor': 'start', 'font-size': 13, fill: '#0b746c' }) +
      text(c.x + c.w - 12, c.y + 18, profile.typeLabel, { 'text-anchor': 'end', 'font-size': 10.5, fill: '#5b7180' }));
    [SOURCES.live, SOURCES.switchedLive].forEach(s => {
      const p = l.sources[s.id], e = electrical.nets[s.id];
      out += el('g', { class: 'port supply-port' + (ctx.selectedSource === s.id ? ' is-selected' : ''), role: 'button', tabindex: 0,
        ...candidateAttrs(ctx, s.id), 'data-source': s.id, 'data-tap': s.id === 'switchedLive' ? 'red-wire' : 'supply', 'data-node': e.nodeId, 'data-potential': e.potential,
        'aria-pressed': ctx.selectedSource === s.id,
        'aria-label': (s.id === 'switchedLive' ? 'L′ 紅線輸入接點，IC 上緣' : 'L 火線接點，牆壁開關前') + '；' + e.label + '；點選或拖曳接線' },
        terminalRings(p, e, ctx.selectedSource === s.id || focusedNet(ctx, s.id), s.color, s.outline));
    });
    [...M.OUTPUTS, SOURCES.neutral].forEach(s => {
      const p = l.sources[s.id], e = result.electrical.nets[s.id];
      const n = s.id === 'neutral', focused = focusedNet(ctx, s.id);
      if (n) {
        const edge = c.x + c.w, join = Math.min(edge + (l.mobile ? 17 : 34),p.x - 7);
        const installed = ctx.diagramWires.inputLeads;
        const pins = commonLeads(installed).map((id,index) => [id,index?'同一 COM':'IC 黑線（COM）',p.y+index*32]);
        const color = ctx.nColor;
        for (const [id,label,y] of pins) {
          // Both terminals are common inside the IC. Only an externally wired
          // pin gets a conductor to the return bus in the schematic.
          const wired = installed[id] === 'neutral';
          const connected = wired && blackConnected;
          const end = connected ? join : Math.min(edge + 13, p.x - 8);
          out += text(edge - 10,y + 4,label,{'text-anchor':'end','font-size':12,fill:'#CBD5E1'}) +
            circle(edge,y,5,{fill:'#1E293B',stroke:'#94A3B8','stroke-width':2}) +
            path('M'+(edge+5)+','+y+'H'+end,'#64748B',l.mobile ? 2.5 : 3,{
              'data-wire-role':id === 'ic:common' ? 'ic-common' : 'ic-black',
              'data-input':id === 'ic:neutral' ? 'actual-controller-neutral' : 'common',
              'data-connected':String(connected)});
          if (connected) out += N.svg('M'+end+','+y+'H'+p.x, {color, idle:!on,
            attrs:{'data-part':'neutral-input','data-input':'neutral'}}) + N.dot(p.x,y,{color});
        }
        out += N.badge(p.x,30,{color}) +
          text(p.x - 15,20,'中性線 N',{'text-anchor':'end','font-size':14,fill:N.style(color).markerInk}) +
          text(p.x - 15,37,'現場'+(color === 'black' ? '黑' : '白')+'線',{'text-anchor':'end','font-size':12,fill:'#CBD5E1'});
      } else out += wire('M' + p.x + ',' + (c.y + c.h) + 'V' + p.y,
        s.id, e, e.current, focused, { 'data-part':'output' }) +
        text(p.x,c.y+c.h-10,CODES[s.id],{ 'text-anchor':'middle','font-size':13,'font-weight':700 });
      out += el('g', { class: 'port' + (ctx.selectedSource === s.id ? ' is-selected' : ''), role: 'button', tabindex: 0,
          ...candidateAttrs(ctx, s.id), 'data-source': s.id, 'data-node': e.nodeId || s.id, 'data-potential': e.potential, 'aria-pressed': ctx.selectedSource === s.id,
          'aria-label': (n ? '' : 'IC ') + sourceName(s.id) + ' 接點；' + e.label + '；點選或拖曳接線' },
          n ? circle(p.x,p.y,23,{fill:'transparent',class:'hit-area'}) + N.dot(p.x,p.y,{color:ctx.nColor}) : terminalRings(p, e, ctx.selectedSource === s.id || focused, s.color, s.outline));
    });
    return el('g', { id: 'controller', 'aria-label': 'L 火線與中性線 N 母線；' + profile.name + ' 紅色輸入線上的 L′ 可接線接點；白藍黃輸出，共 ' + stages.length + ' 段' }, out);
  }
  function commonLabelPosition(layout,routing,occupied,p,caption) {
    const span=[...caption].reduce((w,c)=>w+(c===' '?4:c.codePointAt(0)<128?9:13),0);
    const positions=[{nameX:p.x,nameY:p.y-23,badgeX:p.x,badgeY:p.y+24,anchor:'middle'}];
    for(const dy of [0,18,-18,36,-36,50,-50])for(const side of [1,-1]) {
      const nameX=p.x+side*20, nameY=p.y-4+dy, anchor=side>0?'start':'end';
      positions.push({nameX,nameY,anchor,badgeX:nameX+side*32,badgeY:p.y+14+dy});
      // Adjacent junctions can leave a wide name corridor on one side and
      // room for the voltage badge on the other, close to the actual socket.
      positions.push({nameX,nameY,anchor,badgeX:p.x-side*52,badgeY:p.y+14});
    }
    const overlap=(a,b)=>a.x<=b.right && a.right>=b.x && a.y<=b.bottom && a.bottom>=b.y;
    let best,bestCount=Infinity;
    for(const candidate of positions) {
      const {nameX,nameY,badgeX,badgeY,anchor}=candidate;
      const x=anchor==='start'?nameX:anchor==='end'?nameX-span:nameX-span/2;
      const boxes=[{x,right:x+span,y:nameY-13,bottom:nameY+4},
        {x:badgeX-32,right:badgeX+32,y:badgeY-11,bottom:badgeY+10}];
      let count=0;
      for(const box of boxes){
        if(box.x<4||box.right>layout.width-4||box.y<4||box.bottom>layout.height-4)count+=100;
        count+=occupied.filter(other=>overlap(box,other)).length;
        for(const wire of routing.segments) {
          const margin=2+(wire.source==='neutral'?3.25:1.75);
          if(overlap(box,{x:Math.min(wire.a.x,wire.b.x)-margin,right:Math.max(wire.a.x,wire.b.x)+margin,
            y:Math.min(wire.a.y,wire.b.y)-margin,bottom:Math.max(wire.a.y,wire.b.y)+margin}))count++;
        }
      }
      if(count<bestCount){best={...candidate,boxes};bestCount=count;}
      if(!count)break;
    }
    occupied.push(...best.boxes);
    return best;
  }

  function commonTerminals(ctx,routing) {
    const junctions = ctx.layout.phoneRack || ctx.layout.desktopRack ? ctx.layout.terminalJunctions : ctx.diagramWires.junctions.filter(junction => !ctx.layout.localTrunks?.[junction.id]);
    const occupied=junctions.map(junction=>{
      const p=ctx.layout.sources[junction.id];
      return {x:p.x-15,right:p.x+15,y:p.y-15,bottom:p.y+15};
    });
    return el('g', { id: 'common-terminal-layer' }, junctions.map(junction => {
      const p = ctx.layout.sources[junction.id], electrical = ctx.result.electrical.nets[junction.id];
      const selected = ctx.selectedSource === junction.id, focused = focusedNet(ctx, junction.id);
      const style = wireStyle(junction.id, electrical);
      const chars = Array.from(junction.name), name = chars.length > 5 ? chars.slice(0, 4).join('') + '…' : junction.name;
      const caption=code(junction.id)+' · '+name;
      const pos=ctx.layout.desktopRack ? commonLabelPosition(ctx.layout,routing,occupied,p,caption) :
        {nameX:p.x,nameY:p.y-23,badgeX:p.x,badgeY:p.y+24,anchor:'middle'};
      return el('g', { class: 'common-terminal', 'data-common': junction.id, 'data-node': electrical.nodeId, 'data-potential': electrical.potential },
        text(pos.nameX, pos.nameY, caption, { 'text-anchor': pos.anchor, 'font-size': 12, 'font-weight': 650 }) +
        badge(pos.badgeX, pos.badgeY, electrical, { width: 64, small: true }) +
        el('g', { class: 'port common-port' + (selected ? ' is-selected' : ''), role: 'button', tabindex: 0,
          ...candidateAttrs(ctx, junction.id), 'data-source': junction.id, 'data-junction': junction.id, 'data-node': electrical.nodeId, 'data-potential': electrical.potential,
          'aria-pressed': selected, 'aria-label': code(junction.id) + ' ' + junction.name + ' 共接點；' + electrical.label + '；點選或拖曳接線' },
          (ctx.layout.phoneRack ? phoneHit(p)+circle(p.x,p.y,6,{fill:style.color,stroke:style.outline}) : terminalRings(p, electrical, selected || focused, style.color, style.outline)) + circle(p.x, p.y, 2.5, { fill: '#fff', 'pointer-events': 'none' })));
    }).join(''));
  }
  function outcome(group) {
    if (group.status === 'controller-feed') return { kind: 'incomplete', label: 'IC 未供電', short: '未供電' };
    if (group.status === 'source-conflict') return { kind: 'unknown', label: '接線衝突', short: '衝突' };
    if (group.status === 'floating-return') return { kind: 'incomplete', label: '共用回線未接通', short: '斷線' };
    if (group.wiringStatus === 'incomplete') {
      if (group.connections.a === null && group.connections.b === null) return { kind: 'incomplete', tableTone: 'unwired', label: '未接線', short: '未接' };
      return { kind: 'incomplete', label: '未接齊', short: '未接' };
    }
    if (group.wiringStatus === 'same-source') return { kind: 'incomplete', label: '兩端同線', short: '同線' };
    if (group.isOn === null) return { kind: 'unknown', label: '無法判定', short: '未定' };
    return { kind: group.isOn ? 'on' : 'off', label: group.isOn ? '亮' : '滅', short: group.isOn ? '亮' : '滅' };
  }

  function lampStageRow(ctx, group) {
    const p = ctx.layout.lamps[group.id];
    const stages = ctx.stageResults;
    const step = Math.min(48, (ctx.layout.lampRailGap - 18) / stages.length);
    const cardWidth = step - 4;
    return stages.map((stage, index) => {
      const result = outcome(stage.groups.find(item => item.id === group.id));
      const colors = { on: ['#fff0bc', '#775610'], off: ['#eff3f5', '#526575'], incomplete: ['#fff3e7', '#92501b'], unknown: ['#f4eef9', '#775198'] }[result.kind];
      const x = p.cx + (index - (stages.length - 1) / 2) * step;
      return el('g', { 'data-mini-stage': index, 'aria-label': '第 ' + (index + 1) + ' 段：' + result.label },
        el('rect', { x: x - cardWidth / 2, y: p.cy + 82, width: cardWidth, height: 20, rx: 5, fill: colors[0], stroke: colors[1], 'stroke-width': .6, class: 'lamp-stage-card' }) +
        text(x, p.cy + 96, (index + 1) + ' ' + result.short, { 'text-anchor': 'middle', 'font-size': 10.5, fill: colors[1], 'font-weight': 650 }));
    }).join('');
  }

  // A jumper note sits beside its terminal, between the pin and the trunk on
  // that side. Where that gap is too narrow (phones), it moves above the bulb,
  // A on the upper line and B below it, so it never covers a trunk.
  function jumperNote(ctx, g, t, port) {
    const note = ctx.diagramWires.jumpers?.get(port);
    if (!note) return '';
    const l = ctx.layout, p = l.lamps[g.id], q = p[t];
    const width = Array.from(note).reduce((sum, c) => sum + (c.charCodeAt(0) < 128 ? 6 : 10.5), 0);
    const room = t === 'a' ? q.x - 10 - (l.rightmostOutput + 6) : l.railXs.neutral - 6 - (q.x + 10);
    const attrs = { class: 'jumper-note', 'data-jumper-note': port, 'font-size': 10.5, fill: '#576a79' };
    if (width <= room) return text(q.x + (t === 'a' ? -10 : 10), q.y - 8, note, { ...attrs, 'text-anchor': t === 'a' ? 'end' : 'start' });
    const both = ['a', 'b'].every(end => ctx.diagramWires.jumpers.has('lamp:' + g.id + ':' + end));
    return text(p.cx, p.cy - (both && t === 'a' ? 44 : 30), t.toUpperCase() + ' ' + note, { ...attrs, 'text-anchor': 'middle' });
  }
  // Keep every digit visible. Only the optional name may be abbreviated; the
  // full label remains in the card's title, accessible name and drawer.
  function cardTitles(lamp, label, width) {
    const advance = c => c === ' ' ? 4 : /^[0-9]$/.test(c) ? 9 : c.charCodeAt(0) < 128 ? 10 : 14;
    const span = text => Array.from(text).reduce((sum,c) => sum + advance(c),0);
    if (span(label) <= width) return [label];
    const rows = [];
    if (Number.isSafeInteger(lamp.number)) {
      const number = String(lamp.number), fixed = number + ' 號';
      if (span(fixed) <= width) rows.push(fixed);
      else {
        const perLine = Math.max(1,Math.floor(width/9));
        for (let start=0;start<number.length;start+=perLine) rows.push(number.slice(start,start+perLine));
        const last=rows.length-1;
        if (span(rows[last]+' 號') <= width) rows[last]+=' 號';
        else rows.push('號');
      }
      if (label === '燈具 ' + number) return rows;
    }
    if (span(lamp.name) <= width) return [...rows,lamp.name];
    let name = '';
    for (const char of lamp.name) {
      if (span(name + char + '…') > width) break;
      name += char;
    }
    return [...rows,name+'…'];
  }

  function lamp(ctx, g) {
    if(ctx.layout.phoneRack)return phoneLamp(ctx,g);
    const p = ctx.layout.lamps[g.id], organized = ctx.layout.organized;
    const phone = ctx.layout.width <= 430, small = organized || phone;
    const issue = ctx.lampIssues?.get(g.id);
    const selected = ctx.selectedLampId === g.id;
    const desktop = ctx.layout.desktopRack;
    const width = desktop ? p.cardWidth : phone ? 96 : organized ? 140 : 128;
    const label = numbers.label(g);
    const nameWidth = width - (small ? 46 : 12);
    const titles = p.titles || cardTitles(g,label,nameWidth);
    const baseHeight = (phone ? (issue ? 50 : 40) : organized ? 44 : issue ? 106 : 90) + (titles.length - 1) * 16;
    const height = desktop ? p.height : baseHeight + (g.panelUnassigned ? 20 : 0);
    const left = p.cx - width / 2, top = p.cy - (small ? desktop ? 22 : 20 : 44);
    const bulbX = small ? left + (desktop ? 24 : 19) : p.cx, bulbY = desktop && small ? p.cy : small ? top + 17 : p.cy - 8;
    const compactSupply = desktop && organized && g.panelUnassigned;
    const nameX = small ? left + (desktop ? 46 : 36) : p.cx;
    const nameY = small ? top + (compactSupply ? 18 : desktop ? 27 : 21) : p.cy + 31;
    const warningY = top + baseHeight - 6;
    const description = label + '，' + (g.panelUnassigned ? g.reason : issue?.label || statusLabel(g));
    let contents = el('title', {}, escape(description)) +
      (phone ? el('rect', { x: left, y: top - 2, width, height: Math.max(44, height), fill: 'transparent' }) : '') +
      el('rect', { class: 'lamp-card', x: left, y: top, width, height, rx: 12,
        fill: '#0F1D2E', stroke: selected ? '#38BDF8' : issue ? '#EF4444' : '#2A4365', 'stroke-width': selected || issue ? 2 : 1.5 });
    if (g.isOn === true) contents += circle(bulbX, bulbY, small ? 18 : 36, { fill: 'url(#wiring-lamp-glow)' });
    const radius = small ? desktop ? 12 : 10 : desktop ? 20 : 22;
    contents += circle(bulbX, bulbY, radius, { class: 'lamp-face', fill: g.isOn ? '#FDE047' : '#182B42', stroke: '#64748B', 'stroke-width': 2 }) +
      (desktop && organized ? '' : path('M' + (bulbX - 4) + ',' + (bulbY - 4) + 'l8,8m0,-8l-8,8', '#64748B', 2)) +
      titles.map((title,i) => text(nameX, nameY + 16*i, title, { class: 'lamp-name', 'text-anchor': small ? 'start' : 'middle' })).join('');
    if (desktop && organized) {
      const outcome=issue ? '⚠' : g.isOn===null ? '待判' : g.isOn ? '亮' : '滅';
      contents+=text(left+width-(issue?19:10),compactSupply ? nameY : p.cy+5,outcome,{'data-card-outcome':'','text-anchor':'end','font-size':12,
        style:'fill:'+(issue?'#FCA5A5':g.isOn?'#FDE047':'#A8C0D8')});
    } else if (issue) {
      const label = desktop ? (issue.short || issue.label) : small && phone ? issue.short : issue.label;
      contents += el('rect', { x: left + 4, y: warningY - 14, width: width - 8, height: 18, rx: 6, fill: '#3F1419' }) +
        text(p.cx, warningY, label, { class: 'lamp-warning', 'text-anchor': 'middle', ...(label.length > 13 ? { textLength: width - 12, lengthAdjust: 'spacingAndGlyphs' } : {}) });
    }
    if (g.panelUnassigned) contents += text(compactSupply ? nameX : p.cx, top + height - (compactSupply ? 7 : 5), '未指派・不亮', {
      class: 'lamp-supply', 'text-anchor': compactSupply ? 'start' : 'middle', 'font-size': 12, fill: '#cbd5e1'
    });
    let out = el('g', { class: 'lamp-node' + (g.isOn === true ? ' lit' : '') + (selected ? ' is-selected' : ''),
      role: 'button', tabindex: 0, 'data-edit-lamp': g.id, 'aria-controls': 'lamp-inline-tools', 'aria-expanded': selected,
      'aria-pressed': selected, 'aria-label': description }, contents);
    for (const terminal of ['a', 'b']) {
      const port = 'lamp:' + g.id + ':' + terminal, q = p[terminal];
      const e = g.terminalStates[terminal], source = g.connections[terminal];
      const peers = ctx.diagramWires.peers.get(port) || [];
      const destinations = peers.map(peer => numbers.label(ctx.result.groups.find(item => item.id === peer.groupId)) + ' ' + peer.terminal.toUpperCase());
      const rail = ctx.diagramWires.groups.find(group => group.id === g.id).connections[terminal];
      if (rail) destinations.unshift(sourceName(rail, ctx.state));
      const abbreviation = rail ? code(rail) : peers.length ? '跳' : '空';
      const picked = ctx.selectedTerminal?.groupId === g.id && ctx.selectedTerminal.terminal === terminal;
      const leftPin = terminal === 'a';
      const color = source === 'neutral' ? N.style(ctx.nColor).outline : conductorColors[source] || '#64748B';
      const fault=issue?.pins?.[terminal];
      const missingB = terminal === 'b' && (fault ? fault.code==='missing' : issue?.fixB) && !rail && !peers.length;
      const wrong = fault?.code === 'wrong';
      const pinLabel = desktop && organized && fault ? '⚠ '+fault.label : terminal.toUpperCase()+' '+abbreviation;
      const elbow = desktop && organized ? ctx.layout.branchApproaches[g.id]?.[terminal] : undefined;
      const exteriorX = Number.isFinite(elbow) ? elbow+(leftPin?-10:10) : q.x+(leftPin?-12:14);
      const captionX = small ? exteriorX : q.x+(leftPin?11:-11);
      const desc = numbers.label(g) + ' ' + terminal.toUpperCase() + ' 端，' + (destinations.join('、') || '未接線') + '；' + e.label;
      out += el('g', { class: 'terminal', role: 'button', tabindex: 0, 'data-group': g.id, 'data-terminal': terminal,
        ...candidateAttrs(ctx, port), 'data-node': e.nodeId, 'data-potential': e.potential, 'aria-pressed': Boolean(picked), 'aria-label': desc },
        el('title', {}, escape(desc)) +
        (phone ? el('rect', { x: q.x - 22, y: q.y - 22, width: 44, height: 44, fill: 'transparent' }) : '') +
        el('rect', { x:q.x-(desktop ? 6 : 8), y:q.y-(desktop ? 10 : 12), width:desktop ? 12 : 16, height:desktop ? 20 : 24, rx:desktop ? 3 : 6,
          fill: '#182B42', stroke: picked ? '#38BDF8' : missingB ? '#EF4444' : color, 'stroke-width': 2, ...(missingB ? { 'stroke-dasharray': '3 2' } : {}) }) +
        (wrong ? faultRing(q,11) : '') +
        text(captionX, small ? q.y-10 : q.y+4,
          pinLabel, {'text-anchor': small ? (leftPin ? 'end' : 'start') : (leftPin ? 'start' : 'end'),class:'pin-name',
          ...(fault ? {style:'fill:#FCA5A5'} : {})}));
      if (missingB) {
        out += path('M' + (q.x + 8) + ',' + q.y + 'h12', '#EF4444', 2, { 'stroke-dasharray': '4 3', 'data-pending-neutral':g.id }) +
          (!small && !desktop ? text(q.x + 8, q.y - 18, '待補接 N', { class: 'lamp-warning' }) : '');
      }
    }
    if (desktop && organized) {
      (p.notes || []).forEach(({port,text:caption},i)=>{
        out+=text(left,top+height+15+i*16,caption,{'data-jumper-note':port,'font-size':12,fill:'#A8C0D8'});
      });
    }
    return el('g', { class: 'lamp-assembly', 'data-lamp': g.id, ...(desktop ? {'data-desktop-card':organized?'organized':'normal'} : {}), 'data-status': g.status, 'data-current': g.current,
      'data-voltage-across': g.voltageAcross === null ? 'unknown' : g.voltageAcross }, out);
  }
  function render(ctx) {
    ctx = { nColor:'white', ...ctx, stageResults: ctx.stageResults || M.stageSummary(ctx.state) };
    const physicalWires = ctx.physicalWires || ctx.inputWires || ctx.directWires;
    const drawing = ctx.diagramWires || diagramWires(ctx.state, {
      wires:physicalWires || [], junctions:ctx.physicalJunctions
    }, {organized:ctx.layout.organized});
    ctx.diagramWires = drawing;
    const redConnected = ctx.layout.phoneRack || ctx.layout.desktopRack ? drawing.inputLeads['ic:red'] === 'switchedLive' : ctx.result.electrical.inputConnections?.red !== false;
    if (!redConnected) {
      if (ctx.layout.desktopRack) ctx.layout.sources.switchedLive.x = ctx.layout.chip.x - 20;
      else ctx.layout.sources.switchedLive.y = ctx.layout.chip.y - 20;
    }
    const routing = R.build(ctx.layout, drawing.groups, drawing.links, directRoutes(ctx.layout, drawing.directWires, drawing.groups));
    const l = ctx.layout;
    const hint = l.desktopRack ? (l.clusters || []).map(cluster => text(cluster.x, cluster.y,
      cluster.label + '・' + cluster.quantity + ' 盞', {'data-wire-group-label':cluster.key || 'open','font-size':12,style:'fill:#A8C0D8','font-weight':700})).join('') : l.phoneRack ? l.clusters.map(cluster => cluster.rows.map((caption, i) =>
      text(cluster.x, cluster.y + i * 17, caption, {'data-wire-group-label':cluster.key || 'open', 'font-size':12, fill:'#A8C0D8', 'font-weight':700})
    ).join('')).join('') : Object.keys(l.railXs).filter(id => routing.nets[id] && !l.localTrunks?.[id]).map(id =>
      text(l.railXs[id], l.height - 3, code(id), {'text-anchor':'middle', 'font-size':12, fill:'#546b78'})
    ).join('');
    const svg = '<defs><radialGradient id="wiring-lamp-glow"><stop stop-color="#FDE047" stop-opacity=".65"/><stop offset="1" stop-color="#FDE047" stop-opacity="0"/></radialGradient><pattern id="board-dots" width="20" height="20" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r=".6" fill="#dfe6eb"/></pattern></defs>' +
      el('rect', { width: l.width, height: l.height, fill: '#fff' }) +
      el('rect', { width: l.width, height: l.height, fill: 'url(#board-dots)', 'pointer-events': 'none' }) +
      el('g', { id: 'connection-layer', 'data-crossings': routing.crossings.length, 'data-routing-warnings': routing.warnings.length }, network(ctx, routing)) +
      controller(ctx) + hint + commonTerminals(ctx,routing) +
      el('g', { id: 'lamp-layer' }, ctx.result.groups.map(g => lamp(ctx, g)).join('')) +
      bridgeHitTargets(ctx, routing) +
      path('', '#0d8b7b', 3, { id: 'drag-preview', 'stroke-dasharray': '8 5', 'pointer-events': 'none' });
    return svg;
  }
  return Object.freeze({ diagramWires, measure, render, statusLabel, outcome, selectedNet, sourceName, potentialLabel: e => pot(e).text, code });
});
