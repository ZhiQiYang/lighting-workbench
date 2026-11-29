(function (root, factory) {
  'use strict';
  const api = typeof module === 'object' && module.exports
    ? factory(require('../layout/layout-model.js'), require('../simulator/graph-model.js'), require('./wire-splice.js'), require('../space/model.js'), require('../panel/model.js'), require('./lamp-numbers.js'))
    : factory(root.LayoutModel, root.GraphModel, root.WireSplice, root.SpaceModel, root.PanelModel, root.LampNumbers);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.LightingProject = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (L, G, Splice, Space, Panel, LampNumbers) {
  'use strict';
  const FORMAT = 'ws5003-lighting-project';
  const SCHEMA_VERSION = 7;
  const RCD_PROTECTION_REVISION = 1;
  const STORAGE = 'ws5003-lighting-project-v7';
  const PROJECT_STORAGE_PREFIX = STORAGE + ':project:';
  // Older clients drop room or panel information on save. Migrate newest
  // format first and leave the original archives available to those clients.
  const LEGACY_VERSIONS = [6, 5, 4, 3, 2];
  const SOURCE_PORT = Object.freeze({ white: 'ic:white', blue: 'ic:blue', yellow: 'ic:yellow', neutral: 'box:neutral', live: 'box:live', switchedLive: 'box:control' });
  const PORT_SOURCE = Object.fromEntries(Object.entries(SOURCE_PORT).map(([a, b]) => [b, a]));
  const immutableHistories = new WeakMap();
  const jsonCopy = value => value===undefined ? undefined : JSON.parse(JSON.stringify(value));
  function clone(value) {
    if (value?.format===FORMAT && immutableHistories.has(value.history)) {
      const {history,...fields}=value;
      return {...jsonCopy(fields),history:immutableHistories.get(history)};
    }
    return jsonCopy(value);
  }
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const own = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
  const id = () => 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  function requireValue(value, text) { if (!value) throw new TypeError(text); }
  function neutralColor(value) {
    requireValue(value === 'white' || value === 'black', 'N 線色須選擇白色或黑色。');
    return value;
  }
  function setNeutralColor(project, value) {
    return sanitize({...project,nColor:neutralColor(value)});
  }
  // This is an explicit simulation policy, not a measured WS-5003 timing spec.
  function switchingSettings(raw = {}) {
    requireValue(raw && typeof raw === 'object' && !Array.isArray(raw), '換段模擬設定格式不正確。');
    const windowMs = raw.windowMs === undefined ? 3000 : raw.windowMs;
    const longOff = raw.longOff === undefined ? 'reset' : raw.longOff;
    requireValue(Number.isFinite(windowMs) && windowMs >= 100 && windowMs <= 60000, '關開換段時間須為 0.1 至 60 秒。');
    requireValue(['reset', 'retain'].includes(longOff), '超時後請選擇回第 1 段或保留原段。');
    return { windowMs, longOff };
  }
  function wiringSignature(layout) {
    // Position, drawn bends, wire IDs and colors do not change the circuit.
    const pairs = layout.wires.map(wire => [wire.from, wire.to].sort().join('|')).sort();
    return JSON.stringify([L.profileFor(layout).id, Boolean(layout.box.hasLive), pairs]);
  }
  function pendingPowerCycle(raw, layout) {
    if (raw == null) return null;
    requireValue(raw && typeof raw === 'object' && !Array.isArray(raw), '關開換段紀錄格式不正確。');
    requireValue(Number.isFinite(raw.offAt) && raw.offAt >= 0, '斷電時間紀錄不正確。');
    requireValue(Number.isInteger(raw.stageIndex) && raw.stageIndex >= 0 && raw.stageIndex < L.stagesFor(layout).length, '斷電前段位不正確。');
    requireValue(typeof raw.signature === 'string' && raw.signature.length <= 100000, '斷電前接線紀錄不正確。');
    // Rewiring or direct stage preview is a new experiment, not a continuation
    // of the interruption that originally armed the cycle.
    if (layout.powerOn || raw.stageIndex !== layout.stageIndex || raw.signature !== wiringSignature(layout)) return null;
    return { offAt: raw.offAt, stageIndex: raw.stageIndex, signature: raw.signature };
  }
  function materials(raw = {}) {
    const result = { endAllowanceM: raw.endAllowanceM === undefined ? 0.15 : raw.endAllowanceM, lampDropM: raw.lampDropM === undefined ? 0 : raw.lampDropM, endpointDropsM: {} };
    for (const key of ['endAllowanceM', 'lampDropM']) requireValue(Number.isFinite(result[key]) && result[key] >= 0 && result[key] <= 100, '預留與落差須為 0 至 100 公尺。');
    if (raw.endpointDropsM) for (const [key, value] of Object.entries(raw.endpointDropsM)) {
      requireValue(Number.isFinite(value) && value >= 0 && value <= 100, '各端點落差須為 0 至 100 公尺。');
      result.endpointDropsM[key] = value;
    }
    return result;
  }
  // Goal intent travels with a project, separately from its applied circuit.
  // Retain inactive/profile and removed-lamp checkpoints; never infer wires
  // from this metadata during import, projection, history replay or evaluation.
  function planningDraft(raw) {
    if (raw == null) return null;
    const object = value => value && typeof value === 'object' && !Array.isArray(value);
    const safeId = value => typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,47}$/.test(value) && !['__proto__', 'constructor', 'prototype'].includes(value);
    function stages(values) {
      requireValue(Array.isArray(values) && values.length > 0 && values.length <= 16 && values.every(value => typeof value === 'boolean'), '目標草稿的段位須為亮／滅設定。');
      return [...values];
    }
    function stageMap(value) {
      requireValue(object(value) && Object.keys(value).length <= 96, '目標草稿的燈具資料格式不正確。');
      return Object.fromEntries(Object.entries(value).map(([id, values]) => {
        requireValue(safeId(id), '目標草稿的燈具識別碼不正確。');
        return [id, stages(values)];
      }));
    }
    function draft(value) {
      if (value == null) return null;
      requireValue(object(value), '目標草稿格式不正確。');
      requireValue(typeof value.projectKey === 'string' && /^[A-Za-z0-9_-]{1,100}:[A-Za-z0-9_-]{0,100}$/.test(value.projectKey), '目標草稿的專案識別碼不正確。');
      requireValue(typeof value.profileId === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(value.profileId), '目標草稿的型號不正確。');
      const targets = stageMap(value.targets), initialTargets = stageMap(value.initialTargets);
      requireValue(same(Object.keys(targets).sort(), Object.keys(initialTargets).sort()) && Object.keys(targets).every(id => targets[id].length === initialTargets[id].length), '目標草稿的燈具與段位不一致。');
      const edited = value.edited ?? {};
      requireValue(object(edited) && Object.entries(edited).every(([id, changed]) => own(targets, id) && typeof changed === 'boolean'), '目標草稿的編輯紀錄不正確。');
      const removed = value.removedTargets ?? {};
      requireValue(object(removed) && Object.keys(removed).length <= 48, '目標草稿的已移除燈具紀錄格式不正確。');
      const removedTargets = Object.fromEntries(Object.entries(removed).map(([id, record]) => {
        requireValue(safeId(id) && object(record) && typeof record.edited === 'boolean', '目標草稿的已移除燈具紀錄不正確。');
        const target = stages(record.target), initial = stages(record.initial);
        requireValue(target.length === initial.length, '目標草稿的已移除燈具段位不一致。');
        return [id, { target, initial, edited: record.edited }];
      }));
      return { projectKey: value.projectKey, profileId: value.profileId, initialTargets, targets, edited: { ...edited }, removedTargets };
    }
    function entry(value) {
      requireValue(object(value), '目標草稿格式不正確。');
      const options = value.options ?? {};
      requireValue(object(options), '目標草稿的接線選項不正確。');
      const cleanOptions = {};
      for (const key of ['allowControlLine', 'connectNeutral', 'connectInputs']) {
        requireValue(options[key] === undefined || typeof options[key] === 'boolean', '目標草稿的接線選項須為開啟或關閉。');
        if (options[key] !== undefined) cleanOptions[key] = options[key];
      }
      const stageIndex = value.stageIndex ?? 0, focusedLamp = value.focusedLamp ?? null;
      requireValue(Number.isInteger(stageIndex) && stageIndex >= 0 && stageIndex < 16, '目標草稿的預覽段位不正確。');
      requireValue(focusedLamp === null || safeId(focusedLamp), '目標草稿的選取燈具不正確。');
      return { draft: draft(value.draft), options: cleanOptions, stageIndex, focusedLamp };
    }
    requireValue(object(raw) && raw.version === 1, '目標草稿版本不正確。');
    requireValue(raw.active === undefined || typeof raw.active === 'boolean', '目標草稿的開啟狀態不正確。');
    requireValue(raw.notice === undefined || typeof raw.notice === 'string' && raw.notice.length <= 500, '目標草稿的提示格式不正確。');
    const archived = raw.archived ?? [];
    requireValue(Array.isArray(archived) && archived.length <= 8, '目標草稿的保留版本過多。');
    const result = { version: 1, ...entry(raw), active: raw.active !== false, archived: archived.map(entry), notice: raw.notice || '' };
    requireValue(result.draft || result.archived.some(item => item.draft), '目標草稿沒有可恢復的目標。');
    return result;
  }
  const firstRoom = () => ({ id: 'r1', name: '房間 1', branchId:null });
  const roomFields = ['layout', 'materials', 'switching', 'powerCycle', 'planningDraft', 'roomModel'];
  const historyViews = ['layout','simulator','space','panel','rooms'];
  const emptyHistory = () => ({entries:[],cursor:0});
  function validKey(key) {
    return typeof key === 'string' && key.length > 0 && !['__proto__','prototype','constructor'].includes(key);
  }
  function validHistoryValue(value, depth = 0) {
    if (depth > 48) return false;
    if (value === null || ['string','boolean'].includes(typeof value)) return true;
    if (typeof value === 'number') return Number.isFinite(value);
    if (!value || typeof value !== 'object') return false;
    return Object.entries(value).every(([k,v])=>validKey(k) && validHistoryValue(v,depth+1));
  }
  function freezeHistory(value) {
    if (value && typeof value==='object' && !Object.isFrozen(value)) {
      for (const v of Object.values(value)) freezeHistory(v);
      Object.freeze(value);
    }
    return value;
  }
  // A host passes a frozen journal to its iframe. Validate new external input
  // normally; only a recursively immutable object can keep its validation.
  function fullyFrozen(value, seen=new Set()) {
    if (!value || typeof value!=='object' || seen.has(value)) return true;
    if (!Object.isFrozen(value)) return false;
    seen.add(value);
    return Object.values(value).every(v=>fullyFrozen(v,seen));
  }
  function cleanHistory(value) {
    const known=immutableHistories.get(value);
    if (known) return known;
    requireValue(value && Array.isArray(value.entries) && value.entries.length<=50 &&
      Number.isInteger(value.cursor) && value.cursor>=0 && value.cursor<=value.entries.length,'專案操作紀錄格式不正確。');
    const ids = new Set();
    for (const e of value.entries) {
      requireValue(e && typeof e.id==='string' && /^[\w-]{1,100}$/.test(e.id) && !ids.has(e.id) &&
        historyViews.includes(e.view) && (e.originView===undefined || historyViews.slice(0,4).includes(e.originView)) &&
        typeof e.label==='string' && e.label.trim() &&
        validKey(e.roomId) && typeof e.roomName==='string' && e.roomName.trim() &&
        Number.isFinite(e.time) && e.time>=0 && Array.isArray(e.changes) && e.changes.length>0,'專案操作紀錄項目不正確。');
      ids.add(e.id);
      requireValue(['beforeRoom','afterRoom'].every(k=>e[k]===undefined || validKey(e[k])),'操作紀錄的來源房間不正確。');
      for (const change of e.changes) {
        requireValue(change && Array.isArray(change.path) && change.path.length<=32 &&
          ['rooms','order','panel','nColor'].includes(change.path[0]) &&
          typeof change.path.at(-1)==='string' &&
          change.path.every(k=>validKey(k) || k && typeof k==='object' && Object.keys(k).length===1 && validKey(k.id)) &&
          ['before','after'].some(k=>own(change,k)) &&
          ['before','after'].every(k=>!own(change,k) || validHistoryValue(change[k])),'專案操作紀錄的修改路徑或內容不正確。');
        if (own(change,'beforeOrder') || own(change,'afterOrder')) {
          for (const side of ['before','after']) {
            const order=change[side+'Order'], values=change[side];
            requireValue(Array.isArray(order) && order.every(validKey) && new Set(order).size===order.length &&
              values && typeof values==='object' && !Array.isArray(values) &&
              Object.entries(values).every(([k,v])=>order.includes(k) && v && v.id===k),'操作紀錄的元件清單不正確。');
          }
        }
      }
    }
    const clean={cursor:value.cursor,entries:value.entries.map(({id,view,originView,label,roomId,roomName,time,beforeRoom,afterRoom,changes})=>
      ({id,view,...(originView?{originView}:{}),label,roomId,roomName,time,...(beforeRoom?{beforeRoom}:{}),...(afterRoom?{afterRoom}:{}),
      changes:changes.map(({path,before,after,beforeOrder,afterOrder})=>({
        path:clone(path),...(before!==undefined?{before:clone(before)}:{}),...(after!==undefined?{after:clone(after)}:{}),
        ...(beforeOrder?{beforeOrder:[...beforeOrder],afterOrder:[...afterOrder]}:{})
      }))}))};
    freezeHistory(clean);
    immutableHistories.set(clean,clean);
    if (fullyFrozen(value)) immutableHistories.set(value,clean);
    return clean;
  }
  // The active room lives at the project root while inactive rooms are nested.
  // Address every room by ID so navigating never creates or redirects an edit.
  function historyDocument(p) {
    const rooms=Object.fromEntries(p.rooms.map(room=>{
      const {saved,id,...record}=room, data=saved||p;
      for (const key of roomFields) record[key]=data[key];
      return [id,record];
    }));
    return {rooms,order:p.rooms.map(r=>r.id),...(p.panel?{panel:panelHardware(p.panel)}:{}),nColor:p.nColor};
  }
  function historyDelta(before, after) {
    return documentDelta(historyDocument(before),historyDocument(after));
  }
  function documentDelta(before, after) {
    const changes=[];
    function diff(a,b,path) {
      if (a===b) return;
      const last=path.at(-1);
      if (path[0]==='rooms' && (path.length===3 && ['powerCycle','planningDraft'].includes(last) ||
          path.length===4 && path[2]==='layout' && ['stageIndex','powerOn'].includes(last))) return;
      if (a!=null && b!=null && typeof a==='object' && typeof b==='object') {
        if (!Array.isArray(a) && !Array.isArray(b)) {
          for (const k of new Set([...Object.keys(a),...Object.keys(b)])) {
            diff(own(a,k)?a[k]:undefined,own(b,k)?b[k]:undefined,[...path,k]);
          }
          return;
        }
        if (Array.isArray(a) && Array.isArray(b)) {
          const keyed=item=>item && validKey(item.id);
          if (a.every(keyed) && b.every(keyed)) {
            const left=new Map(a.map(item=>[item.id,item])),right=new Map(b.map(item=>[item.id,item]));
            const beforeOrder=[...left.keys()],afterOrder=[...right.keys()];
            if (!same(beforeOrder,afterOrder)) {
              const only=(rows,other)=>Object.fromEntries([...rows].filter(([k])=>!other.has(k)));
              changes.push({path,beforeOrder,afterOrder,before:clone(only(left,right)),after:clone(only(right,left))});
            }
            for (const [id,item] of left) if(right.has(id)) diff(item,right.get(id),[...path,{id}]);
            return;
          }
          if (same(a,b)) return;
        }
      }
      changes.push({path,...(a!==undefined?{before:clone(a)}:{}),...(b!==undefined?{after:clone(b)}:{})});
    }
    diff(before,after,[]);
    return changes;
  }
  function appendHistory(before, next, meta, wholeProject=false) {
    // Replacing all contents is one step. Keep complete room records to restore
    // their openings, plans, counters and active state even when both use r1.
    const wholeChanges=()=>{
      const a=historyDocument(before), b=historyDocument(next);
      return [...new Set([...Object.keys(a),...Object.keys(b)])].filter(key=>!same(a[key],b[key])).map(key=>({
        path:[key],...(own(a,key)?{before:a[key]}:{}),...(own(b,key)?{after:b[key]}:{})
      }));
    };
    const changes=wholeProject ? wholeChanges() : historyDelta(before,next);
    if (!changes.length) return;
    requireValue(meta && historyViews.includes(meta.view),'請指定操作的來源頁。');
    const label=typeof meta.label==='function' ? meta.label(before,next) : meta.label;
    requireValue(typeof label==='string' && label.trim(),'請提供操作說明。');
    const changedRoom=meta.view==='rooms' && (next.rooms.find(r=>!before.rooms.some(old=>old.id===r.id)) ||
      before.rooms.find(r=>!next.rooms.some(newRoom=>newRoom.id===r.id)));
    const removedRoom=changedRoom && !next.rooms.some(r=>r.id===changedRoom.id);
    const affectedRooms=new Set(changes.filter(c=>c.path[0]==='rooms').map(c=>c.path[1]));
    const roomId=meta.roomId || changedRoom?.id || (affectedRooms.size===1 ? [...affectedRooms][0] : before.activeRoomId);
    const room=next.rooms.find(r=>r.id===roomId) || roomRecord(before,roomId);
    const history=before.history || emptyHistory(), entries=history.entries.slice(0,history.cursor);
    requireValue(meta.originView===undefined || historyViews.slice(0,4).includes(meta.originView),'操作來源頁不正確。');
    entries.push({id:id(),view:meta.view,...(meta.originView?{originView:meta.originView}:{}),label:label.trim(),
      roomId,roomName:room.name,time:Date.now(),...(removedRoom || before.activeRoomId!==next.activeRoomId ?
        {beforeRoom:before.activeRoomId,afterRoom:next.activeRoomId}:{}),changes});
    if (entries.length>50) entries.shift();
    next.history=cleanHistory({entries,cursor:entries.length});
  }
  function undoLampNumber(current, after, before, addedLamps) {
    // Only the edit that issued the last number can release it. Another
    // editor may since have issued and deleted a higher-numbered lamp.
    if (current === after && before < after && addedLamps.some(lamp => lamp.number === after-1)) return before;
    return Math.max(current,before);
  }
  function applyTimeline(project, entry, forward, normalize = true) {
    const doc=historyDocument(clone(project));
    const expectedKey=forward?'before':'after', desiredKey=forward?'after':'before';
    for (const change of entry.changes) {
      let owner=doc;
      for (const segment of change.path.slice(0,-1)) {
        owner=typeof segment==='object' ? Array.isArray(owner) && owner.find(item=>item.id===segment.id)
          : owner && own(owner,segment) ? owner[segment] : undefined;
      }
      const key=change.path.at(-1);
      requireValue(owner && typeof owner==='object' && typeof key==='string','這一步的元件已改動，請重新檢查操作紀錄。');
      const actual=own(owner,key)?owner[key]:undefined, expected=change[expectedKey], desired=change[desiredKey];
      if (change.beforeOrder) {
        const from=change[expectedKey+'Order'], to=change[desiredKey+'Order'];
        requireValue(Array.isArray(actual) && same(actual.map(item=>item.id),from),'元件順序已變更，資料尚未更動。');
        const members=new Map(actual.map(item=>[item.id,item]));
        requireValue(Object.entries(expected).every(([id,item])=>same(members.get(id),item)),'元件已由其他操作更新，資料尚未更動。');
        owner[key]=to.map(id=>own(desired,id)?clone(desired[id]):members.get(id));
        requireValue(owner[key].every(Boolean),'操作紀錄缺少元件資料。');
        continue;
      }
      // Technical IDs always advance, even if their creation is undone.
      if (/^next[A-Z].*(?:Id|Number)$/.test(key) && Number.isSafeInteger(actual) && Number.isSafeInteger(desired)) {
        if (key==='nextLampNumber' && !forward) {
          const additions=entry.changes.find(c=>c.path.length===4 && c.path[1]===change.path[1] &&
            c.path[2]==='layout' && c.path[3]==='lamps' && c.afterOrder);
          owner[key]=undoLampNumber(actual,expected,desired,Object.values(additions?.after || {}));
        } else owner[key]=Math.max(actual,desired);
        continue;
      }
      // A room can be viewed at another stage, or have retired an ID
      // during a later edit that was itself undone. Neither prevents restoring
      // this complete workspace snapshot. Still reject concurrent content edits.
      if (!same(actual,expected)) {
        const snapshot=change.path.length===1 && ['rooms','panel'].includes(key);
        const compatible=snapshot && actual && expected && documentDelta({[key]:actual},{[key]:expected}).every(c=>
          /^next[A-Z].*(?:Id|Number)$/.test(c.path.at(-1)) && Number.isSafeInteger(c.before) && Number.isSafeInteger(c.after) && c.before>=c.after);
        requireValue(compatible,'這一步的內容已在其他操作更新，資料尚未更動。');
      }
      if (desired===undefined) delete owner[key];
      else owner[key]=clone(desired);
    }
    requireValue(Array.isArray(doc.order) && doc.order.length && doc.order.every(k=>validKey(k) && own(doc.rooms,k)) &&
      new Set(doc.order).size===doc.order.length && doc.order.length===Object.keys(doc.rooms).length,'操作紀錄的房間清單不完整。');
    const destination=forward ? entry.afterRoom : entry.beforeRoom;
    const roomReplacement=entry.changes.some(c=>c.path[0]==='rooms' && (c.path.length===1 ||
      c.path.length===2 && !own(c,'after')));
    const active=[roomReplacement && destination,entry.roomId,destination,project.activeRoomId,doc.order[0]].find(k=>doc.order.includes(k));
    const next={...project,activeRoomId:active,nColor:doc.nColor,panel:doc.panel};
    next.rooms=doc.order.map(id=>{
      const data=doc.rooms[id], room={id,name:data.name,branchId:data.branchId};
      if (data.branchMigration) room.branchMigration=data.branchMigration;
      const state=id===active?next:(room.saved={});
      for (const key of roomFields) state[key]=data[key];
      if (state.layout.stageIndex>=L.stagesFor(state.layout).length) state.layout.stageIndex=0;
      return room;
    });
    return normalize ? sanitize(next) : next;
  }
  function roomName(value) {
    requireValue(typeof value === 'string' && value.trim().length > 0, '請輸入房間名稱。');
    return value.trim();
  }
  function roomRecord(project, roomId) {
    const room = project.rooms.find(item => item.id === roomId);
    requireValue(room, '找不到指定的房間。');
    return room;
  }
  function cleanRoom(raw) {
    requireValue(raw && typeof raw === 'object', '房間內容格式不正確。');
    const layout = L.sanitize(raw.layout), settings = materials(raw.materials), ports = L.endpoints(layout);
    settings.endpointDropsM = Object.fromEntries(Object.entries(settings.endpointDropsM).filter(([key]) => own(ports, key)));
    return {layout, materials:settings, switching:switchingSettings(raw.switching),
      powerCycle:pendingPowerCycle(raw.powerCycle, layout), planningDraft:planningDraft(raw.planningDraft),
      roomModel:Space.sanitize(raw.roomModel, layout.room)};
  }
  function migrateRoomFeed(room, values, layout, branches) {
    requireValue(values && typeof values === 'object' && !Array.isArray(values), '房間燈具分路指派格式不正確。');
    const lamps = new Set(layout.lamps.map(lamp => lamp.id));
    for (const [lamp, branch] of Object.entries(values)) {
      requireValue(lamps.has(lamp) && (branch === null || branches.has(branch)), '房間內的燈具或分路已不存在。');
    }
    const assignments = Object.fromEntries(layout.lamps.map(lamp => [lamp.id, own(values,lamp.id) ? values[lamp.id] : null]));
    const feeds = new Set(Object.values(assignments));
    room.branchId = feeds.size === 1 ? [...feeds][0] : null;
    if (feeds.size > 1) room.branchMigration = {assignments};
  }
  function readRoomFeed(room, entry, branches) {
    requireValue(entry.branchId === null || branches.has(entry.branchId), '房間指派到不存在的分路。');
    room.branchId = entry.branchId;
    if (!own(entry,'branchMigration')) return;
    const original = entry.branchMigration?.assignments;
    requireValue(room.branchId === null && original && typeof original === 'object' && !Array.isArray(original), '待確認的舊分路紀錄不正確。');
    // These IDs describe the old installation. The user may have since removed a lamp or breaker.
    const idPattern = /^[A-Za-z][A-Za-z0-9_-]{0,47}$/;
    const entries = Object.entries(original);
    requireValue(entries.length <= L.LIMITS.maxLamps && new Set(Object.values(original)).size > 1 &&
      entries.every(([lamp, branch]) => idPattern.test(lamp) && (branch === null || typeof branch === 'string' && idPattern.test(branch))), '待確認的舊分路紀錄不正確。');
    room.branchMigration = {assignments:Object.fromEntries(entries)};
  }
  function lampAssignments(layout, branchId) {
    return Object.fromEntries(layout.lamps.map(lamp => [lamp.id, branchId]));
  }
  function roomSnapshot(project, roomId) {
    const room = roomRecord(project, roomId);
    const data = room.saved || project;
    const saved = Object.fromEntries(roomFields.map(field => [field, clone(data[field])]));
    saved.assignments = lampAssignments(data.layout,room.branchId);
    return saved;
  }
  // An IC feed belongs to the controller. Count a lamp under that IC only
  // when a real wire reaches an IC output. The return may still be missing
  // or miswired, which the construction sheet must keep visible for repair.
  // A stage change, an open breaker or a common neutral cannot claim a lamp.
  function lampConnections(layout) {
    const {byPort,attached} = physical(layout), connections = new Map();
    const sources = new Set(['ic:white','ic:blue','ic:yellow','box:control','box:live','box:neutral']);
    for (const lamp of layout.lamps) {
      const a = 'lamp:'+lamp.id+':a', b = 'lamp:'+lamp.id+':b';
      const ends = [byPort[a],byPort[b]].map(net=>net.filter(port=>sources.has(port)));
      const output = ends.some(net=>net.some(port=>port.startsWith('ic:')));
      let connection = output ? 'ic-partial' : 'unwired';
      if (attached.has(a) && attached.has(b)) {
        connection = output ? 'ic-review' : 'unresolved';
        const neutral = ends.findIndex(anchors=>anchors.length===1 && anchors[0]==='box:neutral');
        if (neutral!==-1) {
          const feed = ends[1-neutral];
          if (feed.length===1 && feed[0].startsWith('ic:')) connection='ic';
          else if (feed.length && feed.every(port=>port==='box:live' || port==='box:control')) connection='direct';
          else if (!feed.length) connection=output ? 'ic-review' : 'unwired';
        }
      }
      connections.set(lamp.id,connection);
    }
    return connections;
  }
  function panelRoomLoads(project, branchId) {
    const rows = [];
    for (const room of project.rooms) {
      const layout = room.saved?.layout || project.layout;
      const branch = room.branchId;
      if (branchId !== undefined && branchId !== branch) continue;
      const lamps = [], directLamps = [], connections=lampConnections(layout);
      let quantity = 0;
      for (const lamp of layout.lamps) {
        const connection=connections.get(lamp.id);
        const onController=connection.startsWith('ic');
        const load={id:lamp.id,number:lamp.number,name:lamp.name,quantity:lamp.quantity,connection,
          branchId:onController ? branch : null};
        if (connection==='direct') directLamps.push(load);
        if (branchId!=null && !onController) continue;
        lamps.push(load);
        quantity += lamp.quantity;
      }
      // Removing a branch also disconnects its controllers in rooms with no fixtures.
      if (!layout.lamps.length && branchId === null) continue;
      const profile = L.profileFor(layout);
      rows.push({roomId:room.id, roomName:room.name, branchId:branch, profileId:profile.id, modelLabel:profile.modelLabel, quantity, lamps,
        hasController:branch!=null || layout.lamps.length>0 || layout.wires.some(w=>[w.from,w.to].some(port=>port.startsWith('ic:'))),
        directLamps,directQuantity:directLamps.reduce((n,lamp)=>n+lamp.quantity,0)});
    }
    return rows;
  }
  function switchRoom(project, roomId) {
    const p = sanitize(project);
    if (p.activeRoomId === roomId) return p;
    const from = roomRecord(p,p.activeRoomId), to = roomRecord(p,roomId);
    from.saved = roomSnapshot(p,from.id);
    const saved = to.saved;
    delete to.saved;
    for (const field of roomFields) p[field] = saved[field];
    if (p.panel) p.panel.assignments = lampAssignments(p.layout,to.branchId);
    p.activeRoomId = to.id;
    return p;
  }
  function addRoom(project, name) {
    const p = sanitize(project);
    const roomId = id();
    // Existing named-template callers keep their six initial positions.
    // The room manager adds an empty room and then offers to rename it.
    const layout = name===undefined ? blankLayout() : L.defaultState();
    const label = uniqueRoomName(p,name===undefined ? nextRoomName(p) : name);
    p.rooms.push({id:roomId, name:label, branchId:null, saved:cleanRoom({layout})});
    return switchRoom(p, roomId);
  }
  function nextRoomName(p) {
    const existing=new Set(p.rooms.map(room=>room.name));
    let number=1;
    while (existing.has('房間 '+number)) number++;
    return '房間 '+number;
  }
  function uniqueRoomName(p,value,exceptId) {
    const name=roomName(value);
    requireValue(!p.rooms.some(room=>room.id!==exceptId && room.name===name),'已經有「'+name+'」了，請換一個名稱。');
    return name;
  }
  function renameRoom(project, roomId, name) {
    const p = sanitize(project);
    roomRecord(p, roomId).name = uniqueRoomName(p,name,roomId);
    return p;
  }
  function removeRoom(project, roomId) {
    let p=sanitize(project);
    requireValue(p.rooms.length>1,'至少要保留一間房。');
    const i=p.rooms.indexOf(roomRecord(p,roomId));
    p=switchRoom(p,p.rooms[i===0 ? 1 : i-1].id);
    p.rooms.splice(i,1);
    return sanitize(p);
  }
  function blankLayout() {
    return {...L.defaultState(), lamps:[], nextLampId:1, nextLampNumber:1};
  }
  function createBlankProject() {return fromLayout(blankLayout());}
  function createDemoProject() {
    let p=fromLayout(L.demoState());
    const first=p.activeRoomId;
    p.panel=Panel.createDefault([]);
    const branch=name=>p.panel.devices.find(d=>d.kind==='branch' && d.name===name).id;
    p=assignRoomBranch(p,first,branch('客廳照明'));
    let bedroom=L.setLampCount(L.demoState(),4);
    bedroom=L.updateGeometry(bedroom,{room:{width:4,depth:3.5},resizeMode:'scale'}).state;
    bedroom=L.setLayout(bedroom,'double');
    p.rooms.push({id:id(),name:'臥室',branchId:branch('房間照明'),saved:cleanRoom({layout:bedroom})});
    return sanitize(p);
  }
  function hasProjectContent(p) {
    if (p.rooms.length!==1 || p.panel || p.nColor!=='white' || p.rooms[0].branchId!==null || p.rooms[0].branchMigration) return true;
    const blank=createBlankProject();
    if (p.rooms[0].name!==blank.rooms[0].name) return true;
    const current=roomSnapshot(p,p.activeRoomId), original=roomSnapshot(blank,blank.activeRoomId);
    return roomFields.some(field=>field==='layout' ? documentDelta({rooms:{room:{layout:current.layout}}},{rooms:{room:{layout:original.layout}}})
      .some(change=>!/^next[A-Z].*(?:Id|Number)$/.test(change.path.at(-1))) : !same(current[field],original[field]));
  }
  function assignRoomBranch(project, roomId, branchId) {
    const p = sanitize(project);
    const room = roomRecord(p, roomId);
    if (!p.panel && branchId !== null) p.panel = Panel.createDefault([]);
    requireValue(branchId === null || p.panel.devices.some(d => d.id === branchId && d.kind === 'branch'), '請選擇配電盤內的照明分路。');
    room.branchId = branchId;
    delete room.branchMigration;
    return sanitize(p);
  }
  function normalizeRooms(project, raw) {
    const legacy = raw.schemaVersion < SCHEMA_VERSION;
    const entries = raw.schemaVersion < 6 ? [firstRoom()] : raw.rooms;
    const activeId = raw.schemaVersion < 6 ? 'r1' : raw.activeRoomId;
    requireValue(Array.isArray(entries) && entries.length > 0, '專案缺少房間清單。');
    const ids = new Set();
    const branches = new Set((project.panel?.devices || []).filter(d => d.kind === 'branch').map(d => d.id));
    project.rooms = entries.map(entry => {
      requireValue(entry && typeof entry.id === 'string' && /^[A-Za-z][A-Za-z0-9_-]*$/.test(entry.id) &&
        !['constructor','prototype'].includes(entry.id) && !ids.has(entry.id), '房間識別碼重複或格式不正確。');
      ids.add(entry.id);
      const room = {id:entry.id, name:roomName(entry.name)};
      const active = room.id === activeId;
      if (active) requireValue(!own(entry,'saved'), '目前房間有兩份內容，請檢查匯入資料。');
      const data = active ? project : cleanRoom(entry.saved);
      if (legacy) {
        if (own(entry,'branchId')) requireValue(entry.branchId === null || branches.has(entry.branchId), '房間指派到不存在的分路。');
        const original = active ? project.panel?.assignments : entry.saved.assignments;
        migrateRoomFeed(room, original === undefined ? {} : original, data.layout, branches);
      } else readRoomFeed(room, entry, branches);
      const assignments = lampAssignments(data.layout,room.branchId);
      if (active) {
        if (project.panel) project.panel.assignments = assignments;
      } else {
        room.saved = {...data, assignments};
      }
      return room;
    });
    requireValue(ids.has(activeId), '目前房間不在清單中。');
    project.activeRoomId = activeId;
  }
  // Reconcile per-room loads only for branches actually removed by this edit.
  // Import validation continues to reject unrelated or unknown references.
  function reconcileRoomLoads(before, next) {
    if (!next.rooms || next.id !== before.id) return;
    const remaining = new Set((next.panel?.devices || []).filter(d => d.kind === 'branch').map(d => d.id));
    const removed = new Set((before.panel?.devices || []).filter(d => d.kind === 'branch' && !remaining.has(d.id)).map(d => d.id));
    if (removed.size) for (const room of next.rooms) {
      if (removed.has(room.branchId)) room.branchId = null;
    }
  }
  function sanitize(raw) {
    requireValue(raw && raw.format === FORMAT && (LEGACY_VERSIONS.includes(raw.schemaVersion) || raw.schemaVersion === SCHEMA_VERSION), '請選擇共用的燈具與房間專案 JSON。');
    requireValue(typeof raw.id === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(raw.id), '專案識別碼不正確。');
    requireValue(Number.isSafeInteger(raw.revision) && raw.revision >= 0, '專案版本不正確。');
    const resetToken = raw.resetToken == null ? '' : raw.resetToken;
    requireValue(typeof resetToken === 'string' && /^[A-Za-z0-9_-]{0,100}$/.test(resetToken), '專案載入識別碼不正確。');
    const current = cleanRoom(raw);
    const legacyProtection = !own(raw,'rcdProtectionRevision');
    const rcdProtectionRevision = legacyProtection ? RCD_PROTECTION_REVISION : raw.rcdProtectionRevision;
    requireValue(Number.isSafeInteger(rcdProtectionRevision) && rcdProtectionRevision >= 1, '漏電保護規則版本不正確。');
    let project = {format:FORMAT, schemaVersion:SCHEMA_VERSION, rcdProtectionRevision, id:raw.id, revision:raw.revision,
      updatedAt:Number.isFinite(raw.updatedAt) ? raw.updatedAt : 0, resetToken,
      nColor:neutralColor(raw.nColor === undefined ? 'white' : raw.nColor), ...current,
      ...(raw.panel == null ? {} : {panel:Panel.normalize({...raw.panel,
        assignments:raw.schemaVersion < SCHEMA_VERSION ? raw.panel.assignments ?? {} : {}}, current.layout.lamps)})};
    normalizeRooms(project, raw);
    if (raw.schemaVersion===SCHEMA_VERSION && raw.history!==undefined) {
      const history=cleanHistory(raw.history);
      if (history.entries.length) project.history=history;
    }
    if (legacyProtection) project = migrateLegacyRcdProtection(project);
    settleRoomProtection(project);
    if (project.rooms.some(room => room.saved ? room.saved.powerCycle : project.panel && project.powerCycle)) {
      const supply = project.panel && Panel.evaluate(project.panel);
      for (const room of project.rooms) {
        if (!room.saved && !project.panel) continue;
        if (!supply?.branchSupply[room.branchId]?.powered) (room.saved || project).powerCycle = null;
      }
    }
    return project;
  }
  function panelHardware(panel) {
    if (!panel) return panel;
    const {assignments, ...hardware} = panel;
    return hardware;
  }
  function toStoredProject(value) {
    const project = sanitize(value);
    if (project.history) project.history=jsonCopy(project.history);
    if (project.panel) project.panel = panelHardware(project.panel);
    for (const room of project.rooms) if (room.saved) delete room.saved.assignments;
    return project;
  }
  // Snapshots receive a new identity together with all of their saved lighting goals.
  function assignProjectId(project, projectId) {
    project.id = projectId;
    for (const room of project.rooms) {
      const goals = room.id === project.activeRoomId ? project.planningDraft : room.saved.planningDraft;
      if (!goals) continue;
      for (const entry of [goals, ...goals.archived]) {
        if (entry.draft) entry.draft.projectKey = projectId + ':' + project.resetToken;
      }
    }
    return project;
  }
  function fromLayout(layout) { return sanitize({ format: FORMAT, schemaVersion: SCHEMA_VERSION, id: id(), revision: 0, updatedAt: Date.now(), activeRoomId:'r1', rooms:[firstRoom()], layout, materials: materials() }); }
  function setSwitching(project, settings, baseline) {
    const p = sanitize(project);
    requireValue(settings && typeof settings === 'object' && !Array.isArray(settings), '換段模擬設定格式不正確。');
    if (baseline !== undefined) requireValue(same(p.switching, switchingSettings(baseline)), '換段設定已在其他頁面更新，請重新開啟設定後確認。');
    const next = switchingSettings({ ...p.switching, ...settings });
    // Reconfirming unchanged settings is not a new switching experiment.
    if (same(next, p.switching)) return p;
    p.switching = next; p.powerCycle = null;
    return p;
  }
  function setProfile(project, profileId) {
    const p = sanitize(project), profile = L.profileFor({ profileId });
    p.layout.profileId = profile.id; p.layout.stageIndex = 0; p.powerCycle = null;
    return settleRoomProtection(p);
  }
  function selectStage(project, stageIndex) {
    const p = sanitize(project), count = L.stagesFor(p.layout).length;
    requireValue(Number.isInteger(stageIndex) && stageIndex >= 0 && stageIndex < count, '段位須為 1 至 ' + count + ' 段。');
    p.layout.stageIndex = stageIndex; p.powerCycle = null;
    return settleRoomProtection(p);
  }
  function checkedTime(now) { requireValue(Number.isFinite(now) && now >= 0, '模擬時間不正確。'); return now; }
  function toggleWallSwitch(project, now = Date.now()) {
    checkedTime(now);
    const p = sanitize(project), before = evaluateLayout(p), pending = p.powerCycle;
    p.layout.powerOn = !p.layout.powerOn;
    const after = evaluateLayout(p);
    p.powerCycle = null;
    if (!p.layout.powerOn) {
      // The IC, rather than the button, must actually lose its supply. A live
      // bypass or unknown/reversed input cannot create a valid interruption.
      if (before.controllerPowered === true && after.controllerPowered === false) {
        p.powerCycle = { offAt: now, stageIndex: p.layout.stageIndex, signature: wiringSignature(p.layout) };
      }
    } else if (pending && before.controllerPowered === false && after.controllerPowered === true) {
      const elapsed = now - pending.offAt;
      p.layout.stageIndex = elapsed >= 0 && elapsed <= p.switching.windowMs
        ? (pending.stageIndex + 1) % L.stagesFor(p.layout).length : p.switching.longOff === 'reset' ? 0 : pending.stageIndex;
    }
    return settleRoomProtection(p);
  }
  function switchFeedback(project, now = Date.now()) {
    checkedTime(now);
    const p = sanitize(project), result = evaluateLayout(p), pending = p.powerCycle;
    // Preserve the switch state and its timer while warning about installed
    // copper. The same tie becomes a trip only when its source is energized.
    const dormant = !result.panelFeedOff && result.conductorShorts.length && !result.conductorShorts.some(s=>s.enabled)
      ? L.dormantShortMessage(result.conductorShorts[0].reasonCode) : '';
    const message = (kind, text, remainingMs = 0) => ({ kind, message: dormant + text, remainingMs });
    if (result.panelFeedOff) return {...message('panel-off', result.panelMessage),upstreamLive:result.upstreamLive};
    if (result.controllerWiring === 'same-node') return message('unpowered', 'IC 紅線與 IC 黑線（COM）接到同一節點，兩端電壓差為 0 V，IC 未供電。');
    if (result.controllerPowered === null) return message('unknown', 'IC 供電未判定，無法判斷關開換段。');
    if (result.controllerPowered === true && evaluateLayout(p, p.layout.stageIndex, false).controllerPowered === true) {
      return message('unaffected', 'IC 持續供電，關開牆壁開關不會換段。');
    }
    if (!p.layout.powerOn && pending) {
      const elapsed = now - pending.offAt, remainingMs = Math.max(0, p.switching.windowMs - elapsed);
      if (elapsed >= 0 && elapsed <= p.switching.windowMs) {
        const seconds = Math.ceil(remainingMs / 100) / 10;
        return message('waiting', 'IC 已斷電；' + seconds + ' 秒內再開換第 ' + ((pending.stageIndex + 1) % L.stagesFor(p.layout).length + 1) + ' 段。', remainingMs);
      }
      return message('expired', p.switching.longOff === 'reset' ? '已超過換段時間；再開回第 1 段。' : '已超過換段時間；再開保留第 ' + (pending.stageIndex + 1) + ' 段。');
    }
    if (!p.layout.powerOn && result.controllerWiring === 'ready') return message('preview', '開啟後保留預覽的第 ' + (p.layout.stageIndex + 1) + ' 段。');
    if (result.controllerWiring === 'missing') return message('unpowered', L.missingControllerInputMessage(result.ports)+'。');
    if (result.controllerPowered === false) return message('unpowered', 'IC 尚未供電。');
    return message('ready', '關掉後 ' + (p.switching.windowMs / 1000) + ' 秒內再開，換下一段。');
  }
  function mergeObject(latest, next, previous) {
    if (same(next, previous)) return clone(latest);
    if (!next || typeof next !== 'object' || Array.isArray(next) || !previous || typeof previous !== 'object' || Array.isArray(previous)) return clone(next);
    const result = latest && typeof latest === 'object' && !Array.isArray(latest) ? clone(latest) : {};
    for (const key of new Set([...Object.keys(next), ...Object.keys(previous)])) {
      if (same(next[key], previous[key])) continue;
      if (!own(next, key)) delete result[key];
      else result[key] = mergeObject(result[key], next[key], previous[key]);
    }
    return result;
  }
  function mergeById(latest, next, previous) {
    const old = new Map(previous.map(item => [item.id, item])), upcoming = new Map(next.map(item => [item.id, item]));
    const result = latest.filter(item => !old.has(item.id) || upcoming.has(item.id)).map(item => upcoming.has(item.id) && old.has(item.id) ? mergeObject(item, upcoming.get(item.id), old.get(item.id)) : clone(item));
    // Insert new/restored items before their next surviving neighbor. Merely
    // appending would move a restored middle lamp (and its wires) to the end.
    // Walking backwards also keeps consecutive insertions in the requested
    // order, without moving items independently added in the latest state.
    let insertionIndex = result.length;
    for (let index = next.length - 1; index >= 0; index--) {
      const item = next[index], currentIndex = result.findIndex(entry => entry.id === item.id);
      if (currentIndex >= 0) insertionIndex = currentIndex;
      else if (!old.has(item.id)) result.splice(insertionIndex, 0, clone(item));
    }
    // An explicit order change applies without discarding items added elsewhere.
    if (!same(previous.filter(item => upcoming.has(item.id)).map(item => item.id), next.filter(item => old.has(item.id)).map(item => item.id))) {
      const ranks = new Map(next.map((item, index) => [item.id, index]));
      result.sort((a, b) => (ranks.get(a.id) ?? 1e6) - (ranks.get(b.id) ?? 1e6));
    }
    return result;
  }
  // A stale editor can propose a lamp number that another edit has already issued.
  // Only an undo/redo may bring a deleted lamp back with its original number.
  function preserveLampNumbers(current, edited, restoring = false, sourceHasNumbers = true) {
    const currentNumbers = new Map(current.lamps.map(lamp => [lamp.id,lamp.number]));
    const reserved = new Set(currentNumbers.values()), unnumbered = [];
    edited.nextLampNumber = sourceHasNumbers ? Math.max(current.nextLampNumber,edited.nextLampNumber) : current.nextLampNumber;
    for (const lamp of edited.lamps) {
      if (currentNumbers.has(lamp.id)) lamp.number = currentNumbers.get(lamp.id);
      else if (restoring) {
        requireValue(!reserved.has(lamp.number), '原燈號已由其他燈具使用，無法復原。');
        reserved.add(lamp.number);
      } else if (sourceHasNumbers && lamp.number >= current.nextLampNumber && !reserved.has(lamp.number)) {
        reserved.add(lamp.number);
      } else unnumbered.push(lamp);
    }
    for (const lamp of unnumbered) lamp.number = LampNumbers.allocate(edited);
  }
  function checkNewLampIds(current, proposed, previous) {
    const existing = new Set(current.map(lamp => lamp.id));
    const original = new Set(previous.map(lamp => lamp.id));
    requireValue(proposed.every(lamp => original.has(lamp.id) || !existing.has(lamp.id)),
      '另一分頁已新增相同識別碼的燈具，請在目前的燈具清單上重新新增。');
  }
  function replaceLayout(project, nextLayout, previousLayout, restoringLampNumbers = false) {
    const p = sanitize(project), next = L.sanitize(nextLayout);
    if (!previousLayout) {
      if (next.profileId !== p.layout.profileId) p.powerCycle = null;
      preserveLampNumbers(p.layout,next);
      p.layout = next;
      return sanitize(p);
    }
    const previous = L.sanitize(previousLayout), merged = mergeObject(p.layout, next, previous);
    checkNewLampIds(p.layout.lamps,next.lamps,previous.lamps);
    if (next.profileId !== previous.profileId) { merged.stageIndex = next.stageIndex; p.powerCycle = null; }
    for (const key of ['lamps', 'junctions', 'wires']) merged[key] = mergeById(p.layout[key], next[key], previous[key]);
    preserveLampNumbers(p.layout,merged,restoringLampNumbers);
    for (const key of ['nextLampId', 'nextWireId', 'nextJunctionId']) merged[key] = Math.max(p.layout[key], next[key]);
    const validPorts = new Set(Object.keys(L.endpoints({ ...merged, wires: [] })));
    merged.wires = merged.wires.filter(wire => validPorts.has(wire.from) && validPorts.has(wire.to));
    p.layout = L.sanitize(merged); return sanitize(p);
  }
  function historyEntry(before, after) {
    before = sanitize(before); after = sanitize(after);
    requireValue(before.id === after.id && before.resetToken === after.resetToken, '不能將不同專案記錄為同一步修改。');
    requireValue(before.activeRoomId === after.activeRoomId, '跨房間的操作請使用房間管理復原。');
    return { projectId: before.id, resetToken: before.resetToken, roomId:before.activeRoomId, before, after };
  }
  function historyFields(value) {
    const fields = new Map();
    for (const [kind, items, keys] of [
      ['lamp', value.layout.lamps, ['number', 'name', 'quantity', 'watts', 'x', 'y']],
      ['junction', value.layout.junctions, ['name', 'x', 'y']],
      ['wire', value.layout.wires, ['from', 'to', 'bends', 'color', 'routeOrigin']],
      ['opening', value.roomModel.openings, ['name', 'type', 'wallIndex', 'offset', 'width', 'height', 'sill', 'hinge', 'openAngle']]
    ]) for (const item of items) {
      fields.set(kind + ':' + item.id + ':exists', 'true');
      for (const key of keys) fields.set(kind + ':' + item.id + ':' + key, JSON.stringify(item[key]));
    }
    for (const [part, keys] of [['room', ['width', 'depth', 'outline', 'obstacles']], ['box', ['x', 'y', 'hasLive']], ['ic', ['x', 'y']]]) {
      for (const key of keys) fields.set('layout:' + part + ':' + key, JSON.stringify(value.layout[part][key]));
    }
    fields.set('layout:layoutType', value.layout.layoutType);
    fields.set('project:nColor', value.nColor);
    fields.set('panel', JSON.stringify(panelHardware(value.panel)));
    for (const room of value.rooms) {
      fields.set('room-branch:' + room.id, JSON.stringify([room.branchId,room.branchMigration]));
    }
    fields.set('layout:placement', JSON.stringify(value.layout.placement));
    for (const key of ['height', 'wallThickness', 'ceiling', 'wallColor', 'floorColor', 'referenceOutline']) fields.set('roomModel:' + key, JSON.stringify(value.roomModel[key]));
    for (const key of ['endAllowanceM', 'lampDropM']) fields.set('materials:' + key, JSON.stringify(value.materials[key]));
    for (const [port, drop] of Object.entries(value.materials.endpointDropsM)) fields.set('drop:' + port, JSON.stringify(drop));
    return fields;
  }
  const geometryField = key => /^(lamp|junction):[^:]+:(x|y)$/.test(key) || /^layout:(room|ic):/.test(key) || /^layout:box:(x|y)$/.test(key) || key === 'layout:layoutType' || key === 'layout:placement';
  const portOwner = port => /^(lamp|junction):/.test(port) ? port.split(':').slice(0, 2).join(':') : port === 'box:live' ? port : null;
  function historyChanges(before, after, options) {
    const a = historyFields(before), b = historyFields(after), keys = new Set(), components = new Set(), owners = new Set(), wires = new Set();
    const topologyWires = new Set(), topologyPorts = new Set();
    for (const key of new Set([...a.keys(), ...b.keys()])) if (a.get(key) !== b.get(key) && !(options.preserveExternalGeometry && geometryField(key))) {
      keys.add(key);
      if (/^(lamp|junction|opening):[^:]+:exists$/.test(key)) components.add(key.slice(0, -7));
      if (key.startsWith('opening:')) owners.add(key.split(':').slice(0, 2).join(':'));
      if (key === 'layout:box:hasLive') components.add('box:live');
      if (key.startsWith('wire:')) wires.add(key.split(':')[1]);
      if (/^wire:[^:]+:(exists|from|to)$/.test(key)) topologyWires.add(key.split(':')[1]);
      if (key.startsWith('drop:')) { const owner = portOwner(key.slice(5)); if (owner) owners.add(owner); }
    }
    for (const wire of [...before.layout.wires, ...after.layout.wires]) if (wires.has(wire.id)) {
      for (const port of [wire.from, wire.to]) { const owner = portOwner(port); if (owner) owners.add(owner); }
      if (topologyWires.has(wire.id)) { topologyPorts.add(wire.from); topologyPorts.add(wire.to); }
    }
    return { keys, components, owners, topologyWires, topologyPorts };
  }
  function branchHistoryConflict(entry, change, external) {
    if (!change.topologyWires.size || !external.topologyPorts.size) return false;
    // A later wire on the affected branch depends on this operation, including
    // wires reached through existing junctions or the passive IC common pair.
    // Stop at supply terminals so independent lamps using the same output or
    // neutral rail do not invalidate each other's history. Bends and colors
    // never enter this check: they do not change electrical connectivity.
    for (const snapshot of [entry.before, entry.after]) {
      const branches = physical({ ...snapshot.layout, wires: snapshot.layout.wires.filter(wire =>
        !change.topologyWires.has(wire.id) && !own(PORT_SOURCE, wire.from) && !own(PORT_SOURCE, wire.to)) });
      for (const port of change.topologyPorts) {
        if (own(PORT_SOURCE, port)) continue;
        if ((branches.byPort[port] || []).some(member => external.topologyPorts.has(member))) return true;
      }
    }
    return false;
  }
  function roomHistoryConflict(change, external) {
    const roomChanged = keys => [...keys].some(key => /^layout:room:(width|depth|outline)$/.test(key) || key === 'roomModel:height');
    const openingChanged = keys => [...keys].some(key => /^opening:[^:]+:(exists|type|wallIndex|offset|width|height|sill)$/.test(key));
    // Openings are anchored to walls. Replaying a footprint/height edit cannot
    // undo later work on those walls, nor can an old opening edit use new walls.
    return roomChanged(change.keys) && openingChanged(external.keys) || roomChanged(external.keys) && openingChanged(change.keys);
  }
  // The same conflict rule is used when an external update arrives and just
  // before replay. UI-specific stacks need not implement their own diff model.
  function historyConflicts(entry, before, after, options = {}) {
    if ([before, after].some(value => value.activeRoomId !== entry.roomId || value.id !== entry.projectId || (value.resetToken || '') !== entry.resetToken)) return true;
    const ownChanges = historyChanges(entry.before, entry.after, options), external = historyChanges(before, after, options);
    return [...ownChanges.keys].some(key => external.keys.has(key)) ||
      [...ownChanges.components].some(owner => external.owners.has(owner)) ||
      [...external.components].some(owner => ownChanges.owners.has(owner)) ||
      roomHistoryConflict(ownChanges, external) ||
      branchHistoryConflict(entry, ownChanges, external);
  }
  function replayHistory(project, entry, options = {}) {
    const latest = sanitize(project);
    requireValue(latest.id === entry.projectId && latest.resetToken === entry.resetToken, '目前已換成另一份專案，舊的復原紀錄已清除；資料尚未更動。');
    const expected = options.redo ? entry.before : entry.after, desired = options.redo ? entry.after : entry.before;
    requireValue(!historyConflicts(entry, expected, latest, options), '這一步的資料已在另一頁修改，舊的復原紀錄已清除；資料尚未更動。');
    function replayLayout(snapshot) {
      const layout = clone(snapshot.layout);
      // Preview is not an edit-history operation, even when the new profile
      // contains a fourth stage that did not exist in the saved snapshot.
      for (const key of ['profileId', 'stageIndex', 'powerOn']) layout[key] = latest.layout[key];
      if (options.preserveExternalGeometry) {
        for (const key of ['room', 'ic']) layout[key] = clone(latest.layout[key]);
        layout.box.x = latest.layout.box.x; layout.box.y = latest.layout.box.y;
        layout.layoutType = latest.layout.layoutType;
        if (latest.layout.placement) layout.placement = clone(latest.layout.placement);
        else delete layout.placement;
        for (const key of ['lamps', 'junctions']) for (const item of layout[key]) {
          const current = latest.layout[key].find(value => value.id === item.id), baseline = expected.layout[key].find(value => value.id === item.id);
          if (!current) continue;
          for (const axis of ['x', 'y']) if (!baseline || current[axis] !== baseline[axis]) item[axis] = current[axis];
        }
      }
      return layout;
    }
    const next = replaceLayout(latest, replayLayout(desired), replayLayout(expected), true);
    if (!options.redo && desired.layout.nextLampNumber < expected.layout.nextLampNumber) {
      const priorIds = new Set(desired.layout.lamps.map(lamp => lamp.id));
      const added = expected.layout.lamps.filter(lamp => !priorIds.has(lamp.id));
      next.layout.nextLampNumber = undoLampNumber(latest.layout.nextLampNumber,expected.layout.nextLampNumber,desired.layout.nextLampNumber,added);
    }
    if (desired.nColor !== expected.nColor) next.nColor = desired.nColor;
    // Restore only material fields owned by this operation, after the deleted
    // ports exist again. Global settings and other ports keep newer edits.
    next.materials = mergeObject(latest.materials, desired.materials, expected.materials);
    // Room-model history is independent of wiring. Merge opening records by
    // identity so an unrelated door/window added elsewhere is not erased.
    next.roomModel = mergeObject(latest.roomModel, desired.roomModel, expected.roomModel);
    next.roomModel.openings = mergeById(latest.roomModel.openings, desired.roomModel.openings, expected.roomModel.openings);
    next.roomModel.nextOpeningId = Math.max(latest.roomModel.nextOpeningId, desired.roomModel.nextOpeningId);
    if (!same(panelHardware(desired.panel), panelHardware(expected.panel))) next.panel = clone(desired.panel);
    for (const target of next.rooms) {
      const from = expected.rooms.find(r => r.id === target.id), to = desired.rooms.find(r => r.id === target.id);
      if (!from || !to) continue;
      if (from.branchId !== to.branchId) target.branchId = to.branchId;
      if (!same(from.branchMigration,to.branchMigration)) {
        if (to.branchMigration) target.branchMigration = clone(to.branchMigration);
        else delete target.branchMigration;
      }
    }
    reconcileRoomLoads(latest, next);
    const replayed = sanitize(next);
    const issueKey = issue => issue.openingId + ':' + issue.code + ':' + (issue.relatedOpeningId || '');
    const knownIssues = new Set([...Space.issues(latest.roomModel, latest.layout.room), ...Space.issues(desired.roomModel, desired.layout.room)].map(issueKey));
    requireValue(Space.issues(replayed.roomModel, replayed.layout.room).every(issue => knownIssues.has(issueKey(issue))), '這一步的門窗位置已受其他修改影響，請重新檢查門窗後再編輯；資料尚未更動。');
    return replayed;
  }
  function physical(state) {
    const ports = L.endpoints(state), parents = new Map(Object.keys(ports).map(port => [port, port]));
    function find(port) { let root = port; while (parents.get(root) !== root) root = parents.get(root); while (parents.get(port) !== port) { const old = parents.get(port); parents.set(port, root); port = old; } return root; }
    function join(a, b) { a = find(a); b = find(b); if (a !== b) parents.set(b, a); }
    join('ic:neutral', 'ic:common'); state.wires.forEach(wire => join(wire.from, wire.to));
    const components = new Map(), byPort = {}, attached = new Set(state.wires.flatMap(wire => [wire.from, wire.to]));
    for (const port of Object.keys(ports)) { const key = find(port); if (!components.has(key)) components.set(key, []); components.get(key).push(port); }
    for (const members of components.values()) { members.sort(); for (const port of members) byPort[port] = members; }
    return { ports, components: [...components.values()], byPort, attached };
  }
  function numericHash(text) { let n = 2166136261; for (const c of text) n = Math.imul(n ^ c.charCodeAt(0), 16777619); return n >>> 0; }
  // Internal callers already own a validated layout. Reuse this projection
  // across stage previews; input validation stays at each public entry point.
  function projection(state) {
    const topo = physical(state), junctions = state.junctions.map(item => ({ id: item.id, name: item.name }));
    const refPorts = { ...SOURCE_PORT }, virtual = new Set(), refsByMembers = new Map(), links = [], pairs = new Set(), usedIds = new Set(junctions.map(item => item.id));
    // Only projection needs these indexes. History and physical cuts can use
    // physical() without preparing neighbors they will never inspect.
    const neighbors = new Map(Object.keys(topo.ports).map(port => [port, []]));
    const wiresByMembers = new Map(topo.components.map(members => [members, []]));
    for (const wire of state.wires) {
      neighbors.get(wire.from).push(wire.to); neighbors.get(wire.to).push(wire.from);
      wiresByMembers.get(topo.byPort[wire.from]).push(wire);
    }
    neighbors.get('ic:neutral').push('ic:common'); neighbors.get('ic:common').push('ic:neutral');
    state.junctions.forEach(item => { refPorts[item.id] = 'junction:' + item.id; });
    const sourcePorts = { ...refPorts };
    function synthetic(members, label) {
      let n = 900000000000 + numericHash(members.join('|')); while (usedIds.has('j' + n)) n++;
      const jid = 'j' + n; usedIds.add(jid); virtual.add(jid); junctions.push({ id: jid, name: label || '布局共用接點' });
      refPorts[jid] = members.find(port => port.startsWith('junction:')) || members.find(port => port === 'ic:common') || members[0]; return jid;
    }
    function link(a, b) {
      const pair = [a, b].sort().join('|'); if (a === b || pairs.has(pair)) return; pairs.add(pair);
      let n = 10000000000 + numericHash(pair); while (links.some(item => item.id === 'l' + n)) n++;
      links.push({ id: 'l' + n, a, b });
    }
    for (const members of topo.components) {
      const refs = members.filter(port => PORT_SOURCE[port] || port.startsWith('junction:')).map(port => PORT_SOURCE[port] || port.slice(9));
      const wired = members.some(port => topo.attached.has(port));
      if (!refs.length && wired) {
        const common = members.includes('ic:common');
        const ref = synthetic(members, common ? 'IC 共用端（未接 N）' : '布局共用接點');
        refs.push(ref);
        // A floating COM still has a real connector. Other equivalent nodes
        // have a diagnostic representative, but no connector of their own.
        if (common) sourcePorts[ref] = 'ic:common';
      }
      if (refs.filter(ref => own(SOURCE_PORT, ref)).length > 1 && !refs.some(ref => !own(SOURCE_PORT, ref))) refs.push(synthetic(members, '布局來源共接點'));
      const logicalParents = new Map(refs.map(ref => [ref, ref]));
      function rootOf(ref) { while (logicalParents.get(ref) !== ref) ref = logicalParents.get(ref); return ref; }
      function logicalLink(a, b) { link(a, b); logicalParents.set(rootOf(b), rootOf(a)); }
      const reference = port => PORT_SOURCE[port] || (port.startsWith('junction:') ? port.slice(9) : null);
      // Retain explicitly drawn junction links (including parallel return paths).
      // Only lamp-chain or IC-common paths need an equivalent schematic link.
      for (const wire of wiresByMembers.get(members)) {
        const a = reference(wire.from), b = reference(wire.to);
        if (a && b && !(own(SOURCE_PORT, a) && own(SOURCE_PORT, b))) logicalLink(a, b);
      }
      function distance(a, b) {
        const target = refPorts[b], queue = [[refPorts[a], 0]], seen = new Set([refPorts[a]]);
        for (let i = 0; i < queue.length; i++) { const [port, hops] = queue[i]; if (port === target) return hops; for (const next of neighbors.get(port) || []) if (!seen.has(next)) { seen.add(next); queue.push([next, hops + 1]); } }
        return Infinity;
      }
      const candidates = [];
      for (let a = 0; a < refs.length; a++) for (let b = a + 1; b < refs.length; b++) if (!(own(SOURCE_PORT, refs[a]) && own(SOURCE_PORT, refs[b]))) candidates.push({ a: refs[a], b: refs[b], hops: distance(refs[a], refs[b]) });
      candidates.sort((a, b) => a.hops - b.hops || a.a.localeCompare(b.a) || a.b.localeCompare(b.b));
      for (const candidate of candidates) if (rootOf(candidate.a) !== rootOf(candidate.b)) logicalLink(candidate.a, candidate.b);
      refsByMembers.set(members, refs);
    }
    function connection(port) {
      if (!topo.attached.has(port)) return null;
      const members = topo.byPort[port], refs = refsByMembers.get(members);
      const chosen = neighbors.get(port).find(end => PORT_SOURCE[end] || end.startsWith('junction:'));
      return chosen ? PORT_SOURCE[chosen] || chosen.slice(9) : refs.find(ref => own(SOURCE_PORT, ref)) || refs[0] || null;
    }
    const graph = G.sanitize({ schemaVersion: 4, profileId: state.profileId, stageIndex: state.stageIndex, powerOn: state.powerOn,
      groups: state.lamps.map(lamp => ({ id: lamp.id, number:lamp.number, name: lamp.name, quantity: lamp.quantity, watts: lamp.watts, connections: { a: connection('lamp:' + lamp.id + ':a'), b: connection('lamp:' + lamp.id + ':b') } })),
      nextId: state.nextLampId, nextLampNumber:state.nextLampNumber, junctions, links, nextJunctionId: Math.max(1, state.nextJunctionId), nextLinkId: 1 });
    return { graph, topo, refPorts, virtual, sourcePorts };
  }
  function toGraph(project) { return projection(sanitize(project).layout).graph; }
  function addWire(state, from, to, attributes = {}) {
    if (from === to || state.wires.some(wire => [wire.from, wire.to].includes(from) && [wire.from, wire.to].includes(to))) return;
    while (state.wires.some(wire => wire.id === 'w' + state.nextWireId)) state.nextWireId++;
    state.wires.push({ id: 'w' + state.nextWireId++, from, to, bends: [], color: null, routeOrigin: 'planned', ...attributes });
  }
  function lampBranchWires(layout, terminal) {
    const fixture = terminal.slice(0, terminal.lastIndexOf(':') + 1);
    return layout.wires.filter(wire => {
      const peer = wire.from === terminal ? wire.to : wire.to === terminal ? wire.from : null;
      return peer && (!peer.startsWith('lamp:') || peer.startsWith(fixture));
    });
  }
  function lampBranchWire(layout, terminal, source) {
    const leads = lampBranchWires(layout, terminal);
    return leads.find(wire => wire.from === source || wire.to === source) || (leads.length === 1 ? leads[0] : null);
  }
  function retargetWire(wire, terminal, source) {
    if (wire.from === terminal) wire.to = source;
    else wire.from = source;
  }
  // A schematic branch edit addresses one physical conductor. Check its
  // identity against the latest layout while keeping remote route/colour edits.
  function editLampBranch(project, terminal, source, expected, confirmedShort = false) {
    const p = sanitize(project), layout = p.layout;
    requireValue(layout.lamps.some(lamp => terminal === 'lamp:' + lamp.id + ':a' || terminal === 'lamp:' + lamp.id + ':b'), '找不到這個燈端，請重新選取。');
    requireValue(own(PORT_SOURCE, source) || source === 'ic:common' ||
      layout.junctions.some(junction => source === 'junction:' + junction.id), '請選擇圖上的實體端子或共接點。');
    const leads = lampBranchWires(layout, terminal);
    const feed = expected && leads.find(wire => wire.id === expected.id &&
      (wire.from === expected.from && wire.to === expected.to || wire.from === expected.to && wire.to === expected.from));
    requireValue(expected ? feed : !leads.length, '這個接腳的支線已變更或無法辨認，請重新選取。');
    if (leads.some(wire => wire.from === source || wire.to === source)) return p;
    if (source === 'box:live') layout.box.hasLive = true;
    L.reviewConnection(layout,terminal,source,feed?.id,confirmedShort);
    if (feed) retargetWire(feed, terminal, source);
    else addWire(layout, source, terminal);
    return sanitize(p);
  }
  // Retain physical branch segments when a load leaves its old terminal.
  function detach(state, port) {
    Object.assign(state, Splice.detach(state, port, L.endpoints(state), L.LIMITS).state);
  }
  function cutLink(state, from, to) {
    if (from === to) {
      const sources = physical(state).byPort[from].filter(port => PORT_SOURCE[port]);
      requireValue(sources.length < 2, '這條是布局接法的等效連接；請到「燈具布局」選擇並拔除實際導線，接線尚未更動。');
      return;
    }
    const direct = state.wires.find(wire => wire.from === from && wire.to === to || wire.from === to && wire.to === from);
    if (direct) { state.wires = state.wires.filter(wire => wire.id !== direct.id); return; }
    const adjacency = new Map(Object.keys(L.endpoints(state)).map(port => [port, []]));
    for (const wire of state.wires) { adjacency.get(wire.from).push({ port: wire.to, wire }); adjacency.get(wire.to).push({ port: wire.from, wire }); }
    adjacency.get('ic:neutral').push({ port: 'ic:common', wire: null }); adjacency.get('ic:common').push({ port: 'ic:neutral', wire: null });
    const seen = new Set([from]), queue = [{ port: from, path: [] }];
    for (let i = 0; i < queue.length; i++) { const node = queue[i]; if (node.port === to) { const first = node.path.find(Boolean); if (first) state.wires = state.wires.filter(wire => wire.id !== first.id); return; }
      for (const edge of adjacency.get(node.port) || []) if (!seen.has(edge.port)) { seen.add(edge.port); queue.push({ port: edge.port, path: [...node.path, edge.wire] }); }
    }
  }
  function applyGraph(project, nextGraph, previousGraph) {
    const p = sanitize(project), next = G.sanitize(nextGraph), currentProjection = projection(p.layout), previous = previousGraph ? G.sanitize(previousGraph) : currentProjection.graph;
    const state = p.layout, priorLayout = {...state}, previousById = new Map(previous.groups.map(group => [group.id, group]));
    checkNewLampIds(state.lamps,next.groups,previous.groups);
    if (next.profileId !== previous.profileId) { state.profileId = next.profileId; state.stageIndex = next.stageIndex; p.powerCycle = null; }
    if (next.powerOn !== previous.powerOn) state.powerOn = next.powerOn;
    if (next.stageIndex !== previous.stageIndex) state.stageIndex = next.stageIndex;
    const removed = previous.groups.filter(group => !next.groups.some(item => item.id === group.id));
    for (const group of removed) for (const side of ['a', 'b']) detach(state, 'lamp:' + group.id + ':' + side);
    state.lamps = state.lamps.filter(lamp => !removed.some(group => group.id === lamp.id));
    const added = next.groups.filter(group => !previousById.has(group.id) && !state.lamps.some(lamp => lamp.id === group.id));
    const positions = state.layoutType === 'custom' && added.length ? L.suggestLampPositions(state, added.length) : [];
    const positionById = new Map(added.map((group, index) => [group.id, positions[index]]));
    for (const group of next.groups) {
      let lamp = state.lamps.find(item => item.id === group.id), before = previousById.get(group.id);
      if (!lamp && !before) { lamp = { id: group.id, number:group.number, name: group.name, quantity: group.quantity, watts: group.watts, ...(positionById.get(group.id) || { x: state.room.width / 2, y: state.room.depth * .65 }) }; state.lamps.push(lamp); }
      if (lamp) for (const key of ['name', 'quantity', 'watts']) if (!before || group[key] !== before[key]) lamp[key] = group[key];
    }
    state.nextLampNumber = next.nextLampNumber;
    preserveLampNumbers(priorLayout,state);
    const oldJ = new Map(previous.junctions.map(item => [item.id, item])), newJ = new Map(next.junctions.map(item => [item.id, item]));
    for (const junction of previous.junctions) if (!newJ.has(junction.id)) {
      if (currentProjection.virtual.has(junction.id)) {
        const port = currentProjection.refPorts[junction.id], members = currentProjection.topo.byPort[port];
        state.wires = state.wires.filter(wire => !members.includes(wire.from));
      } else { state.junctions = state.junctions.filter(item => item.id !== junction.id); state.wires = state.wires.filter(wire => wire.from !== 'junction:' + junction.id && wire.to !== 'junction:' + junction.id); }
    }
    for (const junction of next.junctions) {
      const actual = state.junctions.find(item => item.id === junction.id);
      if (actual && oldJ.has(junction.id) && oldJ.get(junction.id).name !== junction.name) actual.name = junction.name;
      if (!oldJ.has(junction.id) && !actual) { requireValue(state.junctions.length < L.LIMITS.maxJunctions, '實體共接點已達上限，請先移除不用的接點。'); state.junctions.push({ ...junction, x: state.room.width / 2, y: state.room.depth * .35 }); }
    }
    function portFor(ref) {
      if (ref === 'live') state.box.hasLive = true;
      if (SOURCE_PORT[ref]) return SOURCE_PORT[ref];
      if (state.junctions.some(junction => junction.id === ref)) return 'junction:' + ref;
      const port = currentProjection.refPorts[ref];
      requireValue(port, '共接點已在另一頁改動，請重新選擇接點。'); return port;
    }
    const removedLinks = previous.links.filter(link => !next.links.some(item => item.id === link.id && item.a === link.a && item.b === link.b));
    // Resolve physical cuts first. A synthetic zero-length link can disappear
    // as a consequence, but must never claim a cut while leaving its net intact.
    removedLinks.sort((a, b) => Number(currentProjection.refPorts[a.a] === currentProjection.refPorts[a.b]) - Number(currentProjection.refPorts[b.a] === currentProjection.refPorts[b.b]));
    for (const link of removedLinks) {
      const a = currentProjection.refPorts[link.a], b = currentProjection.refPorts[link.b]; if (a && b) cutLink(state, a, b);
    }
    for (const link of next.links) if (!previous.links.some(item => item.id === link.id && item.a === link.a && item.b === link.b)) addWire(state, portFor(link.a), portFor(link.b));
    for (const group of next.groups) {
      const before = previousById.get(group.id); if (!state.lamps.some(lamp => lamp.id === group.id)) continue;
      for (const side of ['a', 'b']) if (!before || group.connections[side] !== before.connections[side]) {
        const target = 'lamp:' + group.id + ':' + side, ref = group.connections[side];
        const to = ref === null ? null : portFor(ref);
        const incident = state.wires.filter(wire => wire.from === target || wire.to === target);
        if (to && to !== target && incident.length === 1) {
          const wire = incident[0];
          retargetWire(wire, target, to);
          continue;
        }
        detach(state, target); if (to) addWire(state, to, target);
      }
    }
    state.nextLampId = Math.max(state.nextLampId, next.nextId); state.nextJunctionId = Math.max(state.nextJunctionId, next.nextJunctionId);
    if (next.groups.length !== previous.groups.length && state.layoutType !== 'custom') p.layout = L.setLayout(state, state.layoutType);
    return sanitize(p);
  }
  function fromGraph(graph, baseProject) {
    const clean = G.sanitize(graph), base = baseProject ? sanitize(baseProject) : fromLayout(L.defaultState()), old = base.layout;
    const layout = L.setLampCount(L.defaultState(), clean.groups.length);
    layout.room = clone(old.room); layout.box = clone(old.box); layout.ic = clone(old.ic); layout.layoutType = old.layoutType;
    if (old.placement) layout.placement = clone(old.placement);
    const positioning = L.setLampCount(L.defaultState(), clean.groups.length);
    positioning.room = clone(old.room); positioning.box = clone(old.box); positioning.ic = clone(old.ic);
    positioning.lamps.forEach(lamp => { lamp.x = old.room.width / 2; lamp.y = old.room.depth / 2; });
    const positions = L.setLayout(positioning, old.layoutType === 'custom' ? 'double' : old.layoutType).lamps;
    layout.lamps = clean.groups.map((group, index) => { const previous = old.lamps.find(item => item.id === group.id); return { id: group.id, number:group.number, name: group.name, quantity: group.quantity, watts: group.watts, x: previous ? previous.x : positions[index].x, y: previous ? previous.y : positions[index].y }; });
    layout.nextLampNumber = clean.nextLampNumber;
    layout.junctions = clean.junctions.map((junction, index) => { const previous = old.junctions.find(item => item.id === junction.id); return { ...junction, x: previous ? previous.x : old.room.width * (index + 1) / (clean.junctions.length + 1), y: previous ? previous.y : old.room.depth * .35 }; });
    layout.wires = []; layout.profileId = clean.profileId; layout.powerOn = clean.powerOn; layout.stageIndex = clean.stageIndex; layout.nextLampId = Math.min(clean.nextId, 999999000); layout.nextJunctionId = Math.min(clean.nextJunctionId, 999999000); layout.nextWireId = 1;
    if (clean.groups.some(group => Object.values(group.connections).includes('live')) || clean.links.some(link => link.a === 'live' || link.b === 'live')) layout.box.hasLive = true;
    addWire(layout, 'box:control', 'ic:red'); addWire(layout, 'box:neutral', 'ic:neutral');
    const ref = value => SOURCE_PORT[value] || 'junction:' + value;
    clean.links.forEach(link => addWire(layout, ref(link.a), ref(link.b)));
    clean.groups.forEach(group => { for (const side of ['a', 'b']) if (group.connections[side]) addWire(layout, ref(group.connections[side]), 'lamp:' + group.id + ':' + side); });
    base.layout = L.sanitize(layout); base.powerCycle = null; return sanitize(base);
  }
  // Older view-only callers pass an already projected panel without a room record.
  // A split map cannot describe one controller feed and therefore supplies no power.
  function controllerFeed(project) {
    if (project.rooms) return roomRecord(project,project.activeRoomId).branchId;
    if (own(project,'branchId')) return project.branchId;
    const values = project.panel?.assignments || {};
    const feeds = new Set(project.layout.lamps.map(lamp => own(values,lamp.id) ? values[lamp.id] : null));
    return feeds.size === 1 ? [...feeds][0] : null;
  }
  // Test local loads under prospective supply. Evaluating them only after the RCD
  // opens would remove the current that caused the trip. The panel tests whether
  // the candidate branch has a complete circuit and which RCD poles it uses.
  function loadedRoomBranches(project, panel, stageIndex, powerOn) {
    const loaded = new Map();
    if (!panel.devices.some(device => device.kind === 'rcd' && device.on)) return loaded;
    const rooms = project.rooms || [{branchId:controllerFeed(project)}];
    for (const room of rooms) {
      if (!room.branchId) continue;
      const layout = room.saved?.layout || project.layout;
      const result = L.evaluate(layout, room.saved ? undefined : stageIndex, room.saved ? undefined : powerOn);
      for (const lamp of result.lamps) {
        if (lamp.isOn !== true || lamp.watts === 0) continue;
        const demand = loaded.get(room.branchId) || {knownWatts:0,unknownGroups:0};
        if (lamp.watts == null) demand.unknownGroups++;
        else demand.knownWatts += lamp.watts * lamp.quantity;
        loaded.set(room.branchId,demand);
      }
    }
    return loaded;
  }
  function correctLegacyRcdState(project) {
    let panel = project.panel;
    for (const device of project.panel?.devices || []) {
      if (device.kind !== 'rcd' || device.on || !device.tripped || device.tripReason !== 'rcd-neutral-bypass') continue;
      const closed = Panel.toggle(Panel.toggle(panel, device.id), device.id);
      if (!Panel.hasLoadedDoubleSwap(closed, device.id, loadedRoomBranches(project, closed))) continue;
      // Do not re-energize a branch or a second device into a current fault.
      const trial = settleRoomProtection({...project, panel:closed});
      if (trial.panel === closed) panel = closed;
    }
    return panel === project.panel ? project : {...project,panel};
  }
  function migrateLegacyRcdProtection(project) {
    const corrected = correctLegacyRcdState(project);
    const history = project.history;
    if (!history) return corrected;
    const hasLegacyValue = value => value === 'rcd-neutral-bypass' ||
      value && typeof value === 'object' && Object.values(value).some(hasLegacyValue);
    if (corrected === project && !history.entries.some(e => e.changes.some(c => c.path[0] === 'panel' &&
        (hasLegacyValue(c.before) || hasLegacyValue(c.after))))) return corrected;

    // Reconstruct journal states on either side of the saved cursor using
    // their original expectations. Only panel deltas affected by an old trip
    // are rebased. Whole-project replacement retains its whole-panel boundary.
    const entries = history.entries.slice();
    for (const forward of [false, true]) {
      let original = project, fixed = corrected;
      for (let i = forward ? history.cursor : history.cursor-1; i >= 0 && i < entries.length; i += forward ? 1 : -1) {
        const entry = history.entries[i];
        let next, restored;
        try {
          next = applyTimeline(original, entry, forward, false);
          restored = correctLegacyRcdState(next);
        } catch {
          // Preserve an existing incompatible historical boundary and its
          // original conflict, without blocking the rest of the imported plan.
          break;
        }
        if (fixed !== original || restored !== next) {
          const before = panelHardware(forward ? fixed.panel : restored.panel);
          const after = panelHardware(forward ? restored.panel : fixed.panel);
          const changes = entry.changes.filter(c => c.path[0] !== 'panel');
          if (!same(before, after)) {
            if (entry.changes.some(c => c.path.length === 1 && c.path[0] === 'panel')) {
              changes.push({path:['panel'],...(before?{before}:{}),...(after?{after}:{})});
            } else {
              changes.push(...documentDelta({panel:before},{panel:after}));
            }
          }
          entries[i] = changes.length ? {...entry,changes} : null;
        }
        original = next;
        fixed = restored;
      }
    }
    if (entries.every((e,i) => e === history.entries[i])) return corrected;
    const {history:originalHistory,...result} = corrected;
    const remaining = entries.filter(Boolean);
    if (remaining.length) result.history = cleanHistory({entries:remaining,cursor:entries.slice(0,history.cursor).filter(Boolean).length});
    return result;
  }
  function settleRoomProtection(project) {
    if (!project.panel) return project;
    const shorted = new Map();
    for (const room of project.rooms || [{branchId:controllerFeed(project)}]) {
      if (!room.branchId || shorted.has(room.branchId)) continue;
      const layout = room.saved?.layout || project.layout;
      // Only physically joined conductors can fault. The wall switch and IC
      // select the live sources; the panel checks the real feed and return.
      if (!L.hasConductorTie(layout)) continue;
      const fault = L.evaluate(layout).conductorShorts.find(s=>s.enabled);
      if (fault) shorted.set(room.branchId,fault.reasonCode);
    }
    project.panel=Panel.settleBranchShorts(project.panel,shorted);
    project.panel=Panel.settleRcdTrips(project.panel,loadedRoomBranches(project,project.panel));
    return project;
  }
  function panelSupply(project, panel = project.panel, stageIndex, powerOn) {
    return panel && Panel.evaluate(panel, loadedRoomBranches(project,panel,stageIndex,powerOn));
  }
  function evaluateLayout(project, stageIndex, powerOn) {
    return evaluateRoom(project.layout, controllerFeed(project), project.panel, panelSupply(project,project.panel,stageIndex,powerOn), stageIndex, powerOn);
  }
  function shortCircuitCause(reason) {
    return reason==='panel-neutral-short' ? '配電盤分路出線與 N 短路' : L.shortCircuitCause(reason);
  }
  function shortConnectionWarning(project, branchIds = [controllerFeed(project)]) {
    const branches = (project.panel?.devices || []).filter(d => d.kind === 'branch' && branchIds.includes(d.id));
    const affected = branches.map(d => '「' + d.name + '」').join('、');
    return '這條線會讓火線與 N 短路。' + (affected
      ? '通電時，分路' + affected + '會跳脫。'
      : '接上分路並通電時，該分路會跳脫。') + '這次接線可以復原。';
  }
  function neutralLiveWarning(feed) {
    if (!feed?.neutralLive) return '';
    if (feed.reversed) return '極性接反，燈具側 N 帶電（110 V）。';
    return (feed.openInputReversed ? '進線 L/N 接反，' : '')+'燈具側 N 仍帶電（110 V）。';
  }
  function shortTripMessage(reason) {
    return shortCircuitCause(reason)+'，分路斷路器已跳脫，下游不供電。請檢查接線後手動復歸。';
  }
  function evaluateRoom(layout, branchId, panel, supply, stageIndex, powerOn) {
    const feed = supply?.branchSupply[branchId];
    const live = !!feed?.lineLive, neutral = !!feed?.returnReady, reversed = !!feed?.reversed;
    const lampSupplied = () => !!feed?.powered;
    const branch = !live && branchId && panel?.devices.find(device => device.kind === 'branch' && device.id === branchId);
    const shortTrip = branch && Panel.isBranchShort(branch);
    const result = L.evaluate(layout, stageIndex, powerOn, { live:live || reversed, neutral:neutral || reversed,
      reversed, neutralLive:!!feed?.neutralLive, isolatedByShortTrip:!!shortTrip && !feed?.powered, lampSupplied });
    const unassigned = '未指派・不亮';
    const trip = supply?.branchRcdTrip[branchId];
    const branchOff = branch?.on === false && !branch.tripped && !supply?.fault && !trip;
    const rcdReasons = {
      'rcd-line-bypass':'部分負載的 L 繞過漏電斷路器的 L 極，回流經過 N 極，L、N 電流不平衡。',
      'rcd-neutral-parallel':'負載 N 有並聯回線，部分回流繞過這顆漏電斷路器，兩極電流不平衡。',
      'rcd-line-parallel':'負載 L 有並聯路徑，部分供電繞過這顆漏電斷路器，兩極電流不平衡。',
      'rcd-current-direction':'兩極的負載電流方向無法互相抵消，漏電斷路器已動作。'
    };
    const polarity = neutralLiveWarning(feed);
    const manualOff = branchOff ? '分路已關閉。' : feed?.openMain
      ? (feed.lineLive || feed.neutralLive ? '總開關已關閉。' : '總開關已關閉，分路未供電。') : '';
    const status = !branchId || !supply ? unassigned : supply.fault ? '配電盤有接線衝突，請檢查盤內接線。'
      : shortTrip ? shortTripMessage(branch.tripReason)
      : trip ? trip.deviceName + ' 已跳脫。' +
        (rcdReasons[trip.reasonCode] || '負載電流未經同一顆漏電斷路器的 N 極回流，L 與 N 電流不平衡。') +
        (neutral ? '' : '照明 N 回路中斷。') + (live ? '此分路 L 仍帶電。' : '此分路 L 已斷電。')
      : polarity ? manualOff
      : !neutral ? '配電盤的照明 N 回路尚未接通。' + (live ? '此分路 L 仍帶電。' : manualOff)
      : manualOff || '配電盤分路未供電。';
    const message = status + polarity;
    if (shortTrip) {result.panelShortTrip = true;result.panelShortReason = branch.tripReason;}
    if (branchOff) result.panelBranchOff = true;
    if (trip) result.panelRcdTrip = trip;
    result.upstreamLive = live;
    result.panelFeedOff = !lampSupplied();
    result.upstreamNeutral = !!feed && !supply.fault && supply.neutralPorts.has(branchId+':out') && !supply.earthPorts.has(branchId+':out');
    if (polarity) result.polarityWarning = polarity;
    if (result.panelFeedOff) result.panelMessage = message;
    for (const lamp of result.lamps) {
      if (lampSupplied(lamp.id)) continue;
      lamp.panelPowered = false;
      lamp.panelUnassigned = branchId == null || !supply;
      if (shortTrip) {
        Object.assign(lamp,{isOn:false,status:'off',voltageAcross:null,reasonCode:branch.tripReason,reason:message});
      } else if (lamp.status === 'on' || lamp.status === 'off') {
        lamp.isOn = false;
        lamp.status = 'off';
        lamp.voltageAcross = null;
        lamp.reasonCode = lamp.panelUnassigned ? 'panel-unassigned' : trip?.reasonCode || 'panel-feed-off';
        lamp.reason = lamp.panelUnassigned ? unassigned : message;
      } else if (lamp.panelUnassigned) {
        // Keep the wiring diagnosis visible alongside the missing branch supply.
        lamp.isOn = false;
        lamp.reason = unassigned + '。' + lamp.reason;
      } else if (trip) {
        lamp.reason += ' ' + message;
      }
    }
    result.litCount = result.lamps.filter(lamp => lamp.isOn === true).length;
    result.indeterminateCount = result.lamps.filter(lamp => lamp.isOn === null).length;
    return result;
  }
  function panelLampDemand(project, panel = project.panel) {
    if (!panel) return {};
    const loads = Object.fromEntries(panel.devices.filter(device => device.kind === 'branch')
      .map(branch => [branch.id, { knownWatts: 0, unknownGroups: 0 }]));
    const rooms = project.rooms || [{branchId:controllerFeed(project)}];
    const supply = panelSupply(project,panel);
    for (const room of rooms) {
      const branch = loads[room.branchId];
      if (!branch) continue;
      const layout = room.saved?.layout || project.layout;
      const result = evaluateRoom(layout,room.branchId,panel,supply);
      for (const lamp of result.lamps) {
        if (lamp.panelPowered === false || lamp.isOn === false || lamp.watts === 0) continue;
        if (lamp.isOn === true && lamp.watts !== null) branch.knownWatts += lamp.watts * lamp.quantity;
        else branch.unknownGroups++;
      }
    }
    return loads;
  }
  function stageSummaryLayout(project) {
    return L.stagesFor(project.layout).map((_, index) => evaluateLayout(project, index, true));
  }
  function evaluateGraph(project, stageIndex, powerOn) {
    const p = sanitize(project);
    const index = stageIndex === undefined ? p.layout.stageIndex : stageIndex, on = powerOn === undefined ? p.layout.powerOn : powerOn;
    return evaluateProjected(p, projection(p.layout), index, on);
  }
  function evaluateProjected(project, projected, index, on) {
    const graph = projected.graph, physicalResult = evaluateLayout(project, index, on), result = G.evaluate(graph, index, on);
    const knownOutputs = ['white', 'blue', 'yellow'];
    result.panelFeedOff = physicalResult.panelFeedOff;
    result.panelShortTrip = physicalResult.panelShortTrip === true;
    result.panelShortReason = physicalResult.panelShortReason;
    result.polarityWarning = physicalResult.polarityWarning;
    if (physicalResult.panelMessage) result.panelMessage = physicalResult.panelMessage;
    if (physicalResult.panelRcdTrip) result.panelRcdTrip = physicalResult.panelRcdTrip;
    result.controllerPowered = physicalResult.controllerPowered; result.controllerWiring = physicalResult.controllerWiring;
    result.wallSwitchBypassed = physicalResult.wallSwitchBypassed;
    result.activeChannels = physicalResult.activeOutputs.map(port => PORT_SOURCE[port]);
    result.groups = result.groups.map(group => {
      const lamp = physicalResult.lamps.find(item => item.id === group.id);
      const inputMissing = lamp.reasonCode === 'controller-input-missing';
      const wiringStatus = lamp.reasonCode === 'live-output-to-line' ? group.wiringStatus
        : inputMissing && group.wiringStatus === 'valid' ? 'valid' : lamp.status === 'fault' ? 'source-conflict' : lamp.status === 'same-node' ? 'same-source'
        : lamp.status === 'indeterminate' ? group.wiringStatus === 'valid' ? 'valid' : group.wiringStatus === 'crossed-outputs' ? 'crossed-outputs' : 'complex-network'
        : lamp.status === 'incomplete' ? group.wiringStatus === 'floating-return' ? 'floating-return' : 'incomplete' : 'valid';
      const channel = group.channel || (lamp.source && PORT_SOURCE[lamp.source]) || null;
      const terminalStates = {};
      for (const side of ['a', 'b']) { const port = physicalResult.ports['lamp:' + group.id + ':' + side]; terminalStates[side] = { nodeId: port.nodeId, potential: port.potential, nominalVolts: port.nominalVolts, label: port.potentialLabel, detail: port.detail }; }
      return { ...group, wiringStatus, channel, supplyKind: knownOutputs.includes(channel) ? 'ic' : channel ? 'direct' : null,
        status: inputMissing ? 'controller-feed' : lamp.isOn === null && physicalResult.controllerPowered === null && group.supplyKind === 'ic' && group.wiringStatus === 'valid' ? 'controller-feed-unknown' : lamp.status === 'incomplete' && group.wiringStatus === 'floating-return' ? 'floating-return' : lamp.status === 'indeterminate' ? 'affected-output' : lamp.status === 'same-node' ? 'same-source' : lamp.status === 'fault' ? 'source-conflict' : lamp.status,
        isOn: lamp.isOn, panelUnassigned: !!lamp.panelUnassigned, reason: lamp.reason, reasonCode: lamp.reasonCode, voltageAcross: lamp.voltageAcross, terminalStates,
        current: lamp.isOn === null ? 'unknown' : lamp.isOn ? 'expected' : 'none' };
    });
    const groups = result.groups, mergeCurrent = (a, b) => a === 'unknown' || b === 'unknown' ? 'unknown' : a === 'expected' || b === 'expected' ? 'expected' : 'none';
    const physicalNets = {}, nets = {}, oldElectrical = result.electrical;
    for (const [ref, portId] of Object.entries(projected.refPorts)) {
      const port = physicalResult.ports[portId];
      if (!port) {
        // A box without a permanent-live terminal still has an upstream line
        // before the wall switch. The graph alone cannot know its breaker.
        const net = clone(oldElectrical.nets[ref]);
        if (ref === 'live' && physicalResult.upstreamNeutral) Object.assign(net,{
          drive:'reference',potential:'neutral',nominalVolts:0,label:'接到電源 N · 0 V',detail:physicalResult.polarityWarning
        });
        else if (ref==='live' && !physicalResult.upstreamLive) Object.assign(net,{
          drive:'floating',potential:'unknown',nominalVolts:null,label:'上游未供電',
          detail:physicalResult.panelMessage,current:'none'
        });
        nets[ref] = net;
        continue;
      }
      const actual = physicalResult.nets[port.nodeId];
      if (!physicalNets[port.nodeId]) {
        const members = Object.entries(projected.refPorts).filter(([, id]) => physicalResult.ports[id] && physicalResult.ports[id].nodeId === port.nodeId).map(([ref]) => ref);
        const terminals = [];
        for (const group of groups) for (const terminal of ['a', 'b']) if (physicalResult.ports['lamp:' + group.id + ':' + terminal].nodeId === port.nodeId && projected.topo.attached.has('lamp:' + group.id + ':' + terminal)) terminals.push({ groupId: group.id, terminal });
        const current = terminals.reduce((value, terminal) => mergeCurrent(value, groups.find(group => group.id === terminal.groupId).current), actual.potential === 'fault' ? 'unknown' : 'none');
        physicalNets[port.nodeId] = { id: ref, nodeId: port.nodeId, members, sources: actual.sources.map(source => PORT_SOURCE[source]).filter(Boolean), drive: actual.potential === 'live' ? 'active' : actual.potential === 'neutral' ? 'reference' : 'floating', potential: actual.potential, nominalVolts: actual.nominalVolts, label: actual.label, detail: actual.detail, terminals, directTerminals: terminals, current };
      }
      nets[ref] = { ...physicalNets[port.nodeId], id: ref };
    }
    const actualInput = portId => { const port = physicalResult.ports[portId]; return { id: portId, nodeId: port.nodeId, potential: port.potential, nominalVolts: port.nominalVolts, label: port.potentialLabel, detail: port.detail, current: physicalResult.controllerPowered === null ? 'unknown' : 'none' }; };
    const outputCurrent = groups.filter(group => group.supplyKind === 'ic').reduce((current, group) => mergeCurrent(current, group.current), 'none');
    const controllerInputCurrent = physicalResult.controllerPowered === null ? 'unknown' : physicalResult.controllerPowered ? outputCurrent : 'none';
    const redActual = actualInput('ic:red'), blackActual = actualInput('ic:neutral');
    if (physicalNets[redActual.nodeId]) { physicalNets[redActual.nodeId].current = mergeCurrent(physicalNets[redActual.nodeId].current, controllerInputCurrent); for (const ref of physicalNets[redActual.nodeId].members) nets[ref].current = physicalNets[redActual.nodeId].current; }
    const links = {};
    for (const link of graph.links) {
      const net = nets[link.a], baseline = oldElectrical.links[link.id];
      links[link.id] = { ...link, nodeId: net.nodeId, net: net.nodeId, potential: net.potential, nominalVolts: net.nominalVolts, label: net.label, detail: net.detail,
        current: net.current === 'none' ? 'none' : physicalResult.controllerWiring === 'ready' && physicalResult.controllerPowered === oldElectrical.controllerPowered && baseline ? baseline.current : 'unknown' };
    }
    const controlMembers = projected.topo.byPort['box:control'];
    let controlDemand = groups.reduce((current, group) => ['a', 'b'].some(side => controlMembers.includes('lamp:' + group.id + ':' + side)) ? mergeCurrent(current, group.current) : current, 'none');
    if (controlMembers.includes('ic:red') || controlMembers.includes('ic:neutral') || controlMembers.includes('ic:common')) controlDemand = mergeCurrent(controlDemand, controllerInputCurrent);
    const wallSwitchCurrent = !on ? 'none' : physicalResult.wallSwitchBypassed ? nets.switchedLive.current === 'none' ? 'none' : 'unknown' : nets.switchedLive.potential === 'fault' ? 'unknown' : controlDemand;
    result.electrical = { model: 'canonical-physical-topology', nets, physicalNets, links, faults: physicalResult.faults,
      inputs: { upstreamLive: { ...nets.live }, switchedLive: { ...nets.switchedLive }, neutral: { ...nets.neutral }, controllerInput: redActual, controllerNeutral: blackActual },
      controllerPowered: physicalResult.controllerPowered, controllerWiring: physicalResult.controllerWiring, wallSwitchBypassed: physicalResult.wallSwitchBypassed,
      affectedOutputs: knownOutputs.filter(channel => ['fault', 'possible-live', 'backfeed'].includes(nets[channel].potential) || groups.some(group => group.channel === channel && group.isOn === null)),
      backfeedOutputs: knownOutputs.filter(channel => nets[channel].potential === 'backfeed'), currentLegend: oldElectrical.currentLegend,
      controllerInputCurrent, controllerNeutralCurrent: physicalResult.controllerPowered === false ? 'none' : 'unknown',
      wallSwitchCurrent,
      inputConnections: { red: projected.topo.byPort['ic:red'].includes('box:control'), neutral: projected.topo.byPort['ic:neutral'].includes('box:neutral') } };
    result.litGroupCount = groups.filter(group => group.isOn === true).length;
    result.litLampCount = groups.reduce((sum, group) => sum + (group.isOn === true ? group.quantity : 0), 0);
    const count = status => groups.filter(group => group.wiringStatus === status).length;
    Object.assign(result, { validGroupCount: count('valid'), incompleteGroupCount: count('incomplete'), sameSourceGroupCount: count('same-source'), crossedGroupCount: count('crossed-outputs'), floatingGroupCount: count('floating-return'), complexGroupCount: count('complex-network'), faultGroupCount: count('source-conflict'), affectedGroupCount: groups.filter(group => group.status === 'affected-output').length, indeterminateGroupCount: groups.filter(group => group.isOn === null).length });
    result.invalidGroupCount = groups.length - result.validGroupCount; result.unassessedGroupCount = result.indeterminateGroupCount;
    result.liveWatts = groups.reduce((sum, group) => sum + (group.isOn === true && group.powerWatts !== null ? group.powerWatts : 0), 0);
    result.unknownLiveGroups = groups.filter(group => group.isOn === true && group.powerWatts === null).length;
    result.directLiveWatts = groups.reduce((sum, group) => sum + (group.isOn === true && group.supplyKind === 'direct' && group.powerWatts !== null ? group.powerWatts : 0), 0);
    // Ratings are connected nameplate loads, independent of whether the current
    // stage is powered. G's topology projection retains those branch assignments.
    result.physical = physicalResult;
    return result;
  }
  function projectedStages(project, projected) {
    return L.stagesFor(project.layout).map((_, index) => evaluateProjected(project, projected, index, true));
  }
  function stageSummaryGraph(project) {
    const p = sanitize(project);
    return projectedStages(p, projection(p.layout));
  }
  function graphResults(project) {
    const p = sanitize(project), { layout } = p, projected = projection(layout), stages = projectedStages(p, projected);
    return { current: layout.powerOn ? stages[layout.stageIndex] : evaluateProjected(p, projected, layout.stageIndex, false), stages, sourcePorts: projected.sourcePorts };
  }
  function parseSaved(raw, parser) {
    if (raw == null) return { kind: 'missing' };
    try { return { kind: 'valid', value: parser(JSON.parse(raw)) }; }
    catch (error) { return { kind: 'invalid', raw: String(raw), message: error.message || '存檔格式不正確。' }; }
  }
  function readSaved(storage, key, parser) {
    if (!storage) return { kind: 'unavailable', raw: null, message: '目前無法使用瀏覽器儲存空間。' };
    try { return parseSaved(storage.getItem(key), parser); }
    catch (error) { return { kind: 'unavailable', raw: null, message: error.message || '無法讀取瀏覽器存檔。' }; }
  }
  function newerProject(current, candidate) {
    if (!candidate || candidate.id !== current.id) return current;
    return candidate.revision > current.revision || candidate.revision === current.revision && candidate.updatedAt > current.updatedAt ? candidate : current;
  }
  function revisionKey(project) {
    // Callers already hold a validated snapshot; reading its revision must not
    // revalidate every lamp and conductor during routine status rendering.
    return JSON.stringify([project.id, project.resetToken || '', project.revision, project.updatedAt]);
  }
  function checkImportRevision(revision) {
    requireValue(revision < Number.MAX_SAFE_INTEGER - 1, '專案版本已達可儲存上限，匯入後無法保留下一個版本。');
  }
  function advanceVersion(next, ...previous) {
    const baselines = [next, ...previous.filter(Boolean)];
    const highest = Math.max(...baselines.map(value => value.revision));
    let timestamp = Date.now();
    if (highest === Number.MAX_SAFE_INTEGER) {
      // Existing snapshots at the integer ceiling remain editable. Readers
      // already order equal revisions by updatedAt, even across restarts.
      const priorTime = Math.max(...baselines.filter(value => value.revision === highest).map(value => value.updatedAt));
      if (timestamp <= priorTime) timestamp = priorTime + 1;
      requireValue(Number.isFinite(timestamp) && timestamp > priorTime, '專案時間紀錄已達上限，無法安全提交變更。');
    }
    next.revision = highest === Number.MAX_SAFE_INTEGER ? highest : highest + 1;
    next.updatedAt = timestamp;
  }
  function open(options = {}) {
    const environment = options.environment || (typeof window !== 'undefined' ? window : null);
    let host = null;
    try { if (environment && environment.parent !== environment) host = environment.parent.LightingProjectHost; } catch (_) { /* Separate origin uses persisted shared projects. */ }
    if (host && !options.isHost) {
      const listeners = new Set();
      // The child controller owns the room it opened. A delayed save from a
      // frame being replaced must not edit a different room with matching lamp IDs.
      const openedRoomId = host.get().activeRoomId;
      let roomClosed = false;
      const child = { roomAtOpen: openedRoomId, get roomClosed() { return roomClosed; }, get: () => host.get(), status: host.status,
        update: fn => host.update(fn, child), replace: value => host.replace(value, child),
        edit: (meta,fn) => host.edit(meta,fn,child), getHistory: () => host.getHistory(),
        startProject: (kind,expected,view) => host.startProject(kind,expected,view,child),
        undo: expected => host.undo(expected,child), redo: expected => host.redo(expected,child),
        needsSave: () => host.needsSave(), markExported: (value, file) => host.markExported(value, file),
        forExport: value => host.forExport(value),
        importProject: (value, expected) => host.importProject(value, expected, child),
        importUndoStatus: () => host.importUndoStatus(), importUndo: () => host.importUndo(), restoreImport: expected => host.restoreImport(expected, child),
        saveConflict: () => host.saveConflict(),
        resolveSaveConflict: (token,choice) => host.resolveSaveConflict(token,choice,child),
        storageRecovery: () => host.storageRecovery(),
        subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn); },
        useLegacyLayout: () => host.useLegacyLayout(child),
        destroy: () => unsubscribe() };
      const unsubscribe = host.subscribe((project, meta) => {
        if (project.activeRoomId !== openedRoomId) {
          roomClosed = true;
          unsubscribe();
          return;
        }
        if (!meta || meta.source !== child) listeners.forEach(fn => fn(clone(project), meta));
      });
      environment.addEventListener?.('pagehide', unsubscribe, {once:true});
      return child;
    }
    let storage = options.storage, storageAccessError = null;
    if (storage === undefined) try { storage = environment && environment.localStorage; } catch (error) { storage = null; storageAccessError = error; }
    const status = { shared: Boolean(options.isHost), persistent: false, migrationNote: '', legacyLayoutAvailable: false,
      recovery: { available: false, blocked: false, count: 0, message: '' } };
    const listeners = new Set(), ownOrigin = id();
    // A downloaded document owns its embedded project. Separate downloaded
    // projects may share an origin without becoming one mutable "active" file.
    const scopedProject = Boolean(options.initialProject);
    const projectKey = projectId => PROJECT_STORAGE_PREFIX + projectId;
    const choiceKey = projectId => projectKey(projectId) + ':legacy-choices';
    let cachedChoices = null;
    const primaryKey = value => scopedProject ? projectKey(value.id) : STORAGE;
    const protectedKeys = new Map(), recoveryEntries = [];
    function observe(key, result, relevant = true) {
      if (!relevant) return result.kind === 'valid' ? result.value : null;
      if (result.kind === 'invalid' || result.kind === 'unavailable' && (storage || storageAccessError)) {
        protectedKeys.set(key, result.kind);
        // Keep exact, isolated copies for recovery even after a later external
        // repair. Repeated reads must neither grow the report nor lose raw data.
        if (!recoveryEntries.some(entry => entry.key === key && entry.kind === result.kind && entry.raw === result.raw)) {
          recoveryEntries.push({ key, kind: result.kind, message: result.message, raw: result.raw });
        }
      } else protectedKeys.delete(key);
      return result.kind === 'valid' ? result.value : null;
    }
    function readValue(key, parser, relevant = true) {
      const result = storageAccessError
        ? { kind: 'unavailable', raw: null, message: storageAccessError.message || '無法存取瀏覽器儲存空間。' }
        : readSaved(storage, key, parser);
      return observe(key, result, relevant);
    }
    let lastReadableActive = null, failedActiveSnapshot = null, unreadableActiveId = null;
    function observeActive(value) {
      lastReadableActive = value;
      // A later active value (including an explicit removal) is a new external
      // decision. Only the unchanged value left behind by a failed write is
      // prevented from rolling an in-memory import back to its predecessor.
      if (failedActiveSnapshot && !same(value, failedActiveSnapshot)) failedActiveSnapshot = null;
    }
    function readActive() {
      const value = readValue(STORAGE,raw => {
        const candidate = sanitize(raw);
        try { return committedSave(candidate); }
        catch (error) { unreadableActiveId = candidate.id; throw error; }
      }, !scopedProject);
      if (value || !protectedKeys.has(STORAGE)) observeActive(value);
      return value;
    }
    const unchangedFailedActive = value => !scopedProject && failedActiveSnapshot && same(value, failedActiveSnapshot);
    function projectParser(projectId) {
      return raw => { const value = sanitize(raw); requireValue(value.id === projectId, '存檔與儲存位置的專案識別碼不一致。'); return value; };
    }
    const savedProject = projectId => readValue(projectKey(projectId),raw => committedSave(projectParser(projectId)(raw)));
    const legacyStorage = version => 'ws5003-lighting-project-v' + version;
    const legacyArchive = (version, projectId) => readValue(legacyStorage(version) + ':project:' + projectId, projectParser(projectId));
    const saved = readActive() || (!scopedProject && unreadableActiveId ?
      savedProject(unreadableActiveId) || readChoices(unreadableActiveId).fallback : null);
    let project = options.initialProject ? sanitize(options.initialProject) : null, importCheckpoint = null, migratedProject = false;
    status.embeddedProjectId = project?.id || null;
    // An export receipt belongs to this live shared workspace, not project JSON.
    // Every child reads the same receipt; a later revision needs another save.
    let exportedRevision = null;
    let unsavedWrite = null;
    if (project) {
      const archived = savedProject(project.id) || (protectedKeys.has(projectKey(project.id)) && readChoices(project.id).fallback);
      const current = saved?.id === project.id ? newerProject(saved, archived) : archived;
      if (current) {
        // A legacy HTML snapshot may have accumulated a larger revision in an
        // older client after migration. Its version counter cannot supersede
        // a newer-format save that owns room or panel data. Current snapshots
        // compete normally with their own current-version saved project.
        project = options.initialProject.schemaVersion === SCHEMA_VERSION ? newerProject(project, current) : current;
      } else if (LEGACY_VERSIONS.includes(options.initialProject.schemaVersion)) {
        for (const version of LEGACY_VERSIONS) {
          const active = readValue(legacyStorage(version), sanitize, false);
          const archive = legacyArchive(version, project.id);
          const matching = active?.id === project.id ? newerProject(active, archive) : archive;
          if (version === options.initialProject.schemaVersion) { project = newerProject(project, matching); break; }
          if (matching) { project = matching; break; }
        }
        migratedProject = true;
      }
    } else if (saved) project = newerProject(saved, savedProject(saved.id));
    else {
      for (const version of LEGACY_VERSIONS) {
        const active = readValue(legacyStorage(version), sanitize);
        if (!active) continue;
        // An embedded HTML may have migrated the archive before an unscoped
        // workspace first opens. Prefer a newer-format archive to old revisions.
        project = savedProject(active.id);
        if (!project) {
          for (const archiveVersion of LEGACY_VERSIONS) {
            const archived = legacyArchive(archiveVersion, active.id);
            if (archiveVersion === version) { project = newerProject(active, archived); break; }
            if (archived) { project = archived; break; }
          }
          migratedProject = true;
        }
        break;
      }
    }
    if (migratedProject) status.migrationNote = '已載入舊版專案；新版使用獨立保存位置，舊版存檔保留不變。';
    // Legacy files are still available for explicit migration. A damaged,
    // unrelated old file must not put a successfully loaded project in recovery.
    const needsFallback = !project;
    const legacyLayout = readValue('ws5003-lighting-layout-v1', L.sanitize, needsFallback);
    const legacyGraph = readValue('ws5003-physical-wiring-v2', G.sanitize, needsFallback);
    // Only the host presents the first-use screen. A stock template is a
    // temporary preview until an explicit choice or import succeeds.
    status.needsWelcome=Boolean(options.isHost && !project && !legacyLayout && !legacyGraph && !recoveryEntries.length);
    if (!project && legacyGraph) {
      project = fromGraph(legacyGraph, legacyLayout ? fromLayout(legacyLayout) : undefined);
      status.migrationNote = legacyLayout ? '已將舊接線圖的接法套用到相同燈具的舊布局位置。舊布局接線仍保留，可改用「沿用舊布局接線」。' : '已升級舊接線圖；燈具位置可在布局頁調整。';
    } else if (!project && legacyLayout) project = fromLayout(legacyLayout);
    else if (!project && options.fallbackProject) {
      // A source preset initializes a new workspace only after saved projects and legacy data have been considered.
      const preset = sanitize({ ...options.fallbackProject, revision: 0, resetToken: '', updatedAt: Date.now(), powerCycle: null });
      project = assignProjectId(preset, id());
    } else if (!project && options.fallbackGraph) project = fromGraph(options.fallbackGraph, options.fallbackLayout ? fromLayout(options.fallbackLayout) : undefined);
    else if (!project) project = fromLayout(options.fallbackLayout || L.demoState());
    status.legacyLayoutAvailable = !!legacyLayout;
    if (saved && legacyLayout) status.migrationNote = '舊布局存檔仍保留；需要時可明確切換回舊布局接線。';
    let backups = [], backupProjectId = project.id;
    function readChoices(projectId) {
      const key = choiceKey(projectId), empty = {seen:{},backups:[]};
      let raw = null, value;
      try {
        raw = storage?.getItem(key) ?? null;
        if (raw === null || cachedChoices?.key === key && cachedChoices.raw === raw) {
          protectedKeys.delete(key);
          return raw === null ? {key,raw,value:empty} : cachedChoices;
        }
        value = JSON.parse(raw);
        requireValue(value?.seen && typeof value.seen === 'object' && !Array.isArray(value.seen) &&
          Object.values(value.seen).every(stamp => typeof stamp === 'string') && Array.isArray(value.backups) &&
          value.backups.every(row => typeof row?.raw === 'string'), '無法讀取已保留的新版備份。');
        let original;
        if (value.inProgress) requireValue(typeof value.inProgress.resetToken === 'string' &&
          Number.isInteger(value.inProgress.backup) && value.backups[value.inProgress.backup], '未完成的備份記錄不正確。');
        if (value.inProgress) original = projectParser(projectId)(JSON.parse(value.backups[value.inProgress.backup].raw));
        protectedKeys.delete(key);
        cachedChoices = {key,raw,value,original};
        return cachedChoices;
      } catch (error) {
        observe(key,{kind:raw === null ? 'unavailable' : 'invalid',raw,message:error.message});
        let fallback;
        for (const row of Array.isArray(value?.backups) ? value.backups : []) {
          const valid = parseSaved(row?.raw,projectParser(projectId));
          if (valid.kind === 'valid') { empty.backups.push(row); fallback = valid.value; }
        }
        return {key,raw,value:empty,error,fallback};
      }
    }
    function recoveryBackups(journal) {
      return journal.value.backups.map(row => ({kind:'before-legacy',key:projectKey(project.id),
        message:'採用舊版前的新版專案，可另存為 JSON 後匯入。',raw:row.raw}));
    }
    // Local storage writes one key at a time. Until the receipt is committed,
    // even a higher-revision provisional archive denotes the original workspace.
    // This also covers a crash or a quota error that prevents a rollback write.
    function committedSave(snapshot) {
      if (!snapshot?.resetToken?.startsWith('b5-')) return snapshot;
      if (scopedProject && snapshot.id !== options.initialProject.id) return snapshot;
      const {value,error,original} = readChoices(snapshot.id);
      requireValue(!error, '無法確認這份暫寫專案是否已完成，原文已保留。');
      const pending = value.inProgress;
      if (!pending || snapshot.resetToken !== pending.resetToken) return snapshot;
      return clone(original);
    }
    // Neither localStorage nor its storage events supply a trustworthy last-write
    // time. Compare the timestamps the old clients actually saved. A revision
    // orders edits within one format and cannot date edits across two formats.
    function comparableContent(snapshot) {
      // No historical writer stores the neutral color. Keep both the fork
      // comparison and the receipts recorded by previous releases stable.
      const {revision,updatedAt,resetToken,nColor,history,...content} = snapshot;
      // Older writers never knew v7's permanent fixture numbers. They are
      // preserved from the current room when adopting an older branch.
      function withoutNumbers(layout) {
        const {nextLampNumber,...fields} = layout;
        return {...fields,lamps:layout.lamps.map(({number,...lamp})=>lamp)};
      }
      return JSON.stringify({...content,layout:withoutNumbers(content.layout),
        rooms:content.rooms.map(room=>room.saved ? {...room,saved:{...room.saved,layout:withoutNumbers(room.saved.layout)}} : room)});
    }
    function contentStamp(text) {
      let reverse = 5381;
      for (let i = text.length-1; i >= 0; --i) reverse = Math.imul(reverse,33) ^ text.charCodeAt(i);
      return text.length + '-' + numericHash(text) + '-' + (reverse >>> 0);
    }
    function inspectOlderSaves(current,journal) {
      let currentText;
      const seen = {}, candidates = [];
      function consider(raw,version) {
        if (!raw || raw.format !== FORMAT || raw.id !== current.id || raw.schemaVersion !== version) return null;
        return sanitize(raw);
      }
      for (const version of LEGACY_VERSIONS) {
        const base = legacyStorage(version), parser = raw => consider(raw,version);
        const sources = [readSaved(storage,base,parser).value, readSaved(storage,base+':project:'+current.id,parser).value];
        if (options.initialProject?.schemaVersion === version && options.initialProject.id === current.id) sources.push(consider(options.initialProject,version));
        const candidate = sources.filter(Boolean).reduce((best,item) => best ? newerProject(best,item) : item,null);
        if (!candidate) continue;
        currentText ??= comparableContent(current);
        const text = comparableContent(candidate), stamp = contentStamp(text);
        seen[version] = stamp;
        if (text === currentText || stamp === journal.value.seen[version]) continue;
        const timed = candidate.updatedAt > 0 && current.updatedAt > 0;
        const reason = timed && candidate.updatedAt > current.updatedAt ? 'newer' :
          journal.value.seen[version] || journal.value.pending?.[version] ? 'changed' :
          !timed || candidate.updatedAt === current.updatedAt ? 'unknown' : null;
        if (reason) candidates.push({version,candidate,stamp,reason});
      }
      candidates.sort((a,b) => b.candidate.updatedAt-a.candidate.updatedAt || b.version-a.version);
      if (!candidates.length) return {seen,review:null};
      const {version,candidate,stamp,reason} = candidates[0];
      function describe(snapshot,schema) {
        const lampCount = snapshot.rooms.reduce((total,room) => total +
          (room.saved?.layout || snapshot.layout).lamps.reduce((sum,lamp) => sum+lamp.quantity,0),0);
        return {version:schema,title:roomRecord(snapshot,snapshot.activeRoomId).name,
          roomCount:snapshot.rooms.length,lampCount,revision:snapshot.revision,updatedAt:snapshot.updatedAt};
      }
      const token = JSON.stringify([revisionKey(current),contentStamp(currentText),version,revisionKey(candidate),stamp,seen]);
      const unresolved = Object.fromEntries(candidates.filter(row => row.stamp !== stamp).map(row=>[row.version,row.stamp]));
      return {seen,candidate,unresolved,review:{token,reason,current:describe(current,SCHEMA_VERSION),legacy:describe(candidate,version)}};
    }
    function rememberOriginalSources() {
      const journal = readChoices(project.id);
      backups = recoveryBackups(journal);
      if (!storage || journal.error) return;
      const {seen,review} = inspectOlderSaves(project,journal);
      if (review || !Object.keys(seen).some(version => !journal.value.seen[version])) return;
      // The first encounter with an identical/older source establishes a baseline.
      // A later edit to that source is detectable even with a skewed device clock.
      try {
        if (storage.getItem(journal.key) === journal.raw) storage.setItem(journal.key, JSON.stringify({
          ...journal.value,seen:{...seen,...journal.value.seen}}));
      } catch (_) { /* Reading a project does not require storage for an advisory receipt. */ }
    }
    function saveConflict() {
      const current = latest();
      const journal = readChoices(current.id);
      return inspectOlderSaves(current,journal).review;
    }
    function resolveSaveConflict(token,choice,source) {
      requireValue(choice === 'current' || choice === 'legacy', '請選擇要開啟的存檔。');
      const current = latest(), journal = readChoices(current.id);
      requireValue(storage && !journal.error && !status.recovery.blocked, '無法安全保存這次選擇，現有專案已保留。');
      const {seen,review,candidate,unresolved} = inspectOlderSaves(current,journal);
      requireValue(review && review.token === token, '存檔已在另一分頁更新，請重新檢查再選擇。');
      const decisions = {seen:{...journal.value.seen},pending:unresolved,backups:[...journal.value.backups]};
      for (const [version,stamp] of Object.entries(seen)) if (!own(unresolved,version)) decisions.seen[version] = stamp;
      let next = current;
      const writes = [];
      if (choice === 'legacy') {
        const raw = JSON.stringify(toStoredProject(current));
        let backup = decisions.backups.findIndex(row => row.raw === raw);
        if (backup < 0) { backup = decisions.backups.length; decisions.backups.push({raw}); }
        next = clone(candidate);
        for (const room of next.rooms) {
          const existing = current.rooms.find(item => item.id === room.id);
          if (existing) preserveLampNumbers(existing.saved?.layout || current.layout,room.saved?.layout || next.layout,false,false);
        }
        advanceVersion(next,current);
        next.resetToken = 'b5-' + id();
        const text = JSON.stringify(toStoredProject(next));
        const staged = JSON.stringify({...journal.value,backups:decisions.backups,inProgress:{resetToken:next.resetToken,backup}});
        writes.push({key:journal.key,before:journal.raw,after:staged});
        const keys = scopedProject ? [projectKey(current.id)] : [projectKey(current.id),STORAGE];
        for (const key of keys) writes.push({key,before:storage.getItem(key),after:text});
        writes.push({key:journal.key,before:staged,after:JSON.stringify(decisions)});
      } else writes.push({key:journal.key,before:journal.raw,after:JSON.stringify(decisions)});
      // Write the recoverable snapshot before replacing either public version-7
      // entry. Undo completed writes on failure; never roll back a peer's value.
      const changed = [];
      try {
        for (const entry of writes) {
          requireValue(storage.getItem(entry.key) === entry.before, '存檔已更新。');
          storage.setItem(entry.key,entry.after);
          changed.push(entry);
        }
      } catch (error) {
        for (const entry of changed.reverse()) {
          try {
            if (storage.getItem(entry.key) !== entry.after) continue;
            if (entry.before === null) storage.removeItem(entry.key);
            else storage.setItem(entry.key,entry.before);
          } catch (_) { /* Keep the saved backup if storage has become unavailable. */ }
        }
        throw new Error('無法完成儲存，請重新檢查後重試。' + (error.message || ''));
      }
      backups = recoveryBackups({value:decisions});
      project = next;
      if (choice === 'legacy') {
        status.persistent = true;
        importCheckpoint = null; exportedRevision = null; unsavedWrite = null;
      }
      refreshRecovery();
      notify(project,source || 'legacy-choice',choice==='legacy'?'load':'sync');
      return clone(project);
    }
    function notify(value, source, kind='sync', entry) {
      // A project switch remains a real undo step. Its two complete workspaces
      // are not individual edits to their similarly numbered lamps or breakers.
      if (entry?.changes.some(c=>c.path.length===1 && c.path[0]==='rooms')) kind='load';
      const meta=entry ? {source,kind,view:entry.view,label:entry.label} : {source,kind};
      for (const fn of [...listeners]) fn(clone(value), meta);
    }
    function notifyStorage(before) {
      const source='storage';
      if (before.id!==project.id || before.resetToken!==project.resetToken ||
          !before.rooms.some(room=>project.rooms.some(r=>r.id===room.id))) return notify(project,source,'load');
      // Storage events have no sender metadata. Only attribute actual adjacent
      // journal entries. A refresh or a jump over several writes is a sync.
      const a=before.history || emptyHistory(), b=project.history || emptyHistory();
      const prev=a.entries[a.cursor-1], next=b.entries[b.cursor-1];
      if (b.cursor===a.cursor-1 && prev && b.entries[b.cursor]?.id===prev.id) return notify(project,source,'undo',prev);
      if (b.cursor===a.cursor+1 && next && a.entries[a.cursor]?.id===next.id) return notify(project,source,'redo',next);
      if (next && prev?.id!==next.id && !a.entries.some(e=>e.id===next.id) &&
          (prev ? b.entries[b.cursor-2]?.id===prev.id : b.cursor===1)) return notify(project,source,'edit',next);
      notify(project,source);
    }
    function protectLocal(candidate) {
      if (!unsavedWrite || unsavedWrite.id !== project.id) return false;
      if (unsavedWrite.copyId) return true;
      if (!candidate || candidate.id !== project.id || same(candidate, project) || same(candidate, unsavedWrite.ownArchive)) return false;
      const base = unsavedWrite.baseline;
      if (base && (same(candidate, base) || candidate.revision < base.revision ||
        (candidate.revision === base.revision && candidate.updatedAt < base.updatedAt))) return false;
      // Both tabs have a legitimate descendant of the last readable save.
      // Keep this tab's live identity for open forms; only backups get a new ID.
      unsavedWrite.copyId = id();
      unsavedWrite.peer = candidate;
      exportedRevision = null;
      return true;
    }
    function refreshRecovery() {
      if (backupProjectId !== project.id) {
        backupProjectId = project.id; backups = recoveryBackups(readChoices(project.id));
      }
      const kind = protectedKeys.get(primaryKey(project));
      const conflict = Boolean(unsavedWrite?.copyId);
      const blocked = Boolean(kind) || conflict;
      Object.assign(status.recovery, { available: recoveryEntries.length + backups.length > 0 || conflict, blocked, count: recoveryEntries.length + backups.length + Number(conflict),
        message: conflict ? '另一個分頁已儲存同一專案的不同版本。此頁保留你的修改，原存檔保留另一個版本。請下載完整 HTML 或匯出 JSON 另存獨立副本；要繼續編輯副本，請開啟新下載的 HTML。' : blocked
          ? (kind === 'unavailable' ? '目前的瀏覽器存檔無法讀取，已暫停寫入以保護既有資料；原文尚無法取得，可下載問題診斷。' : '瀏覽器存檔格式異常，已保護原始內容，可下載問題資料供恢復。') + '現在使用備用／暫時專案，請下載 HTML 保存目前進度；匯入也不會自動覆寫問題存檔。'
          : protectedKeys.size ? '部分其他或舊版存檔無法讀取，原始位置未被覆寫；目前專案仍使用自己的儲存位置。可下載問題資料供恢復。'
          : recoveryEntries.length ? '先前讀取異常的問題資料仍保留，可下載供檢查與恢復。'
          : backups.length ? '已保留採用舊版前的新版專案，可下載備份。' : '' });
      if (blocked) status.persistent = false;
    }
    const persistenceStatus = () => JSON.stringify([status.persistent, status.recovery]);
    function persist(value, edited = false) {
      status.persistent = false;
      const data=toStoredProject(value), key=primaryKey(value), mirror=scopedProject ? null : projectKey(value.id);
      // A failed read is not an empty slot. Check each destination, including
      // newly imported project IDs, before any write can replace its contents.
      if (unsavedWrite && unsavedWrite.id !== value.id) unsavedWrite = null;
      const primary = scopedProject ? savedProject(value.id) : readActive();
      const archive = scopedProject ? primary : savedProject(value.id);
      if (protectLocal(primary) || protectLocal(archive)) { refreshRecovery(); return; }
      function write(target,text) {
        if (!target || !storage || protectedKeys.has(target)) return {};
        try { storage.setItem(target,text); return {ok:true}; }
        catch (error) { return {quota:error?.name==='QuotaExceededError' || error?.code===22}; }
      }
      let first, second, trimmed=false;
      for (;;) {
        const text=JSON.stringify(data);
        first=write(key,text);
        second=write(mirror,text);
        // The smaller archive may have released space that the active key needed.
        if (first.quota && second.ok && trimmed) first=write(key,text);
        if ((!first.quota && !second.quota) || !data.history) break;
        const h=data.history;
        if (h.cursor) {h.entries.shift();h.cursor--;}
        else h.entries.pop();
        if (!h.entries.length) delete data.history;
        trimmed=true;
      }
      status.persistent=Boolean(first.ok);
      if (trimmed && (first.ok || second.ok)) {
        if (data.history) value.history=cleanHistory(data.history);
        else delete value.history;
      }
      if (status.persistent) unsavedWrite = null;
      else if (edited && !unsavedWrite) {
        const baseline = primary?.id === value.id ? newerProject(primary, archive) : archive;
        unsavedWrite = { id: value.id, baseline, ownArchive: null, copyId: null, peer: null };
      }
      if (!scopedProject) {
        failedActiveSnapshot = status.persistent ? null : lastReadableActive;
        // The versioned active key remains shared by all online views.
        // Keep an archive by ID as well, so another project's import cannot
        // erase the progress subsequently reopened from its downloaded file.
        if (second.ok && unsavedWrite) unsavedWrite.ownArchive=value;
      }
      refreshRecovery();
    }
    // First use migrates legacy saves into current-version entries only.
    // A newer embedded snapshot wins; an older one never rolls its own saved
    // project backwards. An unrelated active project is left untouched.
    rememberOriginalSources();
    if (status.needsWelcome) refreshRecovery();
    else persist(project);
    function latest(copy = true) {
      const current = readActive();
      let archived = savedProject(project.id);
      if (current || archived) status.needsWelcome=false;
      if (unsavedWrite && !unsavedWrite.copyId && same(scopedProject ? archived : current, project)) {
        unsavedWrite = null; status.persistent = true;
      }
      if (!protectLocal(current) && !protectLocal(archived)) {
        if (!scopedProject && current && current.id !== project.id && !unchangedFailedActive(current)) {
          project = current; unsavedWrite = null; archived = savedProject(project.id);
        } else project = newerProject(project, current);
        project = newerProject(project, archived);
      }
      if (!(scopedProject ? archived : current)) status.persistent = false;
      if (importCheckpoint && (project.id !== importCheckpoint.imported.id || project.resetToken !== importCheckpoint.imported.resetToken)) importCheckpoint = null;
      refreshRecovery();
      return copy ? clone(project) : project;
    }
    // Updating fields and replacing a project have different preparation rules,
    // but share one commit/notification lifecycle, including rejected edits.
    function transact(source, prepare, kind='sync', editedEntry) {
      const previous = project, previousStatus = persistenceStatus(), current = latest(), adopted = project !== previous;
      let committed = false;
      try {
        if (source?.roomAtOpen !== undefined) {
          requireValue(!source.roomClosed && current.activeRoomId === source.roomAtOpen, '房間已切換，請在目前房間重新操作。');
        }
        const next = prepare(current);
        if (next === null) return clone(project);
        project = next; status.needsWelcome=false; persist(project, true); committed = true;
        if (source || options.isHost) {
          const entry=editedEntry?.();
          notify(project,source || ownOrigin,kind==='edit' && !entry ? 'sync' : kind,entry);
        }
        return clone(project);
      } finally {
        // Notify only after preparation: a synchronous view update must not
        // replace the merge baseline while a caller's mutator is still running.
        if (!committed && (adopted || persistenceStatus() !== previousStatus)) notifyStorage(previous);
      }
    }
    function replaceProject(value, source, { expected, checkpoint = false, restoring = false } = {}) {
      return transact(source, current => {
        if (expected !== undefined) requireValue(expected === revisionKey(current), '專案已在其他操作或頁面更新，請重新預覽後確認。');
        // A legacy schematic owns wiring only; its conversion retains the
        // current room, positions and material settings.
        const next = value && value.format === FORMAT ? sanitize(value) : value && Array.isArray(value.lamps) ? fromLayout(value) : fromGraph(value, current);
        const active = readActive(), archived = savedProject(next.id);
        const activeTarget = active?.id === next.id ? active : null;
        if (!restoring) {
          checkImportRevision(next.revision);
          for (const saved of [archived, activeTarget]) {
            if (saved && (saved.id !== current.id || saved.revision > current.revision)) checkImportRevision(saved.revision);
          }
        }
        advanceVersion(next, current, archived, activeTarget);
        next.resetToken = id();
        importCheckpoint = checkpoint && !status.needsWelcome ? { before: clone(current), imported: clone(next) } : null;
        return next;
      },'load');
    }
    function writeFields(mutator, source, meta) {
      const expectedRoomId = project.activeRoomId;
      let entry;
      return transact(source, before => {
        const draft = clone(before), proposed = mutator(draft);
        const candidate = proposed === undefined ? draft : proposed;
        if (same(before,candidate)) return null;
        requireValue(expectedRoomId === before.activeRoomId, '另一分頁已切換房間，請重新確認後操作。');
        if (candidate?.id === before.id) {
          if (!own(candidate,'nColor')) candidate.nColor = before.nColor;
          if (!own(candidate,'rcdProtectionRevision')) candidate.rcdProtectionRevision = before.rcdProtectionRevision;
          if (before.history) candidate.history=before.history;
          else delete candidate.history;
        }
        reconcileRoomLoads(before,candidate);
        const next=sanitize(candidate);
        if (same({...next,revision:0,updatedAt:0},{...before,revision:0,updatedAt:0})) return null;
        if (next.revision>before.revision) checkImportRevision(next.revision);
        if (meta) {
          requireValue(next.id===before.id && next.resetToken===before.resetToken,'不能將另一專案記錄為同一步。');
          appendHistory(before,next,meta);
          const h=next.history;
          if (h!==before.history && h) entry=h.entries[h.cursor-1];
        }
        advanceVersion(next,before);
        return next;
      },'edit',()=>entry);
    }
    function moveCursor(forward,expectedId,source) {
      let entry;
      return transact(source,current=>{
        const history=current.history || emptyHistory();
        entry=history.entries[history.cursor+(forward?0:-1)];
        requireValue(entry && (expectedId===undefined || entry.id===expectedId),'操作紀錄已更新或沒有可執行的步驟。');
        const next=applyTimeline(current,entry,forward);
        next.history=cleanHistory({entries:history.entries,cursor:history.cursor+(forward?1:-1)});
        advanceVersion(next,current);
        return next;
      },forward?'redo':'undo',()=>entry);
    }
    function startProject(kind, expected, view='layout', source) {
      requireValue(['blank','demo'].includes(kind) && historyViews.slice(0,4).includes(view),'請選擇空白或示範專案。');
      // Capture what the dialog showed before checking other tabs in transact().
      const revision=expected ?? revisionKey(project);
      let entry;
      return transact(source,before=>{
        requireValue(revision===revisionKey(before),'專案已在其他操作或頁面更新，請重新確認。');
        const next=kind==='blank' ? createBlankProject() : createDemoProject();
        // Keep both the working file and its on-disk archive bound to the same
        // project. Replacement is content editing, including in portable HTML.
        next.id=before.id; next.resetToken=before.resetToken;
        if (!status.needsWelcome) {
          // Even two first rooms named 「房間 1」 are physically different rooms.
          // A delayed iframe edit for the outgoing room must fail the room-at-
          // open check, and every view must reload its room-scoped controls.
          const freshRoom=id();
          roomRecord(next,next.activeRoomId).id=freshRoom;
          next.activeRoomId=freshRoom;
          next.history=before.history;
          appendHistory(before,next,{view,label:kind==='blank'?'開新專案':'開啟示範專案',roomId:before.activeRoomId},true);
          if (next.history!==before.history) entry=next.history.entries[next.history.cursor-1];
        }
        advanceVersion(next,before);
        importCheckpoint=null;
        return next;
      },'load',()=>entry);
    }
    let lastHistoryRead=null;
    function historyMetadata() {
      // Compare exact bytes, including the B5 transaction receipt, before
      // reusing a validated local snapshot. An edit in another tab is visible
      // even if its storage event has not reached this document yet.
      let inputs=null;
      if (storage && !storageAccessError && !unsavedWrite && !protectedKeys.size) {
        try { inputs=[project,storage.getItem(STORAGE),storage.getItem(projectKey(project.id)),storage.getItem(choiceKey(project.id))]; }
        catch (_) { /* The regular read below exposes the recovery state. */ }
      }
      if (!inputs || !lastHistoryRead || !inputs.every((value,i)=>value===lastHistoryRead[i])) {
        const previous=project, previousStatus=persistenceStatus();
        latest(false);
        lastHistoryRead=inputs && previous.id===project.id ? [project,...inputs.slice(1)] : null;
        if (project!==previous || persistenceStatus()!==previousStatus) notifyStorage(previous);
      }
      const h=project.history || emptyHistory();
      return {cursor:h.cursor,entries:h.entries.map(({changes,beforeRoom,afterRoom,...row})=>row)};
    }
    const store = {
      status, get: () => clone(project),
      forExport(value) {
        if (unsavedWrite) store.update(current => current);
        const copy = sanitize(value);
        if (unsavedWrite?.copyId && unsavedWrite.id === copy.id) return assignProjectId(copy, unsavedWrite.copyId);
        return copy;
      },
      needsSave: () => !status.needsWelcome && !status.persistent && exportedRevision !== revisionKey(project),
      markExported(value, file = value) {
        const exported = sanitize(value), current = store.update(p => p);
        // A slow/older download must neither mark later edits saved nor replace
        // a receipt for a newer export that has already completed.
        if (revisionKey(exported) !== revisionKey(current) || !same(exported, current)) return false;
        if (unsavedWrite?.copyId && file.id !== unsavedWrite.copyId) return false;
        const key = revisionKey(current);
        if (exportedRevision === key) return true;
        exportedRevision = key;
        notify(project, 'export','export');
        return true;
      },
      saveConflict,
      resolveSaveConflict,
      storageRecovery() {
        const entries = [...recoveryEntries,...recoveryBackups(readChoices(project.id))];
        if (unsavedWrite?.peer) entries.push({ key: primaryKey(project), kind: 'concurrent',
          message: '偵測到分歧時，另一個分頁已儲存的專案。', raw: JSON.stringify(toStoredProject(unsavedWrite.peer)) });
        return clone({ format: 'lighting-storage-recovery', entries });
      },
      update: (mutator,source) => writeFields(mutator,source),
      edit(meta,mutator,source) {
        requireValue(meta && historyViews.includes(meta.view),'請指定操作的來源頁。');
        return writeFields(mutator,source,meta);
      },
      getHistory: historyMetadata,
      startProject,
      undo: (expectedId,source) => moveCursor(false,expectedId,source),
      redo: (expectedId,source) => moveCursor(true,expectedId,source),
      replace: (value, source) => replaceProject(value, source),
      importProject: (value, expected, source) => replaceProject(value, source, { expected, checkpoint: true }),
      importUndoStatus() {
        return importCheckpoint ? { available: true, changed: revisionKey(project) !== revisionKey(importCheckpoint.imported) } : { available: false };
      },
      importUndo() {
        if (!importCheckpoint) return { available: false };
        return { ...store.importUndoStatus(),
          before: clone(importCheckpoint.before), current: clone(project), expectedCurrent: revisionKey(project) };
      },
      restoreImport(expected, source) {
        requireValue(importCheckpoint, '目前沒有可撤回的匯入；還原點只保留於這次開啟期間。');
        requireValue(typeof expected === 'string', '請先查看撤回匯入的影響再確認。');
        return replaceProject(importCheckpoint.before, source, { expected, restoring: true });
      },
      subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
      useLegacyLayout(source) { requireValue(legacyLayout, '沒有可沿用的舊布局存檔。'); status.migrationNote = '目前沿用舊布局的實際接線；三頁已共用此專案。'; return store.replace(fromLayout(legacyLayout), source); },
      destroy() {
        if (environment && environment.removeEventListener) {
          environment.removeEventListener('storage', onStorage);
          environment.removeEventListener('beforeunload', onBeforeUnload);
        }
        listeners.clear();
      }
    };
    function onStorage(event) {
      if (event.key === choiceKey(project.id) || LEGACY_VERSIONS.some(version => {
        const key = legacyStorage(version);
        return event.key === key || event.key === key+':project:'+project.id;
      })) {
        const previous=project;
        backups = recoveryBackups(readChoices(project.id));
        if (event.key === choiceKey(project.id)) latest();
        refreshRecovery(); notifyStorage(previous);
        return;
      }
      if (![STORAGE, projectKey(project.id)].includes(event.key)) return;
      const previousStatus = persistenceStatus(), previous = project;
      const parser = event.key === STORAGE ? sanitize : projectParser(project.id);
      const result = parseSaved(event.newValue,raw => committedSave(parser(raw)));
      let incoming = observe(event.key, result, event.key !== STORAGE || !scopedProject);
      if (event.key === STORAGE && (incoming || result.kind === 'missing')) observeActive(incoming);
      const relevant = incoming && !(event.key === STORAGE && unchangedFailedActive(incoming)) && (!scopedProject || incoming.id === project.id);
      if (relevant) incoming = newerProject(incoming, savedProject(incoming.id));
      if (protectLocal(incoming)) {
        refreshRecovery();
        if (persistenceStatus() !== previousStatus) notify(project, 'storage');
        return;
      }
      if (relevant) {
        status.needsWelcome=false;
        if ((incoming.id !== project.id || newerProject(project, incoming) !== project) && !same(incoming, project)) {
          if (incoming.id !== project.id) unsavedWrite = null;
          project = incoming;
        }
        if (event.key === primaryKey(project) && same(result.value, project)) {
          status.persistent = true; unsavedWrite = null;
        }
      } else if (result.kind === 'missing' && event.key === primaryKey(project)) status.persistent = false;
      refreshRecovery();
      if (importCheckpoint && (project.id !== importCheckpoint.imported.id || project.resetToken !== importCheckpoint.imported.resetToken)) importCheckpoint = null;
      if (project !== previous || persistenceStatus() !== previousStatus) notifyStorage(previous);
    }
    function onBeforeUnload(event) {
      if (store.needsSave()) { event.preventDefault(); event.returnValue = ''; }
    }
    if (environment && environment.addEventListener) {
      environment.addEventListener('storage', onStorage);
      environment.addEventListener('beforeunload', onBeforeUnload);
    }
    return store;
  }
  return Object.freeze({ FORMAT, SCHEMA_VERSION, STORAGE, SOURCE_PORT, lampBranchWires, lampBranchWire, editLampBranch, sanitize, fromLayout, fromGraph, toGraph, applyGraph, replaceLayout, historyEntry, historyConflicts, replayHistory, shortCircuitCause, shortConnectionWarning, shortTripMessage, neutralLiveWarning, evaluateLayout, panelSupply, panelLampDemand, stageSummaryLayout, evaluateGraph, stageSummaryGraph, graphResults,
    addRoom, renameRoom, removeRoom, nextRoomName, createBlankProject, createDemoProject, hasProjectContent,
    switchRoom, assignRoomBranch, roomSnapshot, lampConnections, panelRoomLoads, toStoredProject,
    toggleWallSwitch, selectStage, setProfile, setSwitching, setNeutralColor, switchFeedback, revisionKey, checkImportRevision, open });
});
