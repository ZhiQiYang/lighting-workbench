(function (root, factory) {
  'use strict';
  const model = typeof module === 'object' && module.exports
    ? factory(require('../shared/controller-profiles.js'), require('../shared/wire-splice.js'), require('../shared/room-geometry.js'), require('../shared/lamp-numbers.js'))
    : factory(root.ControllerProfiles, root.WireSplice, root.RoomGeometry, root.LampNumbers);
  if (typeof module === 'object' && module.exports) module.exports = model;
  if (root) root.LayoutModel = model;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (C, S, Geometry, LampNumbers) {
  'use strict';

  const LIMITS = Object.freeze({ maxLamps: 48, maxJunctions: 12, maxWires: 512, maxBends: 24, maxName: 40 });
  const OUTPUTS = Object.freeze(['ic:white', 'ic:blue', 'ic:yellow']);
  const PROFILE = C.get();
  function profileFor(state) { return C.forState(state); }
  function stagesFor(state) { return profileFor(state).stages.map(stage => stage.map(id => 'ic:' + id)); }
  const STAGES = Object.freeze(stagesFor({ profileId: PROFILE.id }).map(stage => Object.freeze(stage)));
  const CAPACITY = Object.freeze({ id: PROFILE.id, ...PROFILE.capacity });
  const LAYOUT_TYPES = Object.freeze(['single', 'double', 'ring', 'custom']);
  const ANCHORS = ['box:control', 'box:neutral', 'box:live', ...OUTPUTS];
  const LABELS = { 'box:live': '接線盒 · 火線 L（開關前）', 'box:control': '接線盒 · 控制線 L′', 'box:neutral': '接線盒 · 中性線 N', 'ic:red': 'IC 紅線輸入', 'ic:neutral': 'IC 黑線（COM）', 'ic:common': 'IC 黑線（COM）', 'ic:white': 'IC 白線輸出', 'ic:blue': 'IC 藍線輸出', 'ic:yellow': 'IC 黃線輸出' };
  function requireValue(ok, message) { if (!ok) throw new TypeError(message); }
  function record(value) { return value && typeof value === 'object' && !Array.isArray(value); }
  function integer(value, min, max) { return Number.isSafeInteger(value) && value >= min && value <= max; }
  function name(value, label) {
    requireValue(typeof value === 'string' && value.trim() && Array.from(value).length <= LIMITS.maxName, label + '名稱須為 1 至 40 個字。');
    return value.trim();
  }
  function point(value, room, label) {
    requireValue(record(value) && Number.isFinite(value.x) && Number.isFinite(value.y), label + '座標須為有限數字。');
    requireValue(value.x >= 0 && value.x <= room.width && value.y >= 0 && value.y <= room.depth, label + '超出房間範圍；請先調整位置再縮小房間。');
    return { x: value.x, y: value.y };
  }
  function endpointMap(state) {
    const map = {};
    function add(id, kind, ownerId, position, label) { map[id] = { id, kind, ownerId, label, x: position.x, y: position.y }; }
    ['control', 'neutral', ...(state.box.hasLive ? ['live'] : [])].forEach(side => add('box:' + side, 'box', 'box', state.box, LABELS['box:' + side]));
    ['red', 'neutral', 'common', 'white', 'blue', 'yellow'].forEach(side => add('ic:' + side, 'ic', 'ic', state.ic, LABELS['ic:' + side]));
    state.lamps.forEach(lamp => ['a', 'b'].forEach(side => add('lamp:' + lamp.id + ':' + side, 'lamp', lamp.id, lamp, LampNumbers.label(lamp) + ' ' + side.toUpperCase() + ' 端')));
    state.junctions.forEach(junction => add('junction:' + junction.id, 'junction', junction.id, junction, junction.name));
    return map;
  }
  function sanitize(raw) {
    requireValue(record(raw) && [1, 2, 3].includes(raw.schemaVersion), '請使用燈具布局版設定檔（版本 1、2 或 3）。');
    requireValue(record(raw.room) && Number.isFinite(raw.room.width) && Number.isFinite(raw.room.depth) && raw.room.width >= 1 && raw.room.width <= 100 && raw.room.depth >= 1 && raw.room.depth <= 100, '房間寬深須為 1 至 100 公尺。');
    const room = Geometry.sanitizeRoom(raw.room);
    requireValue(LAYOUT_TYPES.includes(raw.layoutType), '請選單排、雙排、環形或自訂布局。');
    requireValue(typeof raw.powerOn === 'boolean', '牆壁開關狀態不正確。');
    const profile = profileFor(raw);
    requireValue(integer(raw.stageIndex, 0, profile.stages.length - 1), '段位須為 1 至 ' + profile.stages.length + ' 段。');
    requireValue(Array.isArray(raw.lamps) && integer(raw.lamps.length, 0, LIMITS.maxLamps), '燈具須為 0 至 48 組。');
    const numbering = LampNumbers.normalize(raw.lamps,raw.nextLampNumber);
    requireValue(Array.isArray(raw.junctions) && raw.junctions.length <= LIMITS.maxJunctions, '分線接點最多 12 個。');
    const ids = new Set();
    function id(value, prefix) { const pattern = prefix === 'g' ? /^[A-Za-z][A-Za-z0-9_-]{0,47}$/ : new RegExp('^' + prefix + '[1-9][0-9]{0,14}$'); const key = prefix + ':' + value; requireValue(typeof value === 'string' && pattern.test(value) && !ids.has(key), '元件識別碼不正確或重複。'); ids.add(key); return value; }
    const hasGeometry = Boolean(room.outline || room.obstacles?.length || raw.placement);
    const next = { schemaVersion: hasGeometry ? 3 : 2, profileId: profile.id, room, box: { ...point(raw.box, room, '固定接線盒'), ...(raw.box.hasLive === true ? { hasLive: true } : {}) }, ic: point(raw.ic, room, 'IC'),
      nextLampNumber:numbering.nextLampNumber,
      lamps: raw.lamps.map((lamp, i) => {
        requireValue(record(lamp), '燈具格式不正確。');
        requireValue(lamp.watts === null || Number.isFinite(lamp.watts) && lamp.watts >= 0 && lamp.watts <= 2000, '燈具瓦數須留白或介於 0 至 2000 W。');
        requireValue(lamp.quantity === undefined || integer(lamp.quantity, 1, 1000), '每組燈具數量須為 1 至 1000。');
        return { id: id(lamp.id, 'g'), number:numbering.numbers[i], name: name(lamp.name, '燈具'), ...point(lamp, room, lamp.name || '燈具'), watts: lamp.watts, quantity: lamp.quantity || 1 };
      }),
      junctions: raw.junctions.map(junction => { requireValue(record(junction), '分線接點格式不正確。'); return { id: id(junction.id, 'j'), name: name(junction.name, '分線接點'), ...point(junction, room, junction.name || '分線接點') }; }),
      wires: [], powerOn: raw.powerOn, stageIndex: raw.stageIndex, layoutType: raw.layoutType
    };
    if (raw.placement != null) next.placement = Geometry.sanitizePlan(raw.placement);
    for (const key of ['nextLampId', 'nextWireId', 'nextJunctionId']) {
      requireValue(integer(raw[key], 1, 999999000), '下一個元件識別編號不正確。'); next[key] = raw[key];
    }
    requireValue(Array.isArray(raw.wires) && raw.wires.length <= LIMITS.maxWires, '接線數量最多 512 條。');
    const ports = endpointMap(next), pairs = new Set();
    next.wires = raw.wires.map(wire => {
      requireValue(record(wire), '接線格式不正確。');
      requireValue(typeof wire.from === 'string' && typeof wire.to === 'string' && Object.hasOwn(ports, wire.from) && Object.hasOwn(ports, wire.to), '接線端點不存在。');
      requireValue(wire.from !== wire.to, '不能將同一端點接回自己。');
      const pair = [wire.from, wire.to].sort().join('|');
      requireValue(!pairs.has(pair), '同一對端點已有接線，不能重複。'); pairs.add(pair);
      requireValue(Array.isArray(wire.bends) && wire.bends.length <= LIMITS.maxBends, '每條線最多 24 個轉折點。');
      requireValue(wire.color == null || ['red', 'black', 'blue', 'yellow', 'white'].includes(wire.color), '導線顏色不正確。');
      requireValue(wire.routeOrigin === undefined || ['manual', 'suggested', 'planned'].includes(wire.routeOrigin), '導線路徑來源不正確。');
      return { id: id(wire.id, 'w'), from: wire.from, to: wire.to, bends: wire.bends.map(bend => point(bend, room, '轉折點')), color: wire.color || null, routeOrigin: wire.routeOrigin || 'manual' };
    });
    return next;
  }
  function rounded(value) { return Math.round(value * 1e6) / 1e6; }
  function positions(room, count, type) {
    const result = [];
    for (let index = 0; index < count; index++) {
      let x, y;
      if (type === 'ring') {
        const angle = -Math.PI / 2 + index * Math.PI * 2 / count;
        x = count === 1 ? room.width / 2 : room.width / 2 + room.width * 0.34 * Math.cos(angle);
        y = count === 1 ? room.depth * 0.6 : room.depth * 0.6 + room.depth * 0.27 * Math.sin(angle);
      } else if (type === 'single') {
        x = room.width * (index + 1) / (count + 1); y = room.depth * 0.65;
      } else {
        const first = Math.ceil(count / 2), secondRow = index >= first, rowCount = secondRow ? count - first : first;
        x = room.width * ((secondRow ? index - first : index) + 1) / (rowCount + 1);
        y = room.depth * (secondRow ? 0.8 : 0.46);
      }
      result.push({ x: rounded(x), y: rounded(y) });
    }
    return result;
  }
  function arrange(state) {
    if (state.layoutType === 'custom') return;
    const points = positions(state.room, state.lamps.length, state.layoutType);
    state.lamps.forEach((lamp, index) => Object.assign(lamp, points[index]));
  }
  function additionalLampPositions(state, count) {
    if (!count) return [];
    const room = state.room, outline = room.outline || [{ x: 0, y: 0 }, { x: room.width, y: room.depth }];
    const minX = Math.min(...outline.map(point => point.x)), maxX = Math.max(...outline.map(point => point.x));
    const minY = Math.min(...outline.map(point => point.y)), maxY = Math.max(...outline.map(point => point.y));
    // These are automatic starting positions. Keep existing custom positions,
    // use the saved clearance rules, and leave precise spacing to the editor.
    const divisions = Math.max(8, Math.ceil(Math.sqrt(state.lamps.length + count)) * 2), candidates = [];
    for (let row = 0; row < divisions; row++) for (let col = 0; col < divisions; col++) {
      candidates.push({ x: minX + (col + .5) * (maxX - minX) / divisions, y: minY + (row + .5) * (maxY - minY) / divisions });
    }
    const issues = Geometry.placementIssues(room, candidates, state.placement);
    const available = candidates.filter((_, index) => !issues[index]), occupied = [...state.lamps], chosen = [];
    while (chosen.length < count) {
      let best = -1, farthest = -1;
      available.forEach((point, index) => {
        const nearest = occupied.length ? Math.min(...occupied.map(other => Math.hypot(point.x - other.x, point.y - other.y))) : Infinity;
        if (nearest >= Geometry.MIN_LAMP_SPACING && nearest > farthest) { best = index; farthest = nearest; }
      });
      requireValue(best >= 0, '無法自動找到足夠且不重疊的合法燈位；請到「燈具布局」調整排燈或避開區域後再新增。');
      const point = available.splice(best, 1)[0]; chosen.push(point); occupied.push(point);
    }
    return chosen;
  }
  function suggestLampPositions(state, count) {
    const room = Geometry.sanitizeRoom(state.room);
    requireValue(Array.isArray(state.lamps) && state.lamps.length <= LIMITS.maxLamps, '燈位清單格式不正確。');
    const lamps = state.lamps.map(lamp => point(lamp, room, '既有燈具'));
    requireValue(integer(count, 1, LIMITS.maxLamps - lamps.length), '新增後燈具須為 1 至 48 組。');
    const placement = state.placement === undefined ? undefined : Geometry.sanitizePlan(state.placement);
    return additionalLampPositions({ room, lamps, placement }, count);
  }
  function defaultState() {
    const state = { schemaVersion: 1, profileId: PROFILE.id, room: { width: 6, depth: 4 }, box: { x: 3, y: 0.5 }, ic: { x: 4.8, y: 0.8 }, lamps: [], junctions: [], wires: [], powerOn: true, stageIndex: 0, layoutType: 'double', nextLampId: 7, nextWireId: 1, nextJunctionId: 1 };
    state.nextLampNumber = 7;
    for (let n = 1; n <= 6; n++) state.lamps.push({ id: 'g' + n, number:n, name: '燈具 ' + n, x: 0, y: 0, watts: null });
    arrange(state); return state;
  }
  function update(state, change) { const next = sanitize(state); change(next); return sanitize(next); }
  function endpoints(state) { return endpointMap(sanitize(state)); }
  // Physical conductors only: loads and enabled outputs never merge nodes.
  // The two black IC terminals are internally common, even without supply.
  function conductors(state, ports) {
    const parents = new Map(Object.keys(ports).map(id => [id, id]));
    function find(id) {
      let root = id;
      while (parents.get(root) !== root) root = parents.get(root);
      while (parents.get(id) !== id) {
        const next = parents.get(id);
        parents.set(id, root);
        id = next;
      }
      return root;
    }
    function join(a, b) {
      a = find(a); b = find(b);
      if (a === b) return false;
      parents.set(b, a);
      return true;
    }
    const attached = new Set();
    join('ic:neutral', 'ic:common');
    state.wires.forEach(wire => {
      join(wire.from, wire.to);
      attached.add(wire.from);
      attached.add(wire.to);
    });
    return { find, join, attached };
  }
  // Only physical conductors join these nodes. Current through a lamp is a load,
  // not a short between its A and B terminals. Evaluate edits against the wires
  // that will survive a replacement, keeping imported wiring editable.
  const PHASE_SOURCES = ['box:live', 'box:control', ...OUTPUTS];
  // Resolve each installed conductor on its original functional net after
  // excluding the repairable bridges. The complete room owns the numbering.
  function constructionWireSchedule(layout, shorts) {
    const sourceRoles={'box:live':'live','box:control':'red','box:neutral':'neutral','ic:yellow':'yellow','ic:blue':'blue','ic:white':'white'};
    const faults=new Map(shorts.map(short=>[short.wireId,short]));
    const net=conductors({wires:layout.wires.filter(w=>!faults.has(w.id))},endpointMap(layout));
    const anchorsByNet=new Map();
    for(const pin of Object.keys(sourceRoles)) {
      const root=net.find(pin);
      if(!anchorsByNet.has(root)) anchorsByNet.set(root,[]);
      anchorsByNet.get(root).push(pin);
    }
    const schedule=new Map();
    for(const w of layout.wires) {
      const ends=[w.from,w.to], short=faults.get(w.id);
      const anchors=short?[]:anchorsByNet.get(net.find(w.from))||[];
      const common=ends.some(pin=>pin==='ic:common'||pin==='ic:neutral');
      const role=common?'com':anchors.length===1?sourceRoles[anchors[0]]:'unknown';
      const returnsToNeutral=role==='neutral'||common && anchors.length===1 && anchors[0]==='box:neutral';
      const group=ends.every(pin=>/^(ic|box):/.test(pin))?'power':returnsToNeutral?'return':
        ['blue','yellow','white'].includes(role)?'output':'other';
      schedule.set(w.id,{anchors,role,group,short});
    }
    let number=0;
    for(const group of ['power','output','return','other'])
      for(const item of schedule.values()) if(item.group===group) item.number=++number;
    return schedule;
  }
  function shortReason(source) {
    return OUTPUTS.includes(source) ? 'output-neutral-short' : 'line-neutral-short';
  }
  function shortCircuitCause(reason) {
    return reason === 'output-neutral-short' ? 'IC 輸出與 N 短路' : '火線與 N 短路';
  }
  function dormantShortMessage(reason) {
    return shortCircuitCause(reason)+'接線仍在，目前未形成短路電流。';
  }
  function shortConnectionCheck(layout, replacingId) {
    const ports = endpointMap(layout);
    const wires = replacingId ? layout.wires.filter(w => w.id !== replacingId) : layout.wires;
    const {find} = conductors({wires},ports), neutral = find('box:neutral');
    return (from,to) => {
      if (!ports[from] || !ports[to]) return null;
      const a = find(from), b = find(to);
      if (a === b || a !== neutral && b !== neutral) return null;
      const opposite = a === neutral ? b : a;
      const source = PHASE_SOURCES.find(id => ports[id] && find(id) === opposite);
      if (!source) return null;
      const reasonCode = shortReason(source);
      return {source,reasonCode,message:'這條線會造成'+shortCircuitCause(reasonCode)+'，接線前需確認。'};
    };
  }
  function shortConnection(layout, from, to, replacingId) {
    return shortConnectionCheck(layout,replacingId)(from,to);
  }
  function wouldShortOutput(layout, from, to, replacingId) {
    return Boolean(shortConnection(layout,from,to,replacingId));
  }
  function hasConductorTie(layout, sources = PHASE_SOURCES) {
    const ports = endpointMap(layout), {find} = conductors(layout,ports), neutral = find('box:neutral');
    return sources.some(id => ports[id] && find(id) === neutral);
  }
  function hasOutputNeutralTie(layout) {
    return hasConductorTie(layout,OUTPUTS);
  }
  function reviewConnection(layout, from, to, replacingId, confirmedShort = false) {
    const risk = shortConnection(layout,from,to,replacingId);
    if (risk && !confirmedShort) {
      const error = new TypeError(risk.message);
      error.shortConnection = risk;
      throw error;
    }
  }
  function connectReviewed(layout, from, to, bends, confirmedShort = false) {
    reviewConnection(layout,from,to,null,confirmedShort);
    return connect(layout,from,to,bends);
  }
  // Trace only installed conductors. The wall switch and loads never become
  // removable wires, and the two legacy landings on COM are the same conductor.
  function wireAdjacency(wires) {
    const adjacent = new Map();
    function edge(a,b,wire) {
      if (!adjacent.has(a)) adjacent.set(a,[]);
      adjacent.get(a).push({port:b,wire});
    }
    edge('ic:common','ic:neutral',null); edge('ic:neutral','ic:common',null);
    for (const wire of wires) {
      edge(wire.from,wire.to,wire); edge(wire.to,wire.from,wire);
    }
    return adjacent;
  }
  function walkWires(adjacent, starts, target) {
    const queue=[...starts], via=new Map(starts.map(id=>[id,{depth:0}]));
    for (let i=0; i<queue.length && !via.has(target); i++) {
      for (const {port,wire} of adjacent.get(queue[i]) || []) {
        if (via.has(port)) continue;
        via.set(port,{previous:queue[i],wire,depth:via.get(queue[i]).depth+1}); queue.push(port);
      }
    }
    return via;
  }
  function shortRoute(adjacent, source) {
    const via=walkWires(adjacent,[source],'box:neutral');
    const wires=[];
    for(let port='box:neutral';via.get(port)?.previous;){
      const step=via.get(port);
      if(step.wire) wires.push(step.wire);
      port=step.previous;
    }
    return wires.reverse();
  }
  // Keep both supply trees intact. Every cut wire must actually join those
  // trees. Parallel jumpers then remain separately repairable, without
  // sacrificing their common feeder just because one cut there can stop both.
  function separateSources(ports,source,ordered) {
    const {find,join}=conductors({wires:[]},ports), cut=[];
    for (const wire of ordered) {
      const a=find(wire.from), b=find(wire.to), hot=find(source), neutral=find('box:neutral');
      if ((a===hot && b===neutral) || (a===neutral && b===hot)) cut.push(wire);
      else join(a,b);
    }
    return {cut,find};
  }
  function intactFeeds(layout,ports,find) {
    const neutral=find('box:neutral'), phase=new Set(['box:control','box:live'].filter(id=>ports[id]).map(find));
    const ready=phase.has(find('ic:red')) && find('ic:neutral')===neutral && !phase.has(neutral);
    if (ready) for(const output of OUTPUTS) phase.add(find(output));
    phase.delete(neutral);
    let count=ready?1:0;
    for(const lamp of layout.lamps) {
      const a=find('lamp:'+lamp.id+':a'), b=find('lamp:'+lamp.id+':b');
      if ((a===neutral && phase.has(b)) || (b===neutral && phase.has(a))) count++;
    }
    return count;
  }
  function repairWires(layout,ports,source,adjacent,route) {
    // A newer edit can reuse an old wire ID. Compare the installed order
    // with feed-outward tracing and individual cuts on the actual path.
    const ordered=[...layout.wires].sort((a,b)=>Number(a.id.slice(1))-Number(b.id.slice(1)));
    const installed=separateSources(ports,source,ordered);
    let best=installed.cut,score=intactFeeds(layout,ports,installed.find);
    const consider=({cut,find})=>{
      if (find(source)===find('box:neutral')) return;
      const preserved=intactFeeds(layout,ports,find);
      if (preserved>score) {
        best=cut;score=preserved;
      }
    };
    if(score===layout.lamps.length+1)return best;
    const depth=walkWires(adjacent,[source,'box:neutral']);
    const distance=w=>(depth.get(w.from)?.depth ?? Infinity)+(depth.get(w.to)?.depth ?? Infinity);
    consider(separateSources(ports,source,ordered.sort((a,b)=>distance(a)-distance(b))));
    for(const wire of route) {
      if(score===layout.lamps.length+1)break;
      const remaining=layout.wires.filter(w=>w.id!==wire.id);
      consider({cut:[wire],find:conductors({wires:remaining},ports).find});
    }
    return best;
  }
  function setSite(state, settings) { return update(state, next => { if (settings.room) next.room = Geometry.sanitizeRoom(settings.room); if (settings.box) next.box = { ...next.box, ...settings.box }; }); }
  // A disk of this radius around each mounting point must fit inside the actual room.
  const DEVICE_WALL_CLEARANCE = 0.1;
  // The boundary at a fixed wall clearance consists of parallel wall segments and
  // circular arcs around concave corners. Its nearest point is a projection onto
  // one of those pieces or an intersection at the end of a piece.
  function deviceClearanceCandidates(outline) {
    const r = DEVICE_WALL_CLEARANCE;
    const cross = (a,b) => a.x*b.y-a.y*b.x;
    const signedArea = outline.reduce((sum,a,i)=>sum+cross(a,outline[(i+1)%outline.length]),0);
    const direction = Math.sign(signedArea);
    const walls = outline.map((v,i)=>{
      const end=outline[(i+1)%outline.length], dx=end.x-v.x, dy=end.y-v.y, length=Math.hypot(dx,dy);
      const t={x:dx/length,y:dy/length};
      return {t,x:v.x-direction*r*t.y,y:v.y+direction*r*t.x};
    });
    const concave = outline.filter((v,i)=>direction*cross(walls[(i+walls.length-1)%walls.length].t,walls[i].t)<0);
    const at = (wall,t) => ({x:wall.x+t*wall.t.x,y:wall.y+t*wall.t.y});
    const project = (wall,p) => (p.x-wall.x)*wall.t.x+(p.y-wall.y)*wall.t.y;
    const corners=[];
    for(const [i,a] of walls.entries()){
      for(const b of walls.slice(i+1)){
        const d=cross(a.t,b.t);
        if(Math.abs(d)>1e-12) corners.push(at(a,cross({x:b.x-a.x,y:b.y-a.y},b.t)/d));
      }
      for(const v of concave){
        const t=project(a,v), foot=at(a,t);
        const gap=r*r-(foot.x-v.x)**2-(foot.y-v.y)**2;
        if(gap>=-1e-12){
          const h=Math.sqrt(Math.max(0,gap));
          corners.push(at(a,t-h),at(a,t+h));
        }
      }
    }
    for(const [i,a] of concave.entries()) for(const b of concave.slice(i+1)){
      const dx=b.x-a.x, dy=b.y-a.y, d=Math.hypot(dx,dy);
      if(d>2*r) continue;
      const h=Math.sqrt(Math.max(0,r*r-d*d/4))/d, x=(a.x+b.x)/2, y=(a.y+b.y)/2;
      corners.push({x:x-h*dy,y:y+h*dx},{x:x+h*dy,y:y-h*dx});
    }
    return {corners, projections(p){
      const result=walls.map(w=>at(w,project(w,p)));
      for(const v of concave){
        const dx=p.x-v.x,dy=p.y-v.y,d=Math.hypot(dx,dy);
        if(d>0) result.push({x:v.x+r*dx/d,y:v.y+r*dy/d});
      }
      return result;
    }};
  }
  // Legacy fixed equipment may already be next to an unchanged wall. Only a
  // new wall cutting into the old room within its clearance disk adds a constraint.
  function wallEncroaches(previous,outline,p,extent) {
    const samples=[], r=DEVICE_WALL_CLEARANCE;
    for(const [i,a] of outline.entries()){
      const b=outline[(i+1)%outline.length],length=Math.hypot(b.x-a.x,b.y-a.y);
      const tx=(b.x-a.x)/length, ty=(b.y-a.y)/length;
      const along=(p.x-a.x)*tx+(p.y-a.y)*ty, across=(p.y-a.y)*tx-(p.x-a.x)*ty;
      let lo=0,hi=length;
      if(extent) {
        // Clip the wall to the full symbol envelope. Only a new wall entering
        // the former room can move a fixed installation during this edit.
        for(const [axis,t,half] of [['x',tx,extent.x],['y',ty,extent.y]]) {
          if(Math.abs(t)<1e-12) {if(Math.abs(a[axis]-p[axis])>=half) hi=-1;}
          else {
            const t0=(p[axis]-half-a[axis])/t,t1=(p[axis]+half-a[axis])/t;
            lo=Math.max(lo,Math.min(t0,t1));hi=Math.min(hi,Math.max(t0,t1));
          }
        }
      } else {
        if(Math.abs(across)>=r) continue;
        const span=Math.sqrt(r*r-across*across);
        lo=Math.max(lo,along-span);hi=Math.min(hi,along+span);
      }
      if(hi<=lo) continue;
      // Between consecutive old wall crossings an open interval stays entirely
      // indoors, outdoors, or on the old boundary. Extending old wall lines merely
      // adds extra intervals and also handles a concave outline.
      const cuts=[lo,hi];
      for(const [j,c] of previous.outline.entries()){
        const d=previous.outline[(j+1)%previous.outline.length],dx=d.x-c.x,dy=d.y-c.y;
        const determinant=tx*dy-ty*dx;
        if(Math.abs(determinant)<1e-12) continue;
        const t=((c.x-a.x)*dy-(c.y-a.y)*dx)/determinant;
        if(t>lo && t<hi) cuts.push(t);
      }
      cuts.sort((u,v)=>u-v);
      for(let k=1;k<cuts.length;k++){
        const t=(cuts[k]+cuts[k-1])/2;
        samples.push({x:a.x+t*tx,y:a.y+t*ty});
      }
    }
    // RoomGeometry's boundary tolerance is 1e-8 m. Exclude samples on the
    // original wall from the strictly interior portions of the new walls.
    return Geometry.placementIssues(previous,samples,{wallClearance:2e-8}).some(issue=>!issue);
  }
  function fixedICConflict(cause) {
    const error=new Error('保留的 IC 原安裝點'+cause+'。請允許移動 IC，或調整輪廓或燈位。');
    error.code='fixed-ic-conflict';
    throw error;
  }
  function moveDevicesInside(before,state,room,keepICPosition) {
    const outline=Geometry.vertices(room);
    const previous={width:before.room.width,depth:before.room.depth,outline:Geometry.vertices(before.room)};
    if(JSON.stringify(outline)===JSON.stringify(previous.outline)) return [];
    const devices=[
      {id:'ic',name:'IC',point:state.ic,original:before.ic},
      {id:'box',name:'接線盒',point:state.box,original:before.box},
      ...state.junctions.map(j=>({id:j.id,name:j.name,point:j,original:before.junctions.find(v=>v.id===j.id)}))
    ];
    // Lamp-only exclusions (such as a beam) are not additional walls. Batch the
    // polygon checks so each set of candidates validates the room outline once.
    const footprint={width:room.width,depth:room.depth,outline};
    const issues=points=>Geometry.placementIssues(footprint,points,{wallClearance:DEVICE_WALL_CLEARANCE});
    const invalid=issues(devices.map(d=>d.point)).map((issue,i)=>{
      const {point,original}=devices[i];
      if(issue?.code!=='wall-clearance' || !original || point.x!==original.x || point.y!==original.y) return issue;
      return !Geometry.contains(previous,original) || wallEncroaches(previous,outline,point) ? issue : null;
    });
    if(!invalid.some(Boolean)) return [];
    const valid=points=>{
      const problems=issues(points);
      return points.filter((p,index)=>!problems[index]);
    };
    const {corners,projections}=deviceClearanceCandidates(outline);
    const boundary=valid(corners);
    const moved=[];
    for(const [index,d] of devices.entries()){
      if(!invalid[index]) continue;
      if(d.id==='ic' && keepICPosition) fixedICConflict('與新輪廓衝突');
      const p=d.point;
      const candidates=boundary.concat(valid(projections(p)));
      requireValue(candidates.length,'此房間輪廓無法讓'+d.name+'離牆至少 0.1 m；請調整房間輪廓。');
      const distance=q=>Math.hypot(q.x-p.x,q.y-p.y);
      const to=candidates.reduce((best,q)=>distance(q)<distance(best)?q:best);
      const origin=d.original || p;
      moved.push({id:d.id,name:d.name,from:{x:origin.x,y:origin.y},to:{...to}});
      Object.assign(p,to);
    }
    return moved;
  }
  // Nominal plan-symbol extents in metres use the same drafting scale as the
  // floor plan. They do not describe a manufacturer's physical housing size.
  // Saving a changed ceiling never depends on the screen, zoom or label length.
  const PLAN_UNIT_METRES=.0145;
  function adjustedEquipment(before,state,room,moved,change) {
    const outline=Geometry.vertices(room),old={...before.room,outline:Geometry.vertices(before.room)};
    const roomChanged=JSON.stringify(old.outline)!==JSON.stringify(outline);
    const fixturesChanged=state.lamps.length!==before.lamps.length || state.lamps.some((lamp,i)=>lamp.x!==before.lamps[i].x||lamp.y!==before.lamps[i].y);
    if(!roomChanged && !fixturesChanged)return;
    const dimensions={ic:{x:51+8.6,y:18+8.6},box:{x:state.box.hasLive?44:36,y:27}};
    // Reserve the fixed-size symbol on both the portrait and wide whole-room plans.
    // Full-room overview has a 0.6 m margin on each side.
    const icUnit=Math.max(PLAN_UNIT_METRES,.814*(room.width+1.2)/374,1.831*(room.depth+1.2)/600);
    const extent=(key,factor=1)=>{const unit=key==='ic'?icUnit:PLAN_UNIT_METRES;
      return {x:dimensions[key].x*unit*factor,y:dimensions[key].y*unit*factor};};
    const rect=(center,e)=>({x:center.x-e.x,y:center.y-e.y,width:2*e.x,height:2*e.y});
    // Use the individual outlines of the metal body, the lamp trim and
    // the contacts. The clear corners between the contacts are usable space.
    const square=(p,x,y,rx,ry)=>({x:p.x+x-rx,y:p.y+y-ry,width:2*rx,height:2*ry});
    const lampUnit=Math.max(PLAN_UNIT_METRES,.72*(room.width+1.2)/374)*Math.min(1,Math.sqrt(room.width*room.depth/(3*Math.max(1,state.lamps.length))));
    const fixtureParts=p=>[square(p,0,0,15*lampUnit,15*lampUnit),
      square(p,0,0,27*lampUnit,1.6*lampUnit),
      ...[-27,27].map(x=>square(p,x*lampUnit,0,6.5*lampUnit,6.5*lampUnit))];
    const fixtures=state.lamps.flatMap(fixtureParts);
    const origin={x:0,y:0};
    const icParts=[square(origin,0,0,51*icUnit,25*icUnit),
      ...[[-51,-12],[51,-12],[-32,18],[-6,18],[15,18],[37,18]].map(([x,y])=>square(origin,x*icUnit,y*icUnit,8.6*icUnit,8.6*icUnit))];
    for(const key of ['box','ic']) {
      const center=state[key],e=extent(key),margin=DEVICE_WALL_CLEARANCE;
      const other=key==='ic'?'box':'ic';
      const obstacles=[...fixtures,rect(state[other],extent(other)),...state.junctions.map(p=>rect(p,{x:.15,y:.15}))];
      const region=(obstacle,part)=>({left:obstacle.x-part.x-part.width-.04,right:obstacle.x+obstacle.width-part.x+.04,
        top:obstacle.y-part.y-part.height-.04,bottom:obstacle.y+obstacle.height-part.y+.04});
      const inside=(p,r)=>p.x>r.left+1e-8&&p.x<r.right-1e-8&&p.y>r.top+1e-8&&p.y<r.bottom-1e-8;
      const hitsLamp=key==='ic' && fixtures.some(obstacle=>icParts.some(part=>inside(center,region(obstacle,part))));
      const affectedWall=roomChanged && wallEncroaches(old,outline,center,{x:e.x+margin,y:e.y+margin});
      if(!hitsLamp && !affectedWall)continue;
      if(key==='ic' && change.keepICPosition===true) fixedICConflict(hitsLamp?'與燈位衝突':'與新輪廓衝突');
      let best=null,rank=Infinity;
      for(const f of (key==='ic'?[1]:[1,.90,.84])) {
        const half=extent(key,f),hx=half.x+margin,hy=half.y+margin;
        const lines=[];
        function line(x,y,c) {
          if(!lines.some(l=>Math.abs(x-l.x)+Math.abs(y-l.y)+Math.abs(c-l.c)<1e-8))lines.push({x,y,c});
        }
        const area=outline.reduce((sum,a,i)=>{const b=outline[(i+1)%outline.length];return sum+a.x*b.y-b.x*a.y;},0);
        for(const [i,a] of outline.entries()){
          const b=outline[(i+1)%outline.length],prev=outline[(i+outline.length-1)%outline.length];
          const dx=b.x-a.x,dy=b.y-a.y,len=Math.hypot(dx,dy),nx=-Math.sign(area)*dy/len,ny=Math.sign(area)*dx/len;
          line(nx,ny,nx*a.x+ny*a.y+Math.abs(nx)*hx+Math.abs(ny)*hy);
          if(Math.sign(area)*((a.x-prev.x)*dy-(a.y-prev.y)*dx)<0)for(const sign of [-1,1]){
            line(1,0,a.x+sign*hx);line(0,1,a.y+sign*hy);
          }
        }
        const parts=key==='ic'?icParts:[rect(origin,half)];
        const blocked=obstacles.flatMap(o=>parts.map(part=>region(o,part)));
        function consider(x,y) {
          const cost=Math.hypot(x-center.x,y-center.y)+(1-f)*1.6;
          if(cost>=rank-1e-8 || x<hx-1e-8 || y<hy-1e-8 || x>room.width-hx+1e-8 || y>room.depth-hy+1e-8)return;
          const p={x,y};
          if(blocked.some(r=>inside(p,r)))return;
          const corners=[{x:x-hx,y:y-hy},{x:x+hx,y:y-hy},{x:x+hx,y:y+hy},{x:x-hx,y:y+hy}];
          if(corners.every((c,i)=>Geometry.polygonContainsSegment(outline,c,corners[(i+1)%4]))){best=p;rank=cost;}
        }
        // The nearest feasible point lies on a wall offset, an obstacle edge,
        // or their intersection. Sweep the unions of blocked vertical intervals
        // instead of materialising the Cartesian product of every contact edge.
        const xs=new Set([center.x]),ys=new Set([center.y]);
        for(const r of blocked){xs.add(r.left);xs.add(r.right);ys.add(r.top);ys.add(r.bottom);}
        for(const [i,l] of lines.entries()){
          const d=l.c-l.x*center.x-l.y*center.y;
          consider(center.x+d*l.x,center.y+d*l.y);
          if(Math.abs(l.y)>1e-8)for(const x of xs)consider(x,(l.c-l.x*x)/l.y);
          if(Math.abs(l.x)>1e-8)for(const y of ys)consider((l.c-l.y*y)/l.x,y);
          for(const m of lines.slice(i+1)){
            const det=l.x*m.y-l.y*m.x;
            if(Math.abs(det)>1e-8)consider((l.c*m.y-l.y*m.c)/det,(l.x*m.c-l.c*m.x)/det);
          }
        }
        const sorted=blocked.slice().sort((a,b)=>a.top-b.top);
        for(const x of [...xs].sort((a,b)=>Math.abs(a-center.x)-Math.abs(b-center.x))){
          if(Math.abs(x-center.x)>=rank || x<hx-1e-8 || x>room.width-hx+1e-8)continue;
          consider(x,center.y);
          let end=-Infinity;
          for(const r of sorted){
            if(x<=r.left+1e-8 || x>=r.right-1e-8)continue;
            if(r.top>=end-1e-8){
              if(Number.isFinite(end))consider(x,end);
              consider(x,r.top);
            }
            end=Math.max(end,r.bottom);
          }
          if(Number.isFinite(end))consider(x,end);
        }
      }
      // In a newly arranged grid the controller can have no free corridor. Only
      // lamps already being laid out can yield; untouched and retained mounts are fixed.
      if (!best && key === 'ic' && change.automaticPlacement === true && change.points) {
        const retained = new Set(change.retainedLampIds || []);
        const movable = state.lamps.map((lamp,i) => !retained.has(lamp.id) && (!before.lamps[i] ||
          lamp.x !== before.lamps[i].x || lamp.y !== before.lamps[i].y));
        const hx=e.x+margin, hy=e.y+margin;
        const fixed=obstacles.slice(fixtures.length).flatMap(o=>icParts.map(part=>region(o,part)));
        const axis = (axis,lo,hi) => {
          const values=[...new Set(state.lamps.map(p=>p[axis]))].sort((a,b)=>a-b);
          const gaps=values.slice(1).map((v,i)=>(v+values[i])/2);
          return [...new Set([center[axis],lo,hi,...gaps].filter(v=>v>=lo && v<=hi))];
        };
        const lampShape=fixtureParts(origin);
        let score=Infinity, selected;
        for (const x of axis('x',hx,room.width-hx)) for (const y of axis('y',hy,room.depth-hy)) {
          const mount={x,y};
          if (fixed.some(r=>inside(mount,r)))continue;
          const corners=[{x:x-hx,y:y-hy},{x:x+hx,y:y-hy},{x:x+hx,y:y+hy},{x:x-hx,y:y+hy}];
          if (!corners.every((v,i)=>Geometry.polygonContainsSegment(outline,v,corners[(i+1)%4])))continue;
          const zones=icParts.flatMap(part=>lampShape.map(l=>region({...part,x:part.x+x,y:part.y+y},l)));
          const points=state.lamps.map(p=>({x:p.x,y:p.y}));
          let excursion=0,ok=true;
          for (const [i,p] of points.entries()) {
            if (!zones.some(r=>inside(p,r)))continue;
            if (!movable[i]) {ok=false;break;}
            const free=zones.flatMap(r=>[{x:r.left,y:p.y},{x:r.right,y:p.y},{x:p.x,y:r.top},{x:p.x,y:r.bottom}])
              .filter(q=>!zones.some(r=>inside(q,r))).sort((a,b)=>Math.hypot(a.x-p.x,a.y-p.y)-Math.hypot(b.x-p.x,b.y-p.y));
            const q=free.find(q=>{
              points[i]=q;
              return !Geometry.placementIssues(room,points,change.placement || before.placement || {})[i];
            });
            if (!q) {ok=false;break;}
            points[i]=q;excursion+=Math.hypot(q.x-p.x,q.y-p.y);
          }
          if (!ok || excursion>score || (excursion===score && Math.hypot(x-center.x,y-center.y)>=rank))continue;
          if(Geometry.placementIssues(room,points,change.placement || before.placement || {}).some((bad,i)=>bad&&movable[i]))continue;
          best=mount;selected=points;score=excursion;rank=Math.hypot(x-center.x,y-center.y);
        }
        if (selected) state.lamps.forEach((lamp,i)=>Object.assign(lamp,selected[i]));
      }
      // Very narrow existing rooms can only accommodate the mount; retain the
      // verified mount; the diagram keeps its full symbol and shows any true overlap.
      if(!best || Math.hypot(best.x-center.x,best.y-center.y)<1e-8)continue;
      const entry=moved.find(m=>m.id===key);
      if(entry)entry.to=best;
      else moved.push({id:key,name:key==='ic'?'IC':'接線盒',reason:affectedWall?'wall':'fixture',from:{x:before[key].x,y:before[key].y},to:best});
      Object.assign(center,best);
    }
  }
  // Geometry changes are committed atomically with lamp positions. Electrical
  // identities and surviving branches are retained by the existing resize path.
  function updateGeometry(state, change) {
    const before = sanitize(state), room = Geometry.sanitizeRoom(change.room || before.room);
    requireValue(change.resizeMode === undefined || ['preserve', 'scale'].includes(change.resizeMode), '請選保留現場座標或縮放元件與路徑。');
    const keepIC=change.keepICPosition===true;
    if(keepIC && (before.ic.x>room.width || before.ic.y>room.depth)) fixedICConflict('超出新輪廓');
    let working = before;
    if (change.resizeMode === 'scale' && (room.width !== before.room.width || room.depth !== before.room.depth)) {
      const sx = room.width / before.room.width, sy = room.depth / before.room.depth;
      const scalePoint = value => ({ ...value, x: Math.min(room.width, value.x * sx), y: Math.min(room.depth, value.y * sy) });
      working = { ...before, room, box: scalePoint(before.box), ic: keepIC?{...before.ic}:scalePoint(before.ic), lamps: before.lamps.map(scalePoint), junctions: before.junctions.map(scalePoint),
        wires: before.wires.map(wire => ({ ...wire, bends: wire.bends.map(scalePoint) })), layoutType: 'custom' };
    }
    let report = { state: working, removedLampIds: [], reconnectedWireIds: [], affectedLampIds: [], warnings: [] };
    if (change.points !== undefined) {
      requireValue(Array.isArray(change.points) && integer(change.points.length, 1, LIMITS.maxLamps), '排燈結果須為 1 至 48 組。');
      requireValue(change.points.length >= before.lamps.length || change.allowRemove === true, '請先確認移除多出的燈具，再套用排燈。');
      const settings = change.placement ? Geometry.sanitizePlan(change.placement) : before.placement || {};
      const points = change.points.map((value, index) => point(value, room, '第 ' + (index + 1) + ' 個燈位'));
      const issues = Geometry.placementIssues(room, points, settings);
      const retained = new Set(change.retainedLampIds || []);
      points.forEach((checked, index) => {
        const issue = issues[index];
        const previous=working.lamps[index];
        const kept=previous && retained.has(previous.id) && previous.x===checked.x && previous.y===checked.y;
        requireValue(!issue || kept, '第 ' + (index + 1) + ' 個燈位：' + (issue ? issue.message : ''));
        requireValue(!points.slice(0, index).some(other => Math.hypot(other.x - checked.x, other.y - checked.y) < Geometry.MIN_LAMP_SPACING), '燈位不能完全重疊。');
      });
      // Exact points have already passed validation against the new room. The
      // temporary count change must not search for positions in the old room.
      report = resizeLampCount({ ...working, layoutType: 'custom' }, points.length, { preserveConnections: true, positionNewLamps: false });
      report.state.lamps.forEach((lamp, index) => Object.assign(lamp, points[index]));
      report.state.layoutType = 'custom';
      if (change.placement) report.state.placement = settings;
    }
    report.movedDevices = moveDevicesInside(before,report.state,room,keepIC);
    adjustedEquipment(before,report.state,room,report.movedDevices,change);
    report.state.room = room;
    report.state = sanitize(report.state);
    const locationIssues = lampPlacementIssues(report.state);
    report.placementWarnings = locationIssues.flatMap((issue, index) => issue ? [LampNumbers.label(report.state.lamps[index]) + '：' + issue.message] : []);
    return report;
  }
  function moveIC(state, position) { return update(state, next => { next.ic = { ...position }; }); }
  function setLayout(state, type) { return update(state, next => { requireValue(LAYOUT_TYPES.includes(type), '布局類型不正確。'); next.layoutType = type; arrange(next); }); }
  function setLampCount(state, count) { return updateLampCount(state, count); }
  function updateLampCount(state, count, positionNewLamps = true) {
    return update(state, next => {
      requireValue(integer(count, 0, 48), '燈具須為 0 至 48 組。');
      const removed = new Set(next.lamps.slice(count).flatMap(lamp => ['lamp:' + lamp.id + ':a', 'lamp:' + lamp.id + ':b']));
      next.lamps = next.lamps.slice(0, count);
      next.wires = next.wires.filter(wire => !removed.has(wire.from) && !removed.has(wire.to));
      const originalCount = next.lamps.length, custom = next.layoutType === 'custom' && positionNewLamps;
      const suggested = custom ? additionalLampPositions(next, count - originalCount) : positions(next.room, count, 'double');
      while (next.lamps.length < count) {
        while (next.lamps.some(lamp => lamp.id === 'g' + next.nextLampId)) next.nextLampId++;
        const sequence = next.nextLampId++;
        const number = LampNumbers.allocate(next);
        next.lamps.push({ id: 'g' + sequence, number, name:'燈具 ' + number, ...suggested[custom ? next.lamps.length - originalCount : next.lamps.length], watts: null });
      }
      arrange(next);
    });
  }
  function resizeLampCount(state, count, options = {}) {
    requireValue(integer(count, 0, LIMITS.maxLamps), '燈具須為 0 至 48 組。');
    const before = sanitize(state), reconnected = new Set();
    const removedLampIds = before.lamps.slice(count).map(lamp => lamp.id);
    let next = before;
    if (options.preserveConnections === true) {
      // Detach while the old terminals and coordinates still exist. A shared
      // tap survives at that position; no upstream segment is copied per path.
      for (const id of removedLampIds) for (const side of ['a', 'b']) {
        const result = S.detach(next, 'lamp:' + id + ':' + side, endpointMap(next), LIMITS);
        next = result.state; result.reconnectedWireIds.forEach(id => reconnected.add(id));
      }
    }
    next = updateLampCount(next, count, options.positionNewLamps !== false);
    const report = { state: next, removedLampIds, reconnectedWireIds: next.wires.filter(wire => reconnected.has(wire.id)).map(wire => wire.id), affectedLampIds: [], warnings: [] };
    if (!removedLampIds.length) return report;
    const oldPorts = endpointMap(before), ports = endpointMap(next);
    const original = conductors(before, oldPorts), remaining = conductors(next, ports);
    const survivingMembers = new Map();
    Object.keys(ports).filter(id => Object.hasOwn(oldPorts, id)).forEach(id => { const key = original.find(id); if (!survivingMembers.has(key)) survivingMembers.set(key, []); survivingMembers.get(key).push(id); });
    const affected = new Set();
    for (const members of survivingMembers.values()) {
      if (new Set(members.map(id => remaining.find(id))).size < 2) continue;
      members.filter(id => id.startsWith('lamp:')).forEach(id => affected.add(id.slice(5, -2)));
    }
    const scenarios = [[0, true], [1, true], [2, true], [0, false]];
    for (const [stage, power] of scenarios) {
      const originalResult = evaluate(before, stage, power), nextResult = evaluate(report.state, stage, power);
      nextResult.lamps.forEach(lamp => { const prior = originalResult.lamps.find(item => item.id === lamp.id); if (prior.status !== lamp.status || prior.isOn !== lamp.isOn) affected.add(lamp.id); });
    }
    report.affectedLampIds = next.lamps.filter(lamp => affected.has(lamp.id)).map(lamp => lamp.id);
    if (report.affectedLampIds.length) report.warnings.push('移除燈具後，仍有 ' + report.affectedLampIds.length + ' 組燈的接法或亮燈結果受影響；未補接原本缺少的線，也未跨接被移除的負載。');
    return report;
  }
  function setLamp(state, id, settings) { return update(state, next => { const lamp = next.lamps.find(item => item.id === id); requireValue(lamp, '找不到燈具。'); if ('name' in settings) lamp.name = settings.name; if ('watts' in settings) lamp.watts = settings.watts; if ('quantity' in settings) lamp.quantity = settings.quantity; }); }
  function overlappingLamp(lamps, id, position) {
    return lamps.find(other => other.id !== id && Math.hypot(other.x - position.x, other.y - position.y) < Geometry.MIN_LAMP_SPACING);
  }
  function lampPlacementIssues(state) {
    const issues = Geometry.placementIssues(state.room, state.lamps, state.placement);
    return state.lamps.map((lamp, index) => {
      const other = overlappingLamp(state.lamps, lamp.id, lamp);
      if (!other) return issues[index];
      const overlap = '燈位中心與「' + LampNumbers.label(other) + '」重疊。';
      return { code: 'lamp-overlap', message: overlap + (issues[index]?.message || '') };
    });
  }
  function moveLamp(state, id, position) {
    return update(state, next => {
      requireValue(next.layoutType === 'custom', '請先切換自訂燈位，才能拖曳燈具。');
      const lamp = next.lamps.find(item => item.id === id);
      requireValue(lamp, '找不到燈具。');
      const target = point(position, next.room, lamp.name);
      const other = overlappingLamp(next.lamps, id, target);
      if (other) throw new TypeError('燈位中心與「' + LampNumbers.label(other) + '」重疊，請移到另一個位置。');
      Object.assign(lamp, target);
    });
  }
  function removeLamp(state, id) {
    return update(state, next => {

      requireValue(next.lamps.some(item => item.id === id), '找不到燈具。');
      next.lamps = next.lamps.filter(item => item.id !== id);
      next.wires = next.wires.filter(wire => ![wire.from, wire.to].some(end => end === 'lamp:' + id + ':a' || end === 'lamp:' + id + ':b'));
      // Removing one location is different from choosing a new template:
      // keep every surviving position and manual route exactly where it was.
      next.layoutType = 'custom';
    });
  }
  function addJunction(state, position, label) { return update(state, next => { requireValue(next.junctions.length < 12, '分線接點最多 12 個。'); while (next.junctions.some(item => item.id === 'j' + next.nextJunctionId)) next.nextJunctionId++; const n = next.nextJunctionId++; next.junctions.push({ id: 'j' + n, name: label || '分線點 ' + n, ...(position ? { x: position.x, y: position.y } : { x: next.room.width / 2, y: next.room.depth * 0.35 }) }); }); }
  function setJunction(state, id, settings) { return update(state, next => { const item = next.junctions.find(junction => junction.id === id); requireValue(item, '找不到分線接點。'); if ('name' in settings) item.name = settings.name; }); }
  function moveJunction(state, id, position) { return update(state, next => { const item = next.junctions.find(junction => junction.id === id); requireValue(item, '找不到分線接點。'); Object.assign(item, { x: position.x, y: position.y }); }); }
  function removeJunction(state, id) { return update(state, next => { requireValue(next.junctions.some(item => item.id === id), '找不到分線接點。'); next.junctions = next.junctions.filter(item => item.id !== id); next.wires = next.wires.filter(wire => wire.from !== 'junction:' + id && wire.to !== 'junction:' + id); }); }
  function connect(state, from, to, bends = []) { return update(state, next => { while (next.wires.some(wire => wire.id === 'w' + next.nextWireId)) next.nextWireId++; next.wires.push({ id: 'w' + next.nextWireId++, from, to, bends: bends.map(bend => ({ ...bend })) }); }); }
  function disconnect(state, id) { return update(state, next => { requireValue(next.wires.some(wire => wire.id === id), '找不到接線。'); next.wires = next.wires.filter(wire => wire.id !== id); }); }
  function setWireBends(state, id, bends) { return update(state, next => { const wire = next.wires.find(item => item.id === id); requireValue(wire, '找不到接線。'); wire.bends = bends.map(bend => ({ ...bend })); wire.routeOrigin = 'manual'; }); }
  function pointsFor(ports, wire) { return S.points(ports, wire); }
  function wirePoints(state, wireOrId) { const clean = sanitize(state), id = typeof wireOrId === 'string' ? wireOrId : wireOrId.id, wire = clean.wires.find(item => item.id === id); requireValue(wire, '找不到接線。'); return pointsFor(endpointMap(clean), wire); }
  function lengthOf(points) { return points.slice(1).reduce((total, p, index) => total + Math.hypot(p.x - points[index].x, p.y - points[index].y), 0); }
  function wireLength(state, wireOrId) { return lengthOf(wirePoints(state, wireOrId)); }

  function topology(state, ports) {
    const { find, join, attached } = conductors(state, ports);
    // Remember the physical load side before closing the ideal switch merges L and L′.
    const switchedRoot = find('box:control');
    const switchSide = new Set(Object.keys(ports).filter(id => find(id) === switchedRoot));
    const wallSwitchBypassed = switchSide.has('box:live');
    if (ports['box:live'] && state.powerOn) join('box:live', 'box:control');
    const components = [], byRoot = new Map(), byPort = {};
    for (const id of Object.keys(ports)) { const root = find(id); if (!byRoot.has(root)) { const component = { members: [], anchors: [], edges: [] }; byRoot.set(root, component); components.push(component); } const component = byRoot.get(root); component.members.push(id); byPort[id] = component; }
    for (const component of components) { component.anchors = ANCHORS.filter(id => component.members.includes(id)); component.nodeId = component.anchors[0] || [...component.members].sort()[0]; }
    const loads = state.lamps.map(lamp => { const a = byPort['lamp:' + lamp.id + ':a'], b = byPort['lamp:' + lamp.id + ':b']; if (a !== b) { a.edges.push(b); b.edges.push(a); } return { lamp, a, b }; });
    return { components, byPort, attached, loads, wallSwitchBypassed, switchSide };
  }
  function coupling(topology, energized) {
    const possible = new Set(), affected = new Set(), complex = new Set(), visited = new Set();
    const liveOutputPairs = new Set();
    const traversable = node => !node.isNeutral;
    for (const start of topology.components.filter(traversable)) {
      if (visited.has(start)) continue;
      const queue = [start]; visited.add(start);
      for (let i = 0; i < queue.length; i++) for (const neighbor of queue[i].edges) if (traversable(neighbor) && !visited.has(neighbor)) { visited.add(neighbor); queue.push(neighbor); }
      const outputs = queue.flatMap(node => node.anchors.filter(id => OUTPUTS.includes(id)));
      // A load between one enabled output and the same supply line sees 0 V.
      // Include only two distinct, known nets. Other outputs, floating junctions
      // or tied source terminals still require the conservative coupling result.
      if (queue.length === 2 && outputs.length === 1 && energized.includes(outputs[0]) &&
        queue.some(node => node.anchors.length === 1 && node.anchors[0] === outputs[0]) &&
        queue.some(node => node.anchors.length && node.anchors.every(id =>
          (id === 'box:live' || id === 'box:control') && energized.includes(id)))) {
        liveOutputPairs.add(outputs[0]);
      }
      if (outputs.length > 1 || outputs.length && queue.some(node => node.anchors.includes('box:control') || node.anchors.includes('box:live'))) outputs.forEach(id => affected.add(id));
      if (queue.some(node => node.anchors.some(id => energized.includes(id)))) queue.forEach(node => possible.add(node.nodeId));
    }
    const floatingVisited = new Set();
    for (const start of topology.components.filter(node => !node.anchors.length)) {
      if (floatingVisited.has(start)) continue;
      const queue = [start], boundaries = new Set(); floatingVisited.add(start);
      for (let i = 0; i < queue.length; i++) for (const neighbor of queue[i].edges) {
        if (neighbor.anchors.length) boundaries.add(neighbor.nodeId);
        else if (!floatingVisited.has(neighbor)) { floatingVisited.add(neighbor); queue.push(neighbor); }
      }
      if (boundaries.size > 1) queue.forEach(node => complex.add(node.nodeId));
    }
    return { possible, affected, complex, liveOutputPairs };
  }
  function floatingInputPath(graph, start) {
    const nodes = new Set(), boundaries = new Set(), loads = new Set();
    // Stop at established source nets: a separate lamp sharing L′ or N does
    // not become part of an unknown controller-input path.
    if (start.anchors.length) return { nodes, boundaries, loads };
    const queue = [start]; nodes.add(start);
    for (let i = 0; i < queue.length; i++) for (const neighbor of queue[i].edges) {
      if (neighbor.anchors.length) boundaries.add(neighbor);
      else if (!nodes.has(neighbor)) { nodes.add(neighbor); queue.push(neighbor); }
    }
    for (const load of graph.loads) if (load.a !== load.b && (nodes.has(load.a) || nodes.has(load.b))) loads.add(load.lamp.id);
    return { nodes, boundaries, loads };
  }
  function evaluate(state, stageIndex = state.stageIndex, powerOn = state.powerOn, supply = {}) {
    const upstreamPowered = supply.live !== false, returnAvailable = supply.neutral !== false;
    const clean = sanitize({ ...state, stageIndex, powerOn }), ports = endpointMap(clean), graph = topology(clean, ports), stages = stagesFor(clean);
    const control = graph.byPort['box:control'], upstream = graph.byPort['box:live'], neutral = graph.byPort['box:neutral'], red = graph.byPort['ic:red'], black = graph.byPort['ic:neutral'];
    const energizedDirect = id => upstreamPowered && (id === 'box:live' || id === 'box:control' && (powerOn || upstream === control));
    const energizedNode = node => node.anchors.some(energizedDirect);
    const directOnly = node => node.anchors.length > 0 && node.anchors.every(id => id === 'box:control' || id === 'box:live');
    const isNeutral = node => node.dormantReturn || node.anchors.includes('box:neutral') && node.anchors.every(id => id === 'box:neutral' || id === 'box:control' && !powerOn);
    graph.components.forEach(node => { node.isNeutral = isNeutral(node); });
    const redAttached = graph.attached.has('ic:red'), blackAttached = graph.attached.has('ic:neutral') || graph.attached.has('ic:common');
    let controllerWiring;
    if (red === black) controllerWiring = 'same-node';
    else if (directOnly(red) && black === neutral) controllerWiring = 'ready';
    else if (red === neutral && directOnly(black)) controllerWiring = 'reversed';
    else if (!redAttached || !blackAttached || !red.anchors.length || !black.anchors.length) controllerWiring = 'missing';
    else controllerWiring = 'unknown';
    let controllerPowered = controllerWiring === 'ready' ? energizedNode(red) && returnAvailable : ['missing', 'same-node'].includes(controllerWiring) ? false : null;
    const redPath = floatingInputPath(graph, red), blackPath = floatingInputPath(graph, black);
    const redHasSupply = energizedNode(red) || [...redPath.boundaries].some(energizedNode);
    const inputViaLoad = redHasSupply && (black === neutral || blackPath.boundaries.has(neutral)) && (!directOnly(red) || black !== neutral);
    if (controllerWiring === 'missing' && inputViaLoad) { controllerWiring = 'unknown'; controllerPowered = null; }
    const proposedOutputs = controllerPowered === true ? [...stages[stageIndex]] : [];
    const conductorShorts = [];
    let adjacent;
    for (const source of PHASE_SOURCES) {
      if (graph.byPort[source] !== neutral) continue;
      adjacent ??= wireAdjacency(clean.wires);
      const wires = shortRoute(adjacent,source);
      if (!wires.length) continue;
      const repairs = repairWires(clean,ports,source,adjacent,wires);
      const removed = new Set(repairs.map(w=>w.id));
      const reasonCode=shortReason(source);
      for(const repair of repairs) {
        const path=repairs.length===1?wires:shortRoute(wireAdjacency(clean.wires.filter(w=>w.id===repair.id || !removed.has(w.id))),source);
        conductorShorts.push({source,output:source,reasonCode,wireId:repair.id,from:repair.from,to:repair.to,
          enabled:returnAvailable && (energizedDirect(source) || proposedOutputs.includes(source)),
          route:path.map(w=>w.id),message:LABELS[source]+'接到 N。'+shortCircuitCause(reasonCode)+'。'});
      }
    }
    const outputShorts=conductorShorts.filter(s=>OUTPUTS.includes(s.source));
    const faults = [], faultNodes = new Set();
    for (const node of graph.components) if (node.anchors.length > 1 && !directOnly(node) &&
        (!isNeutral(node) || node === neutral && conductorShorts.length > 0)) {
      const installed=conductorShorts.filter(s=>node.anchors.includes(s.source));
      const active=installed.find(s=>s.enabled), shorted=Boolean(active);
      faults.push({ type: shorted ? 'short-circuit' : 'source-tie', nodeId: node.nodeId, endpoints: [...node.members],
        message:(active || installed[0])?.message || '不同供電或輸出端經導線併接，接法衝突。' });
      // A disabled output tied to N is an installed wiring fault. Until
      // energized it does not remove the return for other powered lamps.
      if (node === neutral && !shorted && node.anchors.every(id =>
          id === 'box:neutral' || OUTPUTS.includes(id) || id === 'box:control' && !powerOn)) {
        node.dormantReturn = true;
        node.isNeutral = true;
      } else faultNodes.add(node.nodeId);
    }
    if (faultNodes.has(red.nodeId) || faultNodes.has(black.nodeId)) { controllerWiring = 'fault'; controllerPowered = null; }
    let activeOutputs = controllerPowered === true ? [...stages[stageIndex]] : [];
    const coupled = coupling(graph, [...ANCHORS.filter(energizedDirect), ...activeOutputs]);
    // A red input directly attached to upstream L is a known live input even
    // with the wall switch open. It does not turn an unattached black return
    // into an unknown supply path. Only a possibly backfed input is uncertain.
    if (controllerWiring === 'missing' && (!directOnly(red) && red !== control && coupled.possible.has(red.nodeId) || black !== neutral && coupled.possible.has(black.nodeId))) { controllerWiring = 'unknown'; controllerPowered = null; }
    if (returnAvailable && controllerWiring === 'ready' && !controllerPowered && coupled.possible.has(red.nodeId)) { controllerWiring = 'unknown'; controllerPowered = null; }
    // A conflicting terminal connection still needs repair. With its branch
    // isolated by protection there is no supply to energize the controller.
    if (supply.isolatedByShortTrip) { controllerPowered = false; activeOutputs = []; }
    const uncertainInputLoads = new Set();
    if (controllerPowered === null) {
      activeOutputs = []; OUTPUTS.forEach(id => coupled.affected.add(id));
      for (const path of [redPath, blackPath]) {
        path.loads.forEach(id => uncertainInputLoads.add(id));
        if (inputViaLoad) path.nodes.forEach(node => coupled.possible.add(node.nodeId));
      }
    }
    const nets = {};
    for (const node of graph.components) {
      let potential = 'unknown', nominalVolts = null, label = '電位未定', detail = '未建立確定電位；懸空不等於 N 或 0 V。';
      const anchor = isNeutral(node) ? 'box:neutral' : node.anchors[0];
      if (faultNodes.has(node.nodeId)) { potential = 'fault'; label = '接線衝突'; detail = faults.find(fault => fault.nodeId === node.nodeId).message; }
      else if (anchor === 'box:neutral' && returnAvailable) { potential = 'neutral'; nominalVolts = 0; label = 'N · 0 V'; detail = '經明確導線連到接線盒 N；不表示接地或沒有負載電流。'; }
      else if (anchor === 'box:neutral') { label = '回線未接通'; detail = '配電盤未建立照明 N 回路，無法指定此節點電位。'; }
      else if (energizedNode(node) || activeOutputs.includes(anchor)) { potential = 'live'; nominalVolts = 110; label = '帶電 · 110 V~'; detail = '相對 N 的標稱交流電位，並非現場量測值。'; }
      else if (coupled.possible.has(node.nodeId)) { potential = anchor ? 'backfeed' : 'possible-live'; label = '可能經負載帶電'; detail = '可經燈具或未知控制器路徑接到帶電來源，沒有燈具及控制器內部模型，不指定電壓。'; }
      else if (OUTPUTS.includes(anchor) && controllerPowered === null) { potential = 'possible-live'; label = '控制器供電未判定'; detail = '輸入接法錯誤或可能經負載回送，不能假定輸出正常啟用或安全無電。'; }
      // Lamp operation depends on a full voltage difference. Earth-referenced
      // potential instead follows the actual pole that feeds each conductor.
      if (supply.neutralLive && anchor === 'box:neutral' && potential !== 'fault') {
        potential = 'live'; nominalVolts = 110; label = 'N 端帶電 · 110 V~';
        detail = '配電盤的負載側 N 接到火線，這個節點帶電。';
      } else if (supply.reversed && potential === 'live') {
        potential = 'neutral'; nominalVolts = 0; label = '接到電源 N · 0 V';
        detail = '負載側極性接反，這個接點經導線接到電源 N。';
      }
      nets[node.nodeId] = { nodeId: node.nodeId, members: [...node.members], sources: [...node.anchors], potential, nominalVolts, label, detail };
    }
    const evaluatedPorts = Object.fromEntries(Object.values(ports).map(port => { const net = nets[graph.byPort[port.id].nodeId]; return [port.id, { ...port, nodeId: net.nodeId, potential: net.potential, nominalVolts: net.nominalVolts, potentialLabel: net.label, detail: net.detail, members: [...net.members] }]; }));
    const lamps = graph.loads.map(({ lamp, a, b }) => {
      let status, isOn = false, reason, reasonCode, voltageAcross = null, source = null;
      const complete = graph.attached.has('lamp:' + lamp.id + ':a') && graph.attached.has('lamp:' + lamp.id + ':b');
      if (faultNodes.has(a.nodeId) || faultNodes.has(b.nodeId)) { status = 'fault'; reasonCode = 'source-conflict'; isOn = null; reason = '燈具接到衝突節點，亮滅無法判定。'; }
      else if (!complete) { status = 'incomplete'; reasonCode = 'terminal-disconnected'; reason = '燈具端點尚未接齊。'; }
      else if (a === b) { status = 'same-node'; reasonCode = 'same-node'; reason = '兩端同一節點，沒有有效差壓。'; voltageAcross = 0; }
      else if (uncertainInputLoads.has(lamp.id)) { status = 'indeterminate'; reasonCode = 'controller-input-path-unknown'; isOn = null; reason = '燈具串在未判定的 IC 輸入路徑；控制器內部可能形成回路，不能保證不亮。'; }
      else if (controllerPowered === true && (coupled.liveOutputPairs.has(a.nodeId) && directOnly(b) ||
        coupled.liveOutputPairs.has(b.nodeId) && directOnly(a))) {
        status = 'off'; reasonCode = 'live-output-to-line'; voltageAcross = 0;
        reason = '這一段的輸出和火線都帶電。兩端同電位，燈具沒有電壓差。';
      }
      else {
        const aN = isNeutral(a), bN = isNeutral(b);
        const other = aN ? b : bN ? a : null;
        if (other && directOnly(other)) {
          const supplyPort = 'lamp:' + lamp.id + (aN ? ':b' : ':a');
          source = !graph.wallSwitchBypassed && graph.switchSide.has(supplyPort) ? 'box:control' : 'box:live';
        } else if (other?.anchors.length === 1) source = other.anchors[0];
        if (source === 'box:control' && nets[other.nodeId].potential === 'backfeed') {
          status = 'indeterminate'; isOn = null; reasonCode = 'switched-live-backfeed';
          reason = '牆壁開關已斷開，但 L′ 可能經其他燈具回送；燈具兩端的電壓與亮滅無法判定。';
        } else if (source === 'box:control' || source === 'box:live') {
          isOn = upstreamPowered && returnAvailable && (source === 'box:live' || powerOn);
          status = isOn ? 'on' : 'off'; reasonCode = isOn ? 'direct-supply-active' : 'wall-switch-open';
          voltageAcross = isOn ? 110 : null;
          if (!isOn) reason = '牆壁開關斷開，控制線未供電。';
          else if (graph.wallSwitchBypassed) reason = 'L 與 L′ 經外接線相連，供電路徑繞過牆壁開關。';
          else if (source === 'box:live') reason = '直接接開關前的 L 與 N，不受牆壁開關與 IC 段位控制。';
          else reason = '直接由控制線 L′ 與 N 供電，不受 IC 段位控制。';
        }
        else if (OUTPUTS.includes(source)) {
          if (controllerPowered === null || coupled.affected.has(source) && !coupled.liveOutputPairs.has(source)) { status = 'indeterminate'; reasonCode = 'controller-output-unknown'; isOn = null; reason = '輸入或跨輸出接法涉及未知內部路徑，亮滅無法判定。'; }
          else if (controllerWiring === 'missing') { status = 'incomplete'; reasonCode = 'controller-input-missing'; reason = missingControllerInputMessage(evaluatedPorts)+'，不能正常供電。'; }
          else if (controllerWiring === 'same-node') { status = 'off'; reasonCode = 'controller-inputs-same-node'; reason = 'IC 紅線與 IC 黑線（COM）接到同一節點，兩端電壓差為 0 V，無法供電給這組燈。'; }
          else {
            isOn = activeOutputs.includes(source);
            status = isOn ? 'on' : 'off'; voltageAcross = isOn ? 110 : null;
            if (isOn) { reasonCode = 'stage-output-active'; reason = '本段輸出啟用，供電回路完整。'; }
            else if (controllerPowered) { reasonCode = 'stage-output-inactive'; reason = 'IC 有供電，本段輸出未啟用。'; }
            else { reasonCode = 'wall-switch-open'; reason = '牆壁開關斷開，IC 未供電。'; }
          }
        } else if (coupled.complex.has(a.nodeId) || coupled.complex.has(b.nodeId) || a.anchors.length && b.anchors.length) { status = 'indeterminate'; reasonCode = 'complex-circuit'; isOn = null; reason = '可能形成串聯或跨輸出回路；未知 LED 負載不推算分壓與亮滅。'; }
        else { status = 'incomplete'; reasonCode = 'incomplete-circuit'; reason = '未形成通往確定電源及 N 的完整回路。'; }
      }
      return { ...lamp, status, isOn, reason, reasonCode, voltageAcross, source, aNodeId: a.nodeId, bNodeId: b.nodeId };
    });
    const wires = clean.wires.map(wire => { const node = nets[graph.byPort[wire.from].nodeId], points = pointsFor(ports, wire); return { ...wire, points, lengthM: lengthOf(points), nodeId: node.nodeId, potential: node.potential, nominalVolts: node.nominalVolts }; });
    const switchedIC = controllerWiring === 'ready' && graph.switchSide.has('ic:red');
    const switchedLamp = lamps.some(lamp => lamp.source === 'box:control' && lamp.isOn !== null &&
      (!supply.lampSupplied || supply.lampSupplied(lamp.id)));
    const guidePath = upstreamPowered && returnAvailable && !graph.wallSwitchBypassed && control !== neutral && !faults.length && (switchedIC || switchedLamp);
    return { powerOn, stageIndex, controllerPowered, controllerWiring, conductorShorts, outputShorts, guidePath, wallSwitchBypassed: graph.wallSwitchBypassed, activeOutputs, ports: evaluatedPorts, nets, lamps, wires, faults,
      litCount: lamps.filter(lamp => lamp.isOn === true).length, indeterminateCount: lamps.filter(lamp => lamp.isOn === null).length,
      incompleteCount: lamps.filter(lamp => lamp.status === 'incomplete').length, totalLengthM: wires.reduce((total, wire) => total + wire.lengthM, 0),
      lengthNote: '依元件中心及平面正交轉折估算；未計垂直落差、接線餘長、管路與施工損耗。' };
  }
  function missingControllerInputMessage(ports) {
    const red=ports['ic:red'].nodeId, black=ports['ic:neutral'].nodeId;
    const missing=[];
    if(red!==ports['box:control'].nodeId && red!==ports['box:live']?.nodeId) missing.push('IC 紅線');
    if(black!==ports['box:neutral'].nodeId) missing.push('IC 黑線（COM）');
    return (missing.join('、') || 'IC 輸入')+'尚未接通';
  }
  function stageSummary(state) { return stagesFor(state).map((_, index) => evaluate(state, index, true)); }
  function wiredLampIds(state) {
    const ids = new Set();
    for (const { from, to } of state.wires) {
      if (from.startsWith('lamp:')) ids.add(from.slice(5, -2));
      if (to.startsWith('lamp:')) ids.add(to.slice(5, -2));
    }
    return ids;
  }
  function hasLampWiring(state) { return wiredLampIds(state).size > 0; }
  function demoState() {
    let state = defaultState();
    state = connect(connect(state, 'box:control', 'ic:red'), 'box:neutral', 'ic:neutral');
    const colors = ['ic:blue', 'ic:yellow', 'ic:white'];
    for (let i = 0; i < state.lamps.length; i++) { const id = state.lamps[i].id; state = connect(connect(state, colors[i % 3], 'lamp:' + id + ':a'), 'box:neutral', 'lamp:' + id + ':b'); }
    return state;
  }
  return Object.freeze({ PLAN_UNIT_METRES, LIMITS, OUTPUTS, STAGES, PROFILE, CAPACITY, profileFor, stagesFor, LAYOUT_TYPES, defaultState, demoState, sanitize, endpoints, setSite, updateGeometry, moveIC, setLayout, suggestLampPositions, setLampCount, resizeLampCount, setLamp, lampPlacementIssues, moveLamp, removeLamp, addJunction, setJunction, moveJunction, removeJunction, connect, connectReviewed, reviewConnection, shortConnection, shortConnectionCheck, shortCircuitCause, dormantShortMessage, constructionWireSchedule, missingControllerInputMessage, hasConductorTie, wouldShortOutput, hasOutputNeutralTie, disconnect, setWireBends, wirePoints, wireLength, wiredLampIds, hasLampWiring, evaluate, stageSummary });
});
