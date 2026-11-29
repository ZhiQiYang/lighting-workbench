(function (root, factory) {
  'use strict';
  const api = typeof module === 'object' && module.exports
    ? factory(require('./protection.js'), require('./branch-current.js'))
    : factory(root.PanelProtection, root.PanelCurrent);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PanelModel = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Protection, Current) {
  'use strict';
  const catalog = {
    bh: { width: 25, height: 95, name: 'BH 20 A 分路' },
    rcd: { width: 36, height: 83, name: '漏電斷路器' },
    main: { width: 64, height: 80, name: '總開關' },
    branch: { width: 42, height: 68, name: '照明分路' },
    neutral: { width: 110, height: 24, name: '中性排' },
    earth: { width: 110, height: 24, name: '接地排' }
  };
  const limits = Object.freeze({ minWidth: 200, maxWidth: 1400, minHeight: 200, maxHeight: 1800, devices: 80, wires: 320, rails: 32, name: 40 });
  const outletLabels = Object.freeze({left: '左側', center: '中央', right: '右側'});
  const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
  const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const isId = id => typeof id === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,47}$/.test(id) && !['constructor', 'prototype'].includes(id);
  const isBreaker = kind => kind === 'branch' || kind === 'main' || kind === 'rcd';
  function check(value, message) { if (!value) throw new Error(message); }
  function label(text) {
    check(typeof text === 'string' && text.trim().length && [...text.trim()].length <= limits.name, '名稱須為 1 至 40 個字。');
    return text.trim();
  }
  function placementKind(device) {
    return typeof device === 'string' ? device : device.model === Protection.id ? 'bh' : device.kind;
  }
  function size(entry) {
    const kind = placementKind(entry);
    check(own(catalog, kind), '找不到這種配電盤元件。');
    const { width, height } = catalog[kind];
    return { width, height };
  }
  function boardBounds(width, height) {
    check(Number.isInteger(width) && width >= limits.minWidth && width <= limits.maxWidth, '盤寬須為 200 至 1400 mm 的整數。');
    check(Number.isInteger(height) && height >= limits.minHeight && height <= limits.maxHeight, '盤高須為 200 至 1800 mm 的整數。');
  }
  function outletCenters(panel) {
    return {left: panel.width * .23, center: panel.width * .5, right: panel.width * .77};
  }
  // The center position is implicit in older projects and needs no saved override.
  function outletSide(panel) { return panel.outletSide ?? 'center'; }
  function setOutlet(panel, side) {
    check(typeof side === 'string' && own(outletLabels, side), '箱底出線孔須在左側、中央或右側。');
    if (side === outletSide(panel)) return panel;
    const next = {...panel};
    if (side === 'center') delete next.outletSide;
    else next.outletSide = side;
    return next;
  }
  function onRail(rail, device) {
    const {width,height} = size(device);
    return device.y + height / 2 === rail.y && device.x >= rail.x && device.x + width <= rail.x + rail.length;
  }
  function placementError(panel, kind, x, y, excludeId) {
    const {width, height} = size(kind);
    const margin = kind === 'bh' ? 8 : 0;
    const lowerMargin = kind === 'rcd' ? 3.3 : margin; // DIN latch below the 83 mm housing.
    if (!Number.isFinite(x) || !Number.isFinite(y)) return '請在背板內選擇安裝位置。';
    if (x < 8 || y - margin < 44 || x + width > panel.width - 8 || y + height + lowerMargin > panel.height - 36) return '元件超出安裝區或占用進出線區。';
    if (kind === 'bh' && panel.rails.some(r => x < r.x + r.length && r.x < x + width && y - margin < r.y + 5 && r.y - 5 < y + height + margin)) {
      return 'BH 使用螺絲固定，請選擇導軌以外的背板空位。';
    }
    const collision = panel.devices.find(device => {
      if (device.id === excludeId) return false;
      const other = size(device), otherMargin = placementKind(device) === 'bh' ? 8 : 0;
      const otherLowerMargin = device.kind === 'rcd' ? 3.3 : otherMargin;
      return x < device.x + other.width && x + width > device.x && y - margin < device.y + other.height + otherLowerMargin && y + height + lowerMargin > device.y - otherMargin;
    });
    return collision ? '這個位置已放置「' + collision.name + '」。' : '';
  }
  function previewPlacement(panel, kind, x, y, excludeId) {
    const {width, height} = size(kind);
    x = Math.round(x / 5) * 5;
    y = Math.round(y / 5) * 5;
    const center = y + height / 2;
    const near = panel.rails.filter(rail => x >= rail.x && x + width <= rail.x + rail.length && Math.abs(center - rail.y) <= 14)
      .sort((a,b) => Math.abs(center - a.y) - Math.abs(center - b.y))[0];
    if (near && isBreaker(kind)) y = near.y - height / 2;
    const reason = kind === 'rcd' && !near
      ? '請將漏電斷路器放在有足夠空間的 DIN 導軌上。'
      : placementError(panel, kind, x, y, excludeId);
    return { x, y, ok: !reason, reason };
  }
  function findSpace(panel, kind) {
    if (panel.devices.length >= limits.devices) return null;
    const {width, height} = size(kind);
    const firstX = (left, right, y) => {
      for (let x = Math.ceil(left / 5) * 5; x + width <= right; x += 5) {
        const spot = previewPlacement(panel, kind, x, y);
        if (spot.ok) return {x: spot.x, y: spot.y};
      }
      return null;
    };
    if (isBreaker(kind)) {
      for (const rail of panel.rails) {
        const spot = firstX(rail.x, rail.x + rail.length, rail.y - height / 2);
        if (spot) return spot;
      }
    }
    if (kind === 'rcd') return null;
    for (let y = 45; y + height <= panel.height - 8; y += 5) {
      const spot = firstX(10, panel.width - 8, y);
      if (spot) return spot;
    }
    return null;
  }
  function ports(panel) {
    const result = ['L', 'N', 'PE'].map((label, index) => ({
      id: 'supply:' + label, x: panel.width / 2 + (index - 1) * 28, y: 22, deviceId: 'supply', label
    }));
    result.push({id:'load:N', x:panel.width / 2, y:panel.height - 20, deviceId:'load', label:'照明回線 N'});
    for (const d of panel.devices) {
      const {width, height} = size(d);
      if (d.kind === 'rcd') {
        // Terminal centres read from the EKL6-100B 2P front drawing (millimetres).
        for (const [pole, offset] of [['n',9], ['l',27]]) {
          for (const [end, y, side] of [['in',8,'上'], ['out',75,'下']]) {
            result.push({id:d.id + ':' + pole + '-' + end, x:d.x + offset, y:d.y + y,
              deviceId:d.id, label:side + '端 ' + pole.toUpperCase()});
          }
        }
      } else if (isBreaker(d.kind)) {
        const inset = placementKind(d) === 'bh' ? 11.5 : 0;
        result.push({id: d.id + ':in', x: d.x + width / 2, y: d.y + inset, deviceId: d.id, label: '進線'},
          {id: d.id + ':out', x: d.x + width / 2, y: d.y + height - inset, deviceId: d.id, label: '出線'});
      } else {
        for (let n = 1; n <= 6; n++) {
          result.push({id: d.id + ':' + n, x: d.x + 10 + (n - 1) * (width - 20) / 5, y: d.y + height / 2, deviceId: d.id, label: String(n)});
        }
      }
    }
    return result;
  }
  function deviceById(panel, id) {
    const device = panel.devices.find(item => item.id === id);
    check(device, '這個元件已移除。');
    return device;
  }
  function replace(panel, device) {
    return {...panel, devices: panel.devices.map(entry => entry.id === device.id ? device : entry)};
  }
  function add(panel, kind, x, y) {
    size(kind);
    check(panel.devices.length < limits.devices, '盤內已達 80 個元件。');
    const spot = x === undefined && y === undefined ? findSpace(panel, kind) : previewPlacement(panel, kind, x, y);
    check(spot && spot.ok !== false, spot?.reason || '沒有可安裝這個元件的位置。');
    const name = catalog[kind].name + (kind === 'branch' ? ' ' + (panel.devices.filter(item => item.kind === kind).length + 1) : '');
    const bh = kind === 'bh';
    const device = {id: 'd' + panel.nextId, kind: bh ? 'branch' : kind, name, x: spot.x, y: spot.y, on: bh || isBreaker(kind)};
    if (bh) Object.assign(device, Protection.defaults());
    return {...panel, version: bh ? 2 : panel.version, devices: [...panel.devices, device], nextId: panel.nextId + 1};
  }
  function findUpgradePosition(panel, id) {
    const d = deviceById(panel,id);
    check(d.kind === 'branch', '請選擇分路斷路器。');
    if (!placementError(panel,'bh',d.x,d.y,id)) return {x:d.x,y:d.y};
    let nearest = null, distance = Infinity;
    const {width,height} = size('bh');
    for (let y=55; y+height+8<=panel.height-36; y+=5) {
      for (let x=10; x+width<=panel.width-8; x+=5) {
        const delta = (d.x-x)**2 + (d.y-y)**2;
        if (delta < distance && !placementError(panel,'bh',x,y,id)) {
          nearest = {x,y};
          distance = delta;
        }
      }
    }
    return nearest;
  }
  function upgradeBranch(panel, id, position) {
    const d = deviceById(panel, id);
    check(d.kind === 'branch', '請選擇分路斷路器。');
    if (d.model === Protection.id) return panel;
    const {x,y} = position || d;
    const reason = placementError(panel, 'bh', x, y, id);
    check(!reason, reason);
    return {...replace(panel, {...d, x, y, ...Protection.defaults()}), version: 2};
  }
  function move(panel, id, x, y) {
    const d = deviceById(panel, id);
    const place = previewPlacement(panel, placementKind(d), x, y, id);
    check(place.ok, place.reason);
    return replace(panel, {...d, x: place.x, y: place.y});
  }
  function rename(panel, id, name) { return replace(panel, {...deviceById(panel, id), name: label(name)}); }
  function toggle(panel, id) {
    const d = deviceById(panel, id);
    check(isBreaker(d.kind), '此元件沒有操作手把。');
    if (d.tripped && (d.kind === 'rcd' || isBranchShort(d))) {
      const {tripped, tripReason, tripWireIds, ...reset} = d;
      return replace(panel,{...reset,...(d.model === Protection.id ? Protection.defaults() : {}),
        ...(d.model === Protection.id ? {extraWatts:d.extraWatts} : {}),on:false});
    }
    if (d.model === Protection.id) {
      if (d.tripped) return replace(panel, {...d, ...Protection.defaults(), extraWatts:d.extraWatts, on:false});
      return replace(panel, {...d, on:!d.on, elapsedSeconds:0, testWatts:null});
    }
    return replace(panel, {...d, on: !d.on});
  }
  function remove(panel, id) {
    deviceById(panel, id);
    const assignments = {...panel.assignments};
    for (const [lamp, branch] of Object.entries(assignments)) if (branch === id) assignments[lamp] = null;
    const wires = panel.wires.filter(w => !w.from.startsWith(id + ':') && !w.to.startsWith(id + ':'));
    const next={...panel, devices:panel.devices.filter(d=>d.id!==id), wires, assignments};
    if (panel.branchReturns) {
      next.branchReturns={...panel.branchReturns};
      delete next.branchReturns[id];
      for (const [branch,port] of Object.entries(next.branchReturns)) {
        if (port?.startsWith(id+':')) next.branchReturns[branch]=null;
      }
    }
    return next;
  }
  function checkRail(panel, x, y, length, excludeId) {
    check([x, y, length].every(Number.isFinite) && x >= 8 && y >= 44 && length >= 50 &&
      x + length <= panel.width - 8 && y <= panel.height - 8, '導軌須留在背板安裝區內，長度至少 50 mm。');
    check(!panel.rails.some(r => r.id !== excludeId && Math.abs(r.y - y) < 10 &&
      r.x < x + length && r.x + r.length > x), '此處已放置導軌。');
    check(!panel.devices.some(d => placementKind(d) === 'bh' && d.x < x + length && d.x + catalog.bh.width > x &&
      d.y - 8 < y + 5 && y - 5 < d.y + catalog.bh.height + 8), '導軌與背板固定的 BH 斷路器重疊。');
  }
  function addRail(panel, x = 15, y, length = panel.width - 30) {
    check(panel.rails.length < limits.rails, '最多可放置 32 條導軌。');
    if (y === undefined) {
      for (let row = 60; row <= panel.height - 8; row += 40) {
        if (panel.rails.every(rail => Math.abs(rail.y - row) >= 12)) { y = row; break; }
      }
    }
    checkRail(panel, x, y, length);
    return {...panel, rails: [...panel.rails, {id: 'r' + panel.nextId, x, y, length}], nextId: panel.nextId + 1};
  }
  function moveRail(panel, id, x, y, length) {
    const current = panel.rails.find(r => r.id === id);
    check(current, '這條導軌已移除。');
    length = length === undefined ? current.length : length;
    checkRail(panel, x, y, length, id);
    const moving = panel.devices.filter(d => {
      return isBreaker(placementKind(d)) && onRail(current,d);
    });
    const fixed = panel.devices.filter(d => !moving.includes(d));
    const moved = new Map();
    for (const d of moving) {
      const nx = d.x + x - current.x, ny = d.y + y - current.y;
      check(nx + size(d.kind).width <= x + length, '此長度不足以安裝原有元件。');
      const reason = placementError({...panel, devices: fixed}, d.kind, nx, ny);
      check(!reason, reason);
      moved.set(d.id, {...d, x:nx, y:ny});
    }
    return {...panel, rails: panel.rails.map(r => r.id === id ? {...r, x, y, length} : r),
      devices: panel.devices.map(d => moved.get(d.id) || d)};
  }
  function removeRail(panel, id) {
    check(panel.rails.some(r => r.id === id), '這條導軌已移除。');
    const rails = panel.rails.filter(r => r.id !== id);
    check(panel.devices.every(d => d.kind !== 'rcd' || rails.some(r => onRail(r,d))), '請先移動或拆下這條導軌上的漏電斷路器。');
    return {...panel, rails};
  }
  function resize(panel, width, height) {
    boardBounds(width, height);
    const next = {...panel, width, height};
    for (const d of panel.devices) check(!placementError(next, placementKind(d), d.x, d.y, d.id), '有元件會超出背板；請先移動元件。');
    for (const r of panel.rails) checkRail(next, r.x, r.y, r.length, r.id);
    return next;
  }
  function assign(panel, id, branchId) {
    check(isId(id), '燈具代號不正確。');
    if (branchId !== null && branchId !== '') check(deviceById(panel, branchId).kind === 'branch', '請選擇照明分路。');
    throw new Error('分路接在房間的 IC 上，請以整顆控制器指派分路。');
  }
  function connect(panel, from, to) {
    check(panel.wires.length < limits.wires, '盤內已達 320 條導線。');
    const known = new Set(ports(panel).map(p => p.id));
    check(known.has(from) && known.has(to), '找不到指定的端子。');
    check(from !== to, '請選第二個不同的端子。');
    check(!panel.wires.some(w => (w.from === from && w.to === to) || (w.from === to && w.to === from)), '這兩個端子已經接線。');
    const wire = {id: 'w' + panel.nextId, from, to};
    return {...panel, wires: [...panel.wires, wire], nextId: panel.nextId + 1};
  }
  function disconnect(panel, id) {
    check(panel.wires.some(w => w.id === id), '這條線已移除。');
    return {...panel, wires: panel.wires.filter(w => w.id !== id)};
  }
  // Older panels returned every lighting branch to the one physical load:N terminal.
  // An explicit null is an open conductor; removing its former terminal must not reconnect it.
  function branchReturn(panel, id) {
    return panel.branchReturns && own(panel.branchReturns,id) ? panel.branchReturns[id] : 'load:N';
  }
  function setBranchReturn(panel, id, port) {
    check(deviceById(panel,id).kind==='branch','請選擇照明分路。');
    check(port===null || ports(panel).some(p=>p.id===port),'找不到回線端子。');
    if (branchReturn(panel,id)===port) return panel;
    const branchReturns={...panel.branchReturns};
    if (port==='load:N') delete branchReturns[id];
    else branchReturns[id]=port;
    return {...panel,branchReturns};
  }
  // A block is a set of mutually bypassable conductor edges, or one mandatory
  // edge. Only blocks on the source-to-load path carry this load's current.
  // Side spurs, even with a closed ring of wire, carry none of that current.
  function conductorPaths(adjacent) {
    const discovered=new Map(), low=new Map(), stack=[], blocks=[], memberships=new Map();
    let clock=0;
    function visit(port,parentEdge) {
      discovered.set(port,++clock);low.set(port,clock);
      for (const edge of adjacent.get(port)) {
        if (edge===parentEdge) continue;
        const other=edge.a===port?edge.b:edge.a;
        if (!discovered.has(other)) {
          stack.push(edge);visit(other,edge);
          low.set(port,Math.min(low.get(port),low.get(other)));
          if (low.get(other)>=discovered.get(port)) {
            const block={ports:new Set(),edges:new Set()};
            let e;
            do { e=stack.pop();block.ports.add(e.a);block.ports.add(e.b);block.edges.add(e); } while(e!==edge);
            blocks.push(block);
          }
        } else if (discovered.get(other)<discovered.get(port)) {
          stack.push(edge);low.set(port,Math.min(low.get(port),discovered.get(other)));
        }
      }
    }
    for (const port of adjacent.keys()) if(!discovered.has(port))visit(port,null);
    for (const block of blocks) for (const port of block.ports) {
      if (!memberships.has(port))memberships.set(port,[]);
      memberships.get(port).push(block);
    }
    const parents=new Map();
    function path(source,load,visitEdge) {
      if (!parents.has(source)) {
        const steps=new Map([[source,null]]),queue=[source],seen=new Set();
        for(let i=0;i<queue.length;i++)for(const block of memberships.get(queue[i])||[]) {
          if(seen.has(block))continue;
          seen.add(block);
          for(const port of block.ports)if(!steps.has(port)){
            steps.set(port,{from:queue[i],block});queue.push(port);
          }
        }
        parents.set(source,steps);
      }
      const poles=new Map(),steps=parents.get(source);
      for(let port=load;steps.get(port);) {
        const {from,block}=steps.get(port);
        for(const e of block.edges) {
          if(visitEdge) visitEdge(e);
          if(e.pole) poles.set(e.pole,block.edges.size===1?(e.a===from?1:-1):'split');
        }
        port=from;
      }
      return poles;
    }
    return path;
  }
  function conductorGraph(panel,closedRcds,withBranches,whenClosed=false) {
    const adjacent = new Map(ports(panel).map(p => [p.id, []]));
    function link(a,b,pole,wireId) {
      const edge={a,b,pole,wireId};
      adjacent.get(a).push(edge);adjacent.get(b).push(edge);
    }
    for (const wire of panel.wires) link(wire.from, wire.to, undefined, wire.id);
    for (const d of panel.devices) {
      if (d.kind === 'rcd') {
        if (closedRcds.has(d.id)) {
          link(d.id + ':n-in', d.id + ':n-out',d.id+':n');
          link(d.id + ':l-in', d.id + ':l-out',d.id+':l');
        }
      } else if (isBreaker(d.kind)) {
        if ((withBranches || d.kind!=='branch') && (whenClosed || d.on)) link(d.id + ':in', d.id + ':out');
      } else {
        for (let n = 2; n <= 6; n++) link(d.id + ':1', d.id + ':' + n);
      }
    }
    return adjacent;
  }
  function connectedPorts(adjacent,start) {
    const seen = new Set([start]);
    for (const id of seen) for (const edge of adjacent.get(id)) seen.add(edge.a===id?edge.b:edge.a);
    return seen;
  }
  function incomingNeutralShort(panel) {
    // Preview the energised topology with every main/RCD pole closed, but
    // leave the branch contacts open to isolate faults ahead of any branch.
    const rcds = new Set(panel.devices.filter(device => device.kind === 'rcd').map(device => device.id));
    const adjacent = conductorGraph(panel,rcds,false,true);
    return connectedPorts(adjacent,'supply:L').has('supply:N');
  }
  function traceCircuit(panel,closedRcds) {
    const adjacent=conductorGraph(panel,closedRcds,true);
    const reachable = start => connectedPorts(adjacent,start);
    const livePorts = reachable('supply:L'), neutralPorts = reachable('supply:N'), earthPorts = reachable('supply:PE');
    const fault = livePorts.has('supply:N') || livePorts.has('supply:PE');
    const returnReady = !fault && neutralPorts.has('load:N') && !earthPorts.has('load:N');
    const branchPower={}, branchSupply={};
    for (const d of panel.devices.filter(d=>d.kind==='branch')) {
      const line=d.id+':out', neutral=branchReturn(panel,d.id);
      const lineLive=!fault && livePorts.has(line), neutralLive=!fault && livePorts.has(neutral);
      const hasNeutral=!fault && neutralPorts.has(neutral) && !earthPorts.has(neutral);
      const reversed=neutralLive && neutralPorts.has(line) && !earthPorts.has(line);
      branchPower[d.id]=lineLive;
      const feed={lineLive,neutralLive,returnReady:hasNeutral,powered:lineLive&&hasNeutral||reversed,reversed};
      // Opening the branch separates its output from the input. The installed
      // polarity can still be read on the supply side of that open contact.
      if (!d.on && !d.tripped && neutralLive && neutralPorts.has(d.id+':in') && !earthPorts.has(d.id+':in')) feed.openInputReversed=true;
      branchSupply[d.id]=feed;
    }
    let paths;
    function loadPaths(id) {
      if (!paths) paths=conductorPaths(adjacent);
      const line=id+':out', neutral=branchReturn(panel,id);
      const [hot,returning]=branchSupply[id].reversed?[neutral,line]:[line,neutral];
      return [paths('supply:L',hot),paths('supply:N',returning)];
    }
    const result={livePorts,neutralPorts,earthPorts,branchPower,branchSupply,returnReady,fault,returnPorts:reachable('load:N')};
    Object.defineProperty(result,'loadPaths',{value:loadPaths});
    return result;
  }
  const missingRcdReturn = 'rcd-neutral-bypass';
  const bypassedRcdLine = 'rcd-line-bypass';
  // Compare the same network with just these two contacts open and closed.
  // An independent live feed keeps its outlets live when these contacts open.
  function inspectRcd(device, branches, connected, closed, opened) {
    const id = device.id;
    const powerPath=(b,p)=>p.livePorts.has(b+':out')||p.neutralPorts.has(b+':out');
    const branchFeeds=branches.filter(b=>powerPath(b.id,closed) && !powerPath(b.id,opened)).map(b=>b.id);
    const downstreamBranchIds=branches.filter(b=>branchFeeds.includes(b.id) ||
      closed.livePorts.has(b.id+':in') && !opened.livePorts.has(b.id+':in')).map(b=>b.id);
    const poleHas=(ports,pole)=>ports.has(id+':'+pole+'-in') || ports.has(id+':'+pole+'-out');
    const linePowered=poleHas(closed.livePorts,'l')||poleHas(closed.livePorts,'n');
    const reversed=poleHas(closed.livePorts,'n') && poleHas(closed.neutralPorts,'l');
    const neutralConnected=poleHas(closed.neutralPorts,reversed?'l':'n') &&
      branches.some(b=>closed.branchSupply[b.id].powered && closed.loadPaths(b.id)[1].has(id+(reversed?':l':':n')));
    const hasWire=['l-in','l-out','n-in','n-out'].some(p=>connected.has(id+':'+p));
    const hasNeutral=poleHas(closed.neutralPorts,reversed?'l':'n') && ['in','out'].every(side=>connected.has(id+':'+(reversed?'l':'n')+'-'+side));
    const hasReturn=branches.some(b=>closed.branchSupply[b.id].returnReady || closed.branchSupply[b.id].reversed);
    const state=!device.on && !device.tripped?'off':!hasWire?'unwired':!linePowered?'unpowered':
      !hasNeutral || !hasReturn || !downstreamBranchIds.length?'incomplete':'on';
    return {state,branchFeeds,downstreamBranchIds,linePowered,neutralConnected,reversed};
  }
  // Compare net current through the same core across *all* downstream loads.
  // Every room uses the same model voltage, so watt intervals have the same
  // sign and zero point as current intervals. Unspecified watts count as
  // positive but unknown. A bypass divides current by unknown impedances.
  function residual(ident, drawing) {
    let low=0, high=0, lowOpen=false, highOpen=false, nonzero=false, contributors=0, magnitude=0;
    const reasons=new Set();
    for (const {paths:[hot,cold],watts,unknown} of drawing) {
      const a=hot.get(ident+':l') || hot.get(ident+':n') || 0;
      const b=cold.get(ident+':n') || cold.get(ident+':l') || 0;
      if (a===b && a!=='split') continue;
      const split=a==='split'||b==='split';
      const lo=(a==='split'?-1:a)-(b==='split'?1:b);
      const hi=(a==='split'?1:a)-(b==='split'?-1:b);
      const reason=!a?bypassedRcdLine:!b?missingRcdReturn:
        a==='split'?'rcd-line-parallel':b==='split'?'rcd-neutral-parallel':'rcd-current-direction';
      reasons.add(reason);
      contributors++;
      // When one pole alone carries a nonzero fraction, even its unknown
      // direction cannot make that one load's residual zero.
      nonzero=lo>0 || hi<0 || split && !(a==='split' && b==='split');
      magnitude += watts*Math.max(Math.abs(lo),Math.abs(hi));
      low += unknown && lo<0 ? -Infinity : watts*lo;
      high += unknown && hi>0 ? Infinity : watts*hi;
      lowOpen ||= split || unknown && lo>0;
      highOpen ||= split || unknown && hi<0;
    }
    // Decimal lamp ratings can reach the same sum by different addition orders.
    const precision=Number.EPSILON*magnitude*(contributors+1);
    if (Math.abs(low)<=precision) low=0;
    if (Math.abs(high)<=precision) high=0;
    const trip=low>0 || high<0 || low===0 && lowOpen || high===0 && highOpen || contributors===1 && nonzero;
    const ambiguous=!trip && (low!==high || lowOpen || highOpen);
    const reasonCode=trip ? reasons.size===1 ? [...reasons][0] : 'rcd-current-imbalance' : null;
    return {reasonCode,ambiguous};
  }
  function describeOpenMains(panel, closedRcds, result) {
    for (const main of panel.devices.filter(d=>d.kind==='main' && !d.on && !d.tripped)) {
      // Prove that this manual opening interrupted this branch. An unrelated
      // open main or a branch with its own bypass must keep its own diagnosis.
      const devices=panel.devices.map(d=>d===main ? {...d,on:true} : d);
      const restored=traceCircuit({...panel,devices},closedRcds);
      for (const [id,feed] of Object.entries(result.branchSupply)) {
        const supplied=restored.branchSupply[id];
        if (feed.powered || !supplied.powered || restored.fault) continue;
        feed.openMain=true;
        if (feed.neutralLive && supplied.reversed) feed.openInputReversed=true;
      }
    }
    return result;
  }
  function evaluate(panel, loadedBranchIds = []) {
    const rcds = panel.devices.filter(d => d.kind === 'rcd');
    const operating = new Set(rcds.filter(d => d.on && !d.tripped).map(d => d.id));
    const supply = traceCircuit(panel,operating);
    const rcdStatus = {}, branchRcdTrip = {};
    if (!rcds.length) return {...describeOpenMains(panel,operating,supply),rcdStatus,branchRcdTrip};
    const branches = panel.devices.filter(d => d.kind === 'branch');
    const weighted=typeof loadedBranchIds?.get==='function';
    const requested=weighted?loadedBranchIds:new Set(loadedBranchIds);
    const drawing=[];
    for (const branch of branches) {
      if (!supply.branchSupply[branch.id].powered) continue;
      const demand=weighted?requested.get(branch.id):null;
      const watts=(branch.extraWatts || 0)+(demand?.knownWatts || 0);
      const unknown=weighted ? (demand?.unknownGroups || 0)>0 : requested.has(branch.id);
      if(watts>0 || unknown) drawing.push({paths:supply.loadPaths(branch.id),watts,unknown});
    }
    const connected = new Set([...panel.wires.flatMap(w => [w.from,w.to]), ...branches.map(b=>branchReturn(panel,b.id)).filter(Boolean)]);
    function inspect(d, contacts, baseline) {
      const other = new Set(contacts);
      if (other.delete(d.id)) return inspectRcd(d,branches,connected,baseline,traceCircuit(panel,other));
      other.add(d.id);
      return inspectRcd(d,branches,connected,traceCircuit(panel,other),baseline);
    }
    const latched = new Set(rcds.filter(d => d.tripped).map(d => d.id));
    const tripReasons = new Map(rcds.filter(d => d.tripped).map(d => [d.id,d.tripReason]));
    const observations = new Map();
    for (const d of rcds) {
      const info = inspect(d,operating,supply);
      observations.set(d.id,info);
      if (!operating.has(d.id)) continue;
      const current=residual(d.id,drawing);
      info.currentUncertain=current.ambiguous;
      if(current.reasonCode) tripReasons.set(d.id,current.reasonCode);
    }
    const changed = tripReasons.size !== latched.size;
    const remaining = new Set([...operating].filter(id => !tripReasons.has(id)));
    const result = changed ? traceCircuit(panel,remaining) : supply;
    // For persisted trips, evaluate their former paths together. This keeps
    // two open series devices from hiding each other's isolated downstream.
    const beforeTrips = new Set([...operating,...latched]);
    const reference = latched.size ? traceCircuit(panel,beforeTrips) : supply;
    for (const d of rcds) {
      const activeTrip = tripReasons.has(d.id);
      let info = observations.get(d.id);
      if (activeTrip && latched.size) info = inspect(d,beforeTrips,reference);
      if (!activeTrip && changed) info = inspect(d,remaining,result);
      const reasonCode = tripReasons.get(d.id) || null;
      rcdStatus[d.id] = {state:activeTrip ? 'tripped' : info.state, reasonCode,
        downstreamBranchIds:info.downstreamBranchIds, neutralConnected:info.neutralConnected,
        reversed:info.reversed, currentUncertain:info.currentUncertain===true, linePowered:['l-in','l-out','n-in','n-out'].some(side=>result.livePorts.has(d.id+':'+side))};
      if (activeTrip) for (const branch of branches) {
        const id = branch.id;
        const lostLive = info.branchFeeds.includes(id) && !result.branchSupply[id].powered;
        const lostReturn = reference.branchSupply[id].powered && !result.branchSupply[id].powered &&
          reference.loadPaths(id)[1].has(d.id+(info.reversed?':l':':n'));
        if ((lostLive || lostReturn) && !branchRcdTrip[id]) branchRcdTrip[id] = {deviceId:d.id,deviceName:d.name,reasonCode};
      }
    }
    return {...describeOpenMains(panel,remaining,result),rcdStatus,branchRcdTrip};
  }
  const shortReasons=new Set(['output-neutral-short','line-neutral-short','panel-neutral-short']);
  function isBranchShort(device) {
    return device?.kind==='branch' && device.tripped===true && shortReasons.has(device.tripReason);
  }
  // Keep the opposite supply, distribution hardware and other circuits' return
  // paths intact. The suspect leads are the actual crossings into that network
  // from this breaker's outgoing conductor. Their creation order is irrelevant.
  function shortingWires(graph,port,oppositePorts,infrastructure,returns) {
    const kept=new Set(oppositePorts);
    function grow(allow) {
      for (const n of kept) for (const e of graph.get(n)) {
        const next=e.a===n?e.b:e.a;
        if (next!==port && allow(next,e)) kept.add(next);
      }
    }
    grow(next=>infrastructure.has(next));
    const source=oppositePorts.find(n=>n==='supply:L' || n==='supply:N');
    // A user may have used a spare input as an intermediate return terminal.
    // Preserve every parallel route serving other loads (blocks on their return
    // paths), but never follow a spur out and back through the faulty output.
    if (source && returns.some(n=>n!==port && !kept.has(n))) {
      const separate=new Map();
      for (const [n,edges] of graph) if (n!==port) {
        separate.set(n,edges.filter(e=>e.a!==port && e.b!==port));
      }
      const path=conductorPaths(separate);
      for (const n of returns) if (n!==port && !kept.has(n)) {
        path(source,n,e=>{kept.add(e.a);kept.add(e.b);});
      }
      grow((next,e)=>!e.wireId);
    }
    const outgoing=new Set([port]), wires=new Set();
    for (const n of outgoing) for (const e of graph.get(n)) {
      const next=e.a===n?e.b:e.a;
      if (!kept.has(next)) outgoing.add(next);
      else if (e.wireId) wires.add(e.wireId);
    }
    return [...wires].sort((a,b)=>Number(a.slice(1))-Number(b.slice(1)));
  }
  function breakerShorts(panel,{whenClosed=false}={}) {
    const shorts=new Map();
    if (!panel) return shorts;
    const conducting=d=>whenClosed || (d.on && !d.tripped);
    const branches=panel.devices.filter(d=>d.kind==='branch' && conducting(d));
    const outputs=new Set(branches.map(d=>d.id+':out'));
    if (!panel.wires.some(w=>outputs.has(w.from)||outputs.has(w.to))) return shorts;
    const rcds=new Set(panel.devices.filter(d=>d.kind==='rcd' && conducting(d)).map(d=>d.id));
    // With branch contacts removed, each component is a physical conductor.
    // RCD L/N remain distinct. An unprotected short upstream of these branches
    // cannot be isolated by opening an unrelated outgoing breaker.
    const graph=conductorGraph(panel,rcds,false,whenClosed);
    const net=new Map();
    for (const port of graph.keys()) {
      if (net.has(port)) continue;
      const queue=[port];net.set(port,port);
      for (let i=0;i<queue.length;i++) for (const edge of graph.get(queue[i])) {
        const next=edge.a===queue[i]?edge.b:edge.a;
        if (!net.has(next)) {net.set(next,port);queue.push(next);}
      }
    }
    const live=net.get('supply:L'), neutral=net.get('supply:N');
    if (live===neutral) return shorts;
    const adjacent=new Map([...new Set(net.values())].map(id=>[id,[]]));
    const contacts=branches.map(d=>({id:d.id,in:net.get(d.id+':in'),out:net.get(d.id+':out')}));
    for (const edge of contacts) if (edge.in!==edge.out) {
      adjacent.get(edge.in).push(edge);
      adjacent.get(edge.out).push(edge);
    }
    function fedFrom(source,opposite,forwardOnly) {
      const reached=new Set([source]);
      for (const n of reached) for (const edge of adjacent.get(n)) {
        if (forwardOnly && edge.in!==n) continue;
        const next=edge.in===n?edge.out:edge.in;
        if (next!==opposite) reached.add(next);
      }
      return reached;
    }
    const fromLive=fedFrom(live,neutral,false), fromNeutral=fedFrom(neutral,live,false);
    const feedL=fedFrom(live,neutral,true), feedN=fedFrom(neutral,live,true);
    const faults=[];
    for (const edge of contacts) {
      if (edge.in===edge.out) continue;
      // Test the actual boundary contact, not every upstream breaker whose
      // opening would also remove power. Direction is irrelevant to a metal
      // contact when tracing an ordinary output-to-rail short.
      let hot;
      if (edge.out===neutral && fromLive.has(edge.in)) hot=true;
      else if (edge.out===live && fromNeutral.has(edge.in)) hot=false;
      // Two separately protected outputs can also join, one supplied from
      // each pole. Only their incoming feeders carry this short, not spurs.
      else if (feedL.has(edge.in) && !feedN.has(edge.in) && feedN.has(edge.out)) hot=true;
      else if (feedN.has(edge.in) && !feedL.has(edge.in) && feedL.has(edge.out)) hot=false;
      else continue;
      faults.push({...edge,hot});
    }
    const branchPorts=new Set(panel.devices.filter(d=>d.kind==='branch').flatMap(d=>[d.id+':in',d.id+':out']));
    const infrastructure=new Set([...graph.keys()].filter(id=>!branchPorts.has(id)));
    const returns=[...new Set(panel.devices.filter(d=>d.kind==='branch').map(d=>branchReturn(panel,d.id)).filter(Boolean))];
    for (const fault of faults) {
      const oppositePort=fault.hot?'supply:N':'supply:L';
      const ends=faults.filter(f=>f.hot!==fault.hot && f.out===fault.out).map(f=>f.id+':out');
      if (net.get(oppositePort)===fault.out) ends.push(oppositePort);
      if (ends.length) shorts.set(fault.id,shortingWires(graph,fault.id+':out',ends,infrastructure,returns));
    }
    return shorts;
  }
  // Number physical board wires in their installed order, independently of room schedules.
  function shortWireSchedule(panel) {
    if (!panel) return [];
    const faults=breakerShorts(panel,{whenClosed:true});
    if (!faults.size) return [];
    const byWire=new Map();
    for (const [branchId,ids] of faults) for (const id of ids) {
      if (!byWire.has(id)) byWire.set(id,[]);
      byWire.get(id).push(branchId);
    }
    const rows=[];
    panel.wires.forEach((wire,index)=>{
      const branchIds=byWire.get(wire.id);
      if (branchIds) rows.push({...wire,number:index+1,branchIds});
    });
    return rows;
  }
  function settleBranchShorts(panel,roomShorts) {
    if (!panel) return panel;
    const board=breakerShorts(panel);
    const latch=(d,reason,wires)=>({...d,...(d.model===Protection.id ? {testWatts:null,elapsedSeconds:0,tripAmps:null,tripSeconds:null}:{}),
      on:false,tripped:true,tripReason:reason,...(wires?{tripWireIds:wires}:{})});
    if (board.size) panel={...panel,devices:panel.devices.map(d=>
      board.has(d.id)?latch(d,'panel-neutral-short',board.get(d.id)):d)};
    const rooms=typeof roomShorts?.has==='function'?roomShorts:new Set(roomShorts||[]);
    if (!rooms.size) return panel;
    const supply=evaluate(panel);
    let changed=false;
    const devices=panel.devices.map(d=>{
      if(d.kind!=='branch' || !d.on || d.tripped || !rooms.has(d.id) || !supply.branchSupply[d.id]?.powered)return d;
      changed=true;
      return latch(d,rooms.get?.(d.id)||'output-neutral-short');
    });
    return changed?{...panel,devices}:panel;
  }
  function settleRcdTrips(panel, loadedBranchIds) {
    if (!panel?.devices.some(d => d.kind === 'rcd' && d.on && !d.tripped)) return panel;
    const {rcdStatus} = evaluate(panel,loadedBranchIds);
    let changed = false;
    const devices = panel.devices.map(d => {
      if (d.kind !== 'rcd' || d.tripped || rcdStatus[d.id].state !== 'tripped') return d;
      changed = true;
      return {...d,on:false,tripped:true,tripReason:rcdStatus[d.id].reasonCode};
    });
    return changed ? {...panel,devices} : panel;
  }
  // This migration is narrower than an ordinary "balanced" reading. Two
  // opposite wiring errors can cancel at a core, and no load reads zero too.
  function hasLoadedDoubleSwap(panel, deviceId, demand) {
    const operating = new Set(panel.devices.filter(d => d.kind === 'rcd' && d.on && !d.tripped).map(d => d.id));
    if (!operating.delete(deviceId)) return false;
    const open = traceCircuit(panel, operating);
    if (!open.livePorts.has(deviceId + ':n-in') || !open.neutralPorts.has(deviceId + ':l-in') ||
        open.livePorts.has(deviceId + ':n-out') || open.neutralPorts.has(deviceId + ':l-out')) return false;
    operating.add(deviceId);
    const closed = traceCircuit(panel, operating);
    if (closed.fault) return false;
    let loaded = false;
    for (const branch of panel.devices.filter(d => d.kind === 'branch')) {
      const feed = closed.branchSupply[branch.id], load = demand.get(branch.id);
      if (!feed.powered || !(branch.extraWatts > 0 || load?.knownWatts > 0 || load?.unknownGroups > 0)) continue;
      const [hot, returning] = closed.loadPaths(branch.id);
      const line = deviceId + ':l', neutral = deviceId + ':n';
      if (![hot, returning].some(path => path.has(line) || path.has(neutral))) continue;
      if (feed.reversed || hot.get(neutral) !== 1 || returning.get(line) !== 1 ||
          hot.has(line) || returning.has(neutral)) return false;
      loaded = true;
    }
    return loaded;
  }
  // A branch feeds the outgoing lighting L. The shared panel load:N returns
  // the assigned lighting circuits. Each lamp also needs its local lighting wiring.
  function lampPowered(panel, id, result) {
    const assignments = panel?.assignments;
    const branch = assignments?.[id];
    if (branch == null || Object.values(assignments).some(other => other !== branch)) return false;
    const state = result || evaluate(panel);
    return state.branchSupply[branch]?.powered===true;
  }
  function setLoad(panel, id, watts) {
    const device = deviceById(panel, id);
    check(device.model === Protection.id, '此分路尚未安裝 BH 保護元件。');
    check(Number.isSafeInteger(watts) && watts >= 0 && watts <= Protection.maxWatts, '試驗負載須為 0 至 22,000 W 的整數。');
    if (device.extraWatts === watts) return panel;
    return settleRcdTrips(replace(panel, {...device, extraWatts:watts, elapsedSeconds:0, testWatts:null}));
  }
  function protectionStatus(panel, id, loadsByBranch = {}, supply = evaluate(panel)) {
    const device = deviceById(panel, id);
    check(device.model === Protection.id, '此元件沒有 BH 保護特性。');
    const path = Current.downstream(panel,id,evaluate,supply);
    let lampWatts = 0, unknownLamps = 0, testLoadWatts = 0;
    const supplying = path.branchIds.filter(branchId=>supply.branchSupply[branchId]?.powered);
    for (const branchId of supplying) {
      const demand = loadsByBranch[branchId];
      if (demand) {
        check(Number.isFinite(demand.knownWatts) && demand.knownWatts >= 0 &&
          Number.isInteger(demand.unknownGroups) && demand.unknownGroups >= 0, '燈具分路負載資料無效。');
        lampWatts += demand.knownWatts;
        unknownLamps += demand.unknownGroups;
      }
      testLoadWatts += deviceById(panel,branchId).extraWatts || 0;
    }
    const flowing = device.on && supplying.length>0 && !supply.fault;
    const watts = flowing ? lampWatts + testLoadWatts : 0;
    const uncertainPath = device.on && (supply.fault || path.ambiguous);
    const amps = uncertainPath ? null : watts / Protection.nominalVolts;
    const ratio = amps === null ? null : amps / Protection.ratedAmps;
    const tripBand = Protection.band(ratio);
    const tripAfterSeconds = Protection.seconds(tripBand);
    let status;
    if (device.tripped) status = 'tripped';
    else if (!device.on) status = 'off';
    else if (supply.fault) status = 'fault';
    else if (path.ambiguous) status = 'bypass';
    else if (!supplying.length) status = 'no-supply';
    else if (tripBand) status = 'overload';
    else if (ratio > 1) status = 'outside-range';
    else status = unknownLamps ? 'unknown' : 'normal';
    return {status, extraWatts:device.extraWatts, testLoadWatts, lampWatts, unknownLamps,
      watts, amps, ratio, currentKnown:!uncertainPath && !unknownLamps, tripBand, tripAfterSeconds,
      elapsedSeconds:tripBand && device.testWatts === watts ? device.elapsedSeconds : 0};
  }
  function advance(panel, seconds, loadsByBranch = {}) {
    check(Number.isSafeInteger(seconds) && seconds > 0 && seconds <= 86400, '試驗時間須為 1 至 86,400 秒的整數。');
    const loaded = Object.keys(loadsByBranch).filter(id => loadsByBranch[id].knownWatts > 0);
    let remaining = seconds, state = settleRcdTrips(panel,loaded);
    // Advance only to the first trip. Its opened contact can remove a series
    // load, so later trips within this user step must use the new topology.
    while (remaining > .0000001) {
      const supply = evaluate(state), tests = new Map();
      let step = remaining;
      for (const device of state.devices) {
        if (device.model !== Protection.id || device.tripped) continue;
        const test = protectionStatus(state, device.id, loadsByBranch, supply);
        if (test.tripAfterSeconds !== null) {
          step = Math.min(step, test.tripAfterSeconds - test.elapsedSeconds);
        }
        tests.set(device.id, test);
      }
      const devices = state.devices.map(device => {
        const test = tests.get(device.id);
        if (!test) return device;
        if (test.tripAfterSeconds === null) {
          return device.testWatts === null ? device : {...device, testWatts:null, elapsedSeconds:0};
        }
        const elapsedSeconds = Math.round((test.elapsedSeconds + step) * 1000) / 1000;
        if (elapsedSeconds >= test.tripAfterSeconds) {
          return {...device, on:false, tripped:true, tripAmps:test.amps, tripSeconds:test.tripAfterSeconds,
            testWatts:null, elapsedSeconds:0};
        }
        return {...device, elapsedSeconds, testWatts:test.watts};
      });
      if (devices.some((d,i) => d !== state.devices[i])) state = {...state, devices};
      remaining -= step;
    }
    return state;
  }
  function lampIds(lamps) {
    return (lamps || []).map(lamp => typeof lamp === 'string' ? lamp : lamp.id);
  }
  function createEmpty(lamps) {
    return {version: 1, width: 420, height: 500, devices: [], wires: [], rails: [],
      assignments: Object.fromEntries(lampIds(lamps).map(id => [id, null])), nextId: 1};
  }
  function createDefault(lamps) {
    let panel = createEmpty(lamps);
    panel = add(panel, 'main', 175, 75);
    panel = add(panel, 'bh', 85, 200);
    panel = add(panel, 'branch', 285, 215);
    panel = add(panel, 'neutral', 55, 380);
    panel = add(panel, 'earth', 255, 380);
    panel = rename(panel, 'd2', '客廳照明');
    panel = rename(panel, 'd3', '房間照明');
    panel = addRail(panel, 25, 115, 370);
    panel = addRail(panel, 145, 249, 250);
    for (const [from, to] of [['supply:L','d1:in'], ['d1:out','d2:in'], ['d1:out','d3:in'],
      ['supply:N','d4:1'], ['supply:PE','d5:1'], ['d4:6','load:N']]) panel = connect(panel, from, to);
    panel.assignments = Object.fromEntries(lampIds(lamps).map(id => [id, 'd2']));
    return panel;
  }
  function normalize(raw, lamps) {
    if (raw == null) return null;
    check(record(raw) && [1,2].includes(raw.version), '配電盤資料版本不相容。');
    boardBounds(raw.width, raw.height);
    const base = {...createEmpty(), width: raw.width, height: raw.height, version:raw.version};
    const panel = raw.outletSide === undefined ? base : setOutlet(base, raw.outletSide);
    const ids = new Set();
    function claim(id, prefix) {
      check(typeof id === 'string' && new RegExp('^' + prefix + '[1-9][0-9]{0,8}$').test(id) && !ids.has(id), '配電盤物件代號無效或重複。');
      ids.add(id);
      panel.nextId = Math.max(panel.nextId, Number(id.slice(1)) + 1);
      return id;
    }
    for (const [key,max] of [['devices',limits.devices],['rails',limits.rails],['wires',limits.wires]]) {
      check(Array.isArray(raw[key]) && raw[key].length <= max, '配電盤清單格式或數量不正確。');
    }
    for (const d of raw.devices) {
      check(record(d) && d.kind !== 'bh' && own(catalog, d.kind) && typeof d.on === 'boolean', '配電盤元件格式不正確。');
      const shorted = d.kind==='branch' && shortReasons.has(d.tripReason);
      const protection = d.model === undefined ? {} : Protection.normalize(shorted ? {...d,tripped:false} : d, raw.version);
      if (shorted) {
        check(d.tripped===true && !d.on,'短路跳脫紀錄不正確。');
        protection.tripped=true;protection.tripReason=d.tripReason;
        if (d.tripWireIds!==undefined) {
          check(d.tripReason==='panel-neutral-short' && Array.isArray(d.tripWireIds) && d.tripWireIds.length<=limits.wires &&
            new Set(d.tripWireIds).size===d.tripWireIds.length && d.tripWireIds.every(id=>typeof id==='string' && /^w[1-9][0-9]{0,8}$/.test(id)),'盤內短路線號不正確。');
          protection.tripWireIds=[...d.tripWireIds];
        }
      }
      if (d.kind === 'rcd' && (d.tripped || d.tripReason !== undefined)) {
        check(d.tripped === true && !d.on && [missingRcdReturn,bypassedRcdLine,'rcd-neutral-parallel','rcd-line-parallel','rcd-current-direction','rcd-current-imbalance'].includes(d.tripReason), '漏電斷路器跳脫紀錄不正確。');
        protection.tripped = true;
        protection.tripReason = d.tripReason;
      }
      const reason = placementError(panel, placementKind(d), d.x, d.y);
      check(!reason, reason);
      panel.devices.push({id: claim(d.id, 'd'), kind: d.kind, name: label(d.name), x: d.x, y: d.y, on: isBreaker(d.kind) && d.on, ...protection});
    }
    for (const r of raw.rails) {
      check(record(r), '導軌格式不正確。');
      checkRail(panel, r.x, r.y, r.length);
      panel.rails.push({id: claim(r.id,'r'), x: r.x, y: r.y, length: r.length});
    }
    check(panel.devices.every(d => d.kind !== 'rcd' || panel.rails.some(r => onRail(r,d))), '漏電斷路器須安裝在 DIN 導軌。');
    const terminals = new Set(ports(panel).map(p => p.id));
    const pairs = new Set();
    for (const w of raw.wires) {
      check(record(w) && terminals.has(w.from) && terminals.has(w.to) && w.from !== w.to, '盤內導線的端點不存在或重複。');
      const pair = [w.from,w.to].sort().join('|');
      check(!pairs.has(pair), '盤內導線重複。');
      pairs.add(pair);
      panel.wires.push({id: claim(w.id, 'w'), from: w.from, to: w.to});
    }
    if (raw.branchReturns!==undefined){
      check(record(raw.branchReturns),'分路回線格式不正確。');
      for (const [branch,port] of Object.entries(raw.branchReturns)) {
        check(panel.devices.some(d=>d.kind==='branch' && d.id===branch) && (port===null||terminals.has(port)),'分路回線端子不存在。');
        if(port!=='load:N')(panel.branchReturns??={})[branch]=port;
      }
    }
    check(record(raw.assignments), '燈具分路指派格式不正確。');
    const knownLamps = lamps === undefined ? null : new Set(lampIds(lamps));
    const branches = new Set(panel.devices.filter(d => d.kind === 'branch').map(d => d.id));
    for (const [id, branch] of Object.entries(raw.assignments)) {
      check(isId(id) && (branch === null || branches.has(branch)), '燈具指派到不存在的分路。');
      if (!knownLamps || knownLamps.has(id)) panel.assignments[id] = branch;
    }
    check(Number.isSafeInteger(raw.nextId) && raw.nextId > 0 && raw.nextId < 1000000000 && panel.nextId < 1000000000, '配電盤代號序號不正確。');
    panel.nextId = Math.max(raw.nextId, panel.nextId);
    return panel;
  }
  return Object.freeze({limits, size, outletLabels, outletCenters, outletSide, setOutlet, placementKind, findUpgradePosition, upgradeBranch, setLoad, protectionStatus, advance, ports, previewPlacement, findSpace, createDefault, createEmpty, normalize,
    resize, add, move, remove, rename, toggle, connect, disconnect, assign, evaluate, branchReturn, setBranchReturn, incomingNeutralShort, breakerShorts, shortWireSchedule, isBranchShort, settleBranchShorts, settleRcdTrips, hasLoadedDoubleSwap, lampPowered, addRail, moveRail, removeRail});
});
