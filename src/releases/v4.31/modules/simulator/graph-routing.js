(function (root, factory) {
  'use strict';
  const routing = factory();
  if (typeof module === 'object' && module.exports) module.exports = routing;
  if (root) root.GraphRouting = routing;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const EPSILON = 1e-7;
  const TERMINAL_OFFSETS = Object.freeze({ a: -38, b: 38 });

  function point(value) {
    if (!value || !Number.isFinite(value.x) || !Number.isFinite(value.y)) {
      throw new TypeError('接線位置必須含有限的 x、y 座標。');
    }
    return { x: value.x, y: value.y };
  }

  function same(a, b) { return Math.abs(a - b) < EPSILON; }
  function number(value) { return String(Number(value.toFixed(4))); }
  function coordinate(p) { return number(p.x) + ',' + number(p.y); }
  function between(value, a, b) {
    return value >= Math.min(a, b) - EPSILON && value <= Math.max(a, b) + EPSILON;
  }

  function polylineSegments(points, source, owner, kind) {
    const segments = [];
    for (let index = 1; index < points.length; index++) {
      const a = point(points[index - 1]);
      const b = point(points[index]);
      if (same(a.x, b.x) && same(a.y, b.y)) continue;
      const horizontal = same(a.y, b.y);
      if (!horizontal && !same(a.x, b.x)) throw new TypeError('導線須使用水平、垂直路徑。');
      segments.push({ id: owner + ':' + index, source, owner, kind, a, b, axis: horizontal ? 'horizontal' : 'vertical' });
    }
    return segments;
  }

  function crossingAt(horizontal, vertical) {
    if (horizontal.source === vertical.source || horizontal.axis !== 'horizontal' || vertical.axis !== 'vertical') return null;
    if (!between(vertical.a.x, horizontal.a.x, horizontal.b.x) || !between(horizontal.a.y, vertical.a.y, vertical.b.y)) return null;
    return {
      x: vertical.a.x,
      y: horizontal.a.y,
      horizontalSource: horizontal.source,
      verticalSource: vertical.source,
      horizontalSegment: horizontal.id,
      verticalSegment: vertical.id,
      atHorizontalEndpoint: same(vertical.a.x, horizontal.a.x) || same(vertical.a.x, horizontal.b.x)
    };
  }

  // One calculation supplies both the visible path and the precise arc used to
  // mask the crossed net. Rendering order must not change which wires connect.
  function bridgesOn(horizontal, allSegments, radius) {
    const { a, b, source } = horizontal;
    const direction = b.x > a.x ? 1 : -1;
    const locations = [];
    for (const vertical of allSegments) {
      const crossing = crossingAt(horizontal, vertical);
      if (!crossing || crossing.atHorizontalEndpoint) continue;
      let location = locations.find(item => same(item.x, crossing.x));
      if (!location) { location = { x: crossing.x, verticalSources: new Set() }; locations.push(location); }
      location.verticalSources.add(vertical.source);
    }
    locations.sort((first, second) => direction * (first.x - second.x));
    return locations.map((location, index) => {
      const x = location.x;
      const previousX = index > 0 ? locations[index - 1].x : a.x;
      const nextX = index + 1 < locations.length ? locations[index + 1].x : b.x;
      // Closely spaced wires retain separate bridges without overlapping arcs.
      const r = Math.min(radius, Math.abs(x - previousX) * .45, Math.abs(nextX - x) * .45);
      const start = { x: x - direction * r, y: a.y };
      const end = { x: x + direction * r, y: a.y };
      const arc = 'A' + number(r) + ',' + number(r) + ' 0 0 ' + (direction > 0 ? '1 ' : '0 ') + coordinate(end);
      return {
        x, y: a.y, radius: r, start, end,
        path: 'M' + coordinate(start) + arc,
        arc,
        horizontalSource: source,
        horizontalSegment: horizontal.id,
        verticalSources: Array.from(location.verticalSources)
      };
    });
  }

  // Bridges belong to the horizontal wire, including when a vertical wire ends
  // exactly at the crossing. They are visual overpasses, never electrical nodes.
  function routePolyline(points, allSegments, source, radius = 6, owner = 'path') {
    if (!Array.isArray(points) || points.length === 0) return { path: '', bridges: [] };
    if (!Number.isFinite(radius) || radius <= 0) throw new TypeError('跨線拱橋半徑必須大於零。');
    const clean = points.map(point);
    let path = 'M' + coordinate(clean[0]);
    const bridges = [];
    for (let index = 1; index < clean.length; index++) {
      const a = clean[index - 1];
      const b = clean[index];
      if (same(a.x, b.x)) { path += 'V' + number(b.y); continue; }
      if (!same(a.y, b.y)) throw new TypeError('跨線拱橋只支援正交路徑。');
      const horizontal = { a, b, source, axis: 'horizontal', id: owner + ':' + index };
      for (const bridge of bridgesOn(horizontal, allSegments, radius)) {
        path += 'H' + number(bridge.start.x) + bridge.arc;
        bridges.push(bridge);
      }
      path += 'H' + number(b.x);
    }
    return { path, bridges };
  }

  function junctionsFor(segments, source) {
    const own = segments.filter(segment => segment.source === source);
    const candidates = [];
    function add(x, y) {
      if (!candidates.some(p => same(p.x, x) && same(p.y, y))) candidates.push({ x, y });
    }
    for (const segment of own) { add(segment.a.x, segment.a.y); add(segment.b.x, segment.b.y); }
    const verticals = own.filter(segment => segment.axis === 'vertical');
    for (const horizontal of own.filter(segment => segment.axis === 'horizontal')) {
      for (const vertical of verticals) {
        if (between(vertical.a.x, horizontal.a.x, horizontal.b.x) && between(horizontal.a.y, vertical.a.y, vertical.b.y)) add(vertical.a.x, horizontal.a.y);
      }
    }
    const junctions = [];
    for (const p of candidates) {
      const directions = new Set();
      for (const segment of own) {
        const horizontal = segment.axis === 'horizontal';
        const fixed = horizontal ? 'y' : 'x';
        const running = horizontal ? 'x' : 'y';
        if (!same(segment.a[fixed], p[fixed]) || !between(p[running], segment.a[running], segment.b[running])) continue;
        if (Math.min(segment.a[running], segment.b[running]) < p[running] - EPSILON) directions.add(horizontal ? 'left' : 'up');
        if (Math.max(segment.a[running], segment.b[running]) > p[running] + EPSILON) directions.add(horizontal ? 'right' : 'down');
      }
      // Count geometric directions, not repeated path endpoints. A normal L
      // bend has two directions even if it is drawn by separate subpaths.
      if (directions.size >= 3) junctions.push({ ...p, source, degree: directions.size, directions: Array.from(directions).sort() });
    }
    return junctions.sort((a, b) => a.y - b.y || a.x - b.x);
  }

  function warningsFor(segments, joins = []) {
    const warnings = [];
    for (let first = 0; first < segments.length; first++) {
      const a = segments[first];
      for (let second = first + 1; second < segments.length; second++) {
        const b = segments[second];
        if (a.source === b.source) continue;
        const joined = joins.some(join => (join.linkSource === a.source && join.source === b.source || join.linkSource === b.source && join.source === a.source) && [a, b].every(segment => segment.axis === 'horizontal' ? same(segment.a.y, join.y) && between(join.x, segment.a.x, segment.b.x) : same(segment.a.x, join.x) && between(join.y, segment.a.y, segment.b.y)));
        if (joined) continue;
        if (a.axis !== b.axis) {
          const h = a.axis === 'horizontal' ? a : b;
          const v = a.axis === 'vertical' ? a : b;
          const crossing = crossingAt(h, v);
          // A bridge cannot preserve both an endpoint and a different net at the
          // identical coordinate. Report this layout collision instead of adding
          // a false junction or silently moving an electrical terminal.
          if (crossing && crossing.atHorizontalEndpoint) warnings.push({ type: 'endpoint-collision', sources: [h.source, v.source], segments: [h.id, v.id], x: crossing.x, y: crossing.y });
          continue;
        }
        const horizontal = a.axis === 'horizontal';
        const fixedAxis = horizontal ? 'y' : 'x';
        const runningAxis = horizontal ? 'x' : 'y';
        if (!same(a.a[fixedAxis], b.a[fixedAxis])) continue;
        const start = Math.max(Math.min(a.a[runningAxis], a.b[runningAxis]), Math.min(b.a[runningAxis], b.b[runningAxis]));
        const end = Math.min(Math.max(a.a[runningAxis], a.b[runningAxis]), Math.max(b.a[runningAxis], b.b[runningAxis]));
        if (end > start + EPSILON) warnings.push({ type: 'collinear-overlap', sources: [a.source, b.source], segments: [a.id, b.id], axis: a.axis, start, end });
        else if (same(start, end)) warnings.push({ type: 'endpoint-collision', sources: [a.source, b.source], segments: [a.id, b.id], [fixedAxis]: a.a[fixedAxis], [runningAxis]: start });
      }
    }
    return warnings;
  }

  const OUTPUTS = ['white', 'blue', 'yellow'];
  const CHANNEL = {white:'白線組', blue:'藍線組', yellow:'黃線組', neutral:'中性線組', live:'火線組', switchedLive:'控制線組'};
  // Rack membership follows the connected IC output, independent of which
  // socket carries the return. The two actual connections stay untouched.
  function rackChannel(group) {
    const {a,b}=group.connections;
    if(OUTPUTS.includes(a))return a;
    if(OUTPUTS.includes(b))return b;
    return a;
  }

  function jumperRows(id,notes) {
    const rows=[];
    for(const end of ['a','b']){
      const port='lamp:'+id+':'+end, note=notes?.get(port);
      if(!note)continue;
      let text='',used=0;
      for(const c of end.toUpperCase()+' '+note) {
        const glyph=c.codePointAt(0)<128?8:13;
        if(text && used+glyph>360){rows.push({port,text});text='';used=0;}
        text+=c; used+=glyph;
      }
      if(text)rows.push({port,text});
    }
    return rows;
  }

  function desktopLayout(groups, junctions = [], links = [], options = {}) {
    const organized = Boolean(options.organized);
    const evaluations = new Map((options.evaluatedGroups || []).map(g => [g.id,g]));
    const lamps = {}, clusters = [], branchOffsets = {}, branchApproaches = {};
    const chip = {x:180,y:50,w:240,h:150};
    const switchGeometry = {a:64,b:124,y:110,inputX:180};
    const sources = {live:{x:40,y:48}, switchedLive:{x:180,y:110}, neutral:{x:944,y:64}};
    const railXs = {live:40,switchedLive:146,neutral:944};
    const columns = [360,590,820], rowHeights = [], channels = new Map();
    for(const group of groups) {
      const key = rackChannel(group);
      if(!channels.has(key)) channels.set(key,[]);
      channels.get(key).push(group);
    }
    const order = [...OUTPUTS.filter(id => channels.has(id)),...OUTPUTS.filter(id => !channels.has(id))];
    const other = [...channels.keys()].filter(id => !OUTPUTS.includes(id));
    const sequence = organized ? [...order,...other].flatMap(key => channels.get(key) || []) : groups;
    let cy = organized ? 268 : 350;
    for (const [i, group] of sequence.entries()) {
      const state = evaluations.get(group.id), column = organized ? 0 : i % 3;
      const cx = organized ? 615 : columns[column];
      const titles = options.nameLines ? options.nameLines(group) : [group.name];
      const key = rackChannel(group);
      if (organized && channels.get(key)[0] === group) {
        if(i)cy += 28;
        const node = junctions.find(j => j.id === key);
        const label = CHANNEL[key] || (node ? node.name + '組' : key ? '其他接線組' : 'A 端待接組');
        clusters.push({key, label, quantity:channels.get(key).reduce((sum,g)=>sum+(g.quantity||1),0), x:540, y:cy-36});
      }
      const pins = state?.connections || group.connections;
      const issue = options.lampIssues?.has(group.id) ?? (!pins.a || !pins.b || pins.a === 'neutral' || (pins.b !== 'neutral' && CHANNEL[pins.b]));
      const extra = (titles.length-1)*16 + (!organized && state?.panelUnassigned ? 18 : 0);
      const height = (organized ? 44 : issue ? 106 : 90) + extra;
      const notes = organized ? jumperRows(group.id,options.jumpers) : [];
      const cardWidth = organized ? 150 : 128;
      const y = organized ? cy : cy-8;
      lamps[group.id] = {cx,cy,column,cardWidth,height,titles,notes,a:{x:cx-cardWidth/2,y},b:{x:cx+cardWidth/2,y}};
      branchOffsets[group.id] = {a:0,b:0};
      branchApproaches[group.id] = {};
      if(organized) {
        const reversedLeads=group.connections.a==='neutral' && group.connections.b && group.connections.b!=='neutral';
        if(group.connections.a === 'neutral') { branchOffsets[group.id].a=-32;branchApproaches[group.id].a=540-16; }
        if(group.connections.b && group.connections.b !== 'neutral') {
          branchOffsets[group.id].b=reversedLeads ? height-22+notes.length*16+8 : -32;
          branchApproaches[group.id].b=690+16;
        }
        cy += height+16+notes.length*16+(reversedLeads?12:0);
      } else {
        rowHeights.push(extra);
        if(column===2) {cy+=180+Math.max(...rowHeights); rowHeights.length=0;}
      }
    }
    const rack = Object.values(lamps);
    const finalCenter = Math.max(organized ? 246 : 330,...rack.map(l=>l.cy));
    const bottom = organized ? Math.max(240,...rack.map(l=>l.cy+l.height-44+8+l.notes.length*16)) :
      Math.max(300,finalCenter+88,...rack.map(l=>l.cy-44+l.height+26));
    const dropX = new Map(), levelY = {};
    for (const [col, center] of columns.entries()) {
      const used = new Set(groups.filter(g=>lamps[g.id].column===col).flatMap(g => Object.values(g.connections)));
      OUTPUTS.filter(id=>used.has(id)).forEach((id,rank)=>dropX.set(id+':'+col,center-98+10*rank));
      const auxiliary=[...used].filter(id=>id && id!=='neutral' && !OUTPUTS.includes(id));
      auxiliary.forEach((id,rank)=>dropX.set(id+':'+col,center-112-28*rank/auxiliary.length));
    }
    const reach = id => Math.max(-Infinity,...columns.map((_,col)=>dropX.get(id+':'+col) ?? -Infinity));
    const connectedOutputs = OUTPUTS.filter(id => Number.isFinite(reach(id)));
    const nearestFirst = connectedOutputs.sort((a,b) => reach(a)-reach(b));
    const portOrder = organized ? order.slice().reverse() : [...nearestFirst,...OUTPUTS.filter(id => !nearestFirst.includes(id))];
    portOrder.forEach((id,rank)=>{
      const x = 240+rank*50;
      sources[id] = {x,y:200}; railXs[id] = x; levelY[id] = 270-rank*20;
    });
    const terminalJunctions = [...new Map([...(options.physicalJunctions||[]),...junctions].map(j=>[j.id,j])).values()];
    const commonPoints = {}, linkYs = {}, localTrunks = {};
    for(const [i,j] of terminalJunctions.entries()) {
      const x = 100+(i%6)*130+40*i/terminalJunctions.length, y = bottom+68+Math.floor(i/6)*75;
      commonPoints[j.id] = sources[j.id] = {x,y};
      railXs[j.id] = organized ? 82 + (i+1)*110/(terminalJunctions.length+1) : x;
      levelY[j.id] = y-28-4*(i%6);
    }
    const footer = bottom + (terminalJunctions.length ? 110+75*Math.floor((terminalJunctions.length-1)/6) : 0);
    links.forEach((link,i)=>{linkYs[link.id]=footer+30+22*i;});
    const height = footer+(links.length ? 42+22*links.length : 40);
    const railBounds = {};
    for (const [key,origin] of Object.entries(sources)) {
      if(organized && !CHANNEL[key] && !junctions.some(j=>j.id===key))continue;
      railBounds[key] = {start:origin.y,end:key==='neutral'?(organized ? finalCenter : bottom):origin.y};
    }
    const neutralBadges = [{x:944,y:236}];
    if(!organized && groups.length){
      neutralBadges.push({x:944,y:Math.min(452,bottom-42)});
      const returns = groups.filter(g => Object.values(g.connections).includes('neutral')).map(g=>lamps[g.id].cx+84);
      if(returns.length)neutralBadges.push({x:(Math.min(...returns)+944)/2+40,y:bottom});
    }
    return {width:980,height,desktopRack:true,mobile:false,organized,chip,switchGeometry,sources,railXs,railBounds,lamps,
      clusters,junctions,terminalJunctions,commonPoints,localTrunks,linkYs,neutralBadges,branchOffsets,branchApproaches,
      rightmostOutput:340,terminalOffsets:{a:0,b:0},lampRailGap:organized?404:230,
      injectionPoints:{switchedLive:[sources.switchedLive,{x:146,y:110}]},
      columnBus:organized?null:{bottom,dropX,levelY}};
  }

  // A jumper spanning a bank reserves the corridor above its lamp cards.
  // Feed an intervening, independent column from the open space below that
  // row. Other channels keep the ordinary shortest drop from the controller.
  function reserveJumperRows(layout,groups,wires) {
    const {dropX,levelY}=layout.columnBus;
    const byId=new Map(groups.map(group=>[group.id,group]));
    const leads=new Map();
    const upperLane=Math.min(...OUTPUTS.map(color=>levelY[color]))-16;
    for(const wire of wires) {
      const pins=[wire.from,wire.to].map(port=>{
        const [,id,terminal]=port.split(':');
        return {group:byId.get(id),lamp:layout.lamps[id],terminal};
      }).sort((a,b)=>a.lamp.column-b.lamp.column);
      const [left,right]=pins;
      if(left.terminal!=='a'||right.terminal!=='a'||left.lamp.cy!==right.lamp.cy||right.lamp.column-left.lamp.column<2)continue;
      const entering=left.group.connections.a;
      const near=dropX.get(entering+':'+left.lamp.column);
      if(!OUTPUTS.includes(entering)||!Number.isFinite(near))continue;
      const outside=[...dropX].filter(([key,x])=>key.endsWith(':'+left.lamp.column)&&x<near).map(([,x])=>x);
      const aisle=outside.length?(near+Math.max(...outside))/2:near-12;
      const row=groups.filter(g=>layout.lamps[g.id].cy===left.lamp.cy);
      const lowerLane=Math.max(...row.map(g=>{const l=layout.lamps[g.id];return l.cy-44+l.height;}))+16;
      for(const g of row) {
        const lamp=layout.lamps[g.id], source=g.connections.a;
        if(lamp.column<=left.lamp.column||lamp.column>=right.lamp.column||!OUTPUTS.includes(source)||source===entering)continue;
        const servesOtherColumn=groups.some(other=>Object.values(other.connections).includes(source)&&
          (layout.lamps[other.id].column!==lamp.column||layout.lamps[other.id].cy<lamp.cy));
        if(!servesOtherColumn)leads.set(source,{x:aisle,upper:upperLane,lower:lowerLane});
      }
    }
    return {...layout,columnBus:{...layout.columnBus,leads}};
  }

  function columnBranch(layout,source,groupId,terminal) {
    const {bottom,dropX,levelY} = layout.columnBus;
    const lamp=layout.lamps[groupId], end=lamp[terminal], origin=layout.sources[source];
    const neutral=source==='neutral', output=OUTPUTS.includes(source);
    const approachFromRight=neutral, wrongSide=approachFromRight !== (terminal==='b');
    const tapY=wrongSide ? lamp.cy-68-(terminal==='a'?8:0) : end.y;
    const x=neutral ? lamp.cx+84 : dropX.get(source+':'+lamp.column);
    const tap={x,y:tapY};
    const approachX=terminal==='a'?end.x-14:end.x+14;
    const points=wrongSide ? [tap,{x:approachX,y:tapY},{x:approachX,y:end.y},end] : [tap,end];
    let trunk;
    if(neutral)trunk=[origin,{x:origin.x,y:bottom},{x,y:bottom},tap];
    else if(output || layout.commonPoints[source]) {
      const lead=layout.columnBus.leads?.get(source);
      trunk=lead ? [origin,{x:origin.x,y:lead.upper},{x:lead.x,y:lead.upper},{x:lead.x,y:lead.lower},{x,y:lead.lower},tap]
        : [origin,{x:origin.x,y:levelY[source]},{x,y:levelY[source]},tap];
    } else {
      const side=layout.railXs[source], lane=source==='live'?288:302;
      trunk=[origin,{x:side,y:origin.y},{x:side,y:lane},{x,y:lane},tap];
    }
    return {points,trunk};
  }

  // Each shared piece is painted once. Splitting at every tap also records
  // exactly which downstream lamps can put current on that part of the rail.
  function sharedSections(requests) {
    const lines = new Map();
    for(const {points,branchKey,linkId} of requests) {
      for(const s of polylineSegments(points,'','','')) {
        const h=s.axis==='horizontal', fixed=h?s.a.y:s.a.x;
        const key=s.axis+':'+fixed;
        if(!lines.has(key))lines.set(key,{h,fixed,spans:[]});
        const a=h?s.a.x:s.a.y,b=h?s.b.x:s.b.y;
        lines.get(key).spans.push({lo:Math.min(a,b),hi:Math.max(a,b),branchKey,linkId});
      }
    }
    const result=[];
    for(const {h,fixed,spans} of lines.values()){
      const ends=[...new Set(spans.flatMap(s=>[s.lo,s.hi]))].sort((a,b)=>a-b);
      const coordinateOnLine = value => h?{x:value,y:fixed}:{x:fixed,y:value};
      for(let i=1;i<ends.length;i++){
        const start=ends[i-1],end=ends[i];
        const covering=spans.filter(s=>s.lo<=start&&s.hi>=end);
        if(!covering.length)continue;
        result.push({points:[coordinateOnLine(start),coordinateOnLine(end)],
          branchKeys:[...new Set(covering.map(s=>s.branchKey).filter(Boolean))],
          linkIds:[...new Set(covering.map(s=>s.linkId).filter(Boolean))]});
      }
    }
    return result;
  }

  // Price each actual jumper against wires already placed, and keep the
  // clearest of its existing route and the corridors above/below the rows.
  function jumperPath(layout,wire,fixed) {
    const from=wire.points[0],to=wire.points.at(-1);
    const lampAt=port=>layout.lamps[port.split(':')[1]];
    const boxes=Object.values(layout.lamps).map(l=>({x:l.a.x,x2:l.b.x,y:l.cy-44,y2:l.cy-44+l.height}));
    const cache=new Map();
    const samePoint=(p,q)=>same(p.x,q.x)&&same(p.y,q.y);
    function price(a,b) {
      if(samePoint(a,b))return 0;
      const h=a.y===b.y,axis=h?'x':'y',other=h?'y':'x';
      const low=Math.min(a[axis],b[axis]),high=Math.max(a[axis],b[axis]),line=a[other];
      const key=axis+':'+line+':'+low+':'+high;
      if(cache.has(key))return cache.get(key);
      let score=high-low;
      for(const box of boxes) {
        const overlap=Math.min(high,box[axis+'2'])-Math.max(low,box[axis]);
        if(overlap>0 && line>box[other] && line<box[other+'2'])score+=1e6+overlap;
        else if(overlap>0 && (same(line,box[other])||same(line,box[other+'2'])))score+=overlap*3;
      }
      for(const s of fixed) {
        if((s.axis==='horizontal')===h) {
          if(!same(line,s.a[other]))continue;
          const overlap=Math.min(high,Math.max(s.a[axis],s.b[axis]))-Math.max(low,Math.min(s.a[axis],s.b[axis]));
          if(overlap>EPSILON){score+=1e6+overlap;continue;}
          if(Math.abs(overlap)>EPSILON)continue;
          const at=between(s.a[axis],low,high)?s.a:s.b;
          if(!samePoint(at,from)&&!samePoint(at,to))score+=1e6;
          continue;
        }
        const v=s.a[axis];
        if(!between(v,low,high)||!between(line,s.a[other],s.b[other]))continue;
        const at=h?{x:v,y:line}:{x:line,y:v};
        if(samePoint(at,from)||samePoint(at,to))continue;
        const collides=same(v,low)||same(v,high)||samePoint(at,s.a)||samePoint(at,s.b);
        score+=collides?1e6:1800;
      }
      cache.set(key,score);
      return score;
    }
    function clean(path) {
      const out=[];
      for(const p of path) {
        if(out.length&&samePoint(out.at(-1),p))continue;
        if(out.length>=2) {
          const last=out.at(-1),before=out.at(-2);
          if((last.x===p.x&&before.x===p.x)||(last.y===p.y&&before.y===p.y))out.pop();
        }
        out.push(p);
      }
      return out;
    }
    let best=wire.points,bestScore=Infinity;
    function consider(points) {
      const path=clean(points);
      let score=18*Math.max(0,path.length-2);
      for(let i=1;i<path.length && score<bestScore;i++)score+=price(path[i-1],path[i]);
      if(score<bestScore){best=path;bestScore=score;}
    }
    consider(wire.points);
    const left=lampAt(wire.from),right=lampAt(wire.to);
    const gutters=new Set([left.cy-54,right.cy-54,left.cy-44+left.height+14,right.cy-44+right.height+14]);
    const side=(port)=>port.endsWith(':a')?-1:1;
    // Preserve staggered socket exits for several physical wires sharing a pin.
    const offsets=(p,port,neighbor)=>{
      const exit=neighbor.x===p.x?neighbor.y-p.y:0;
      return [...new Set([exit,0,-10,10])].map(d=>({pin:p,turn:{x:p.x,y:p.y+d},x:p.x+side(port)*10}));
    };
    const outgoing=offsets(from,wire.from,wire.points[1]),incoming=offsets(to,wire.to,wire.points.at(-2));
    for(const start of outgoing)for(const end of incoming) {
      const a={x:start.x,y:start.turn.y},z={x:end.x,y:end.turn.y};
      const prefix=[from,start.turn,a],suffix=[z,end.turn,to];
      if(a.x===z.x||a.y===z.y)consider([...prefix,...suffix]);
      for(const y of gutters)consider([...prefix,{x:a.x,y},{x:z.x,y},...suffix]);
    }
    return best;
  }

  function build(layout, groups, links = [], directRoutes = []) {
    if (!layout || !layout.sources || !layout.railXs || !layout.lamps || !Array.isArray(groups)) throw new TypeError('缺少接線圖位置或燈具資料。');
    if(layout.columnBus && directRoutes.length)layout=reserveJumperRows(layout,groups,directRoutes);
    const nets = {};
    const segments = [];
    const routedLinks = [], joins = [];
    function ensureNet(source) {
      if (nets[source]) return nets[source];
      const origin = point(layout.sources[source]);
      const railX = layout.railXs[source];
      if (!Number.isFinite(railX)) throw new TypeError('找不到 ' + source + ' 的母線位置。');
      const injection = layout.injectionPoints && layout.injectionPoints[source];
      return nets[source] = { source, injectionPoints: injection ? injection.map(point) : [origin, { x: railX, y: origin.y }], railPoints: [], branches: [], junctions: [], linkTaps: [] };
    }
    // A drawn power rail exists even with no load. Its extent is a property of
    // the schematic, not the length of whichever branch was connected last.
    for (const source of Object.keys(layout.railBounds || {})) ensureNet(source);
    for (const group of groups) {
      const lamp = layout.lamps[group.id];
      if (!lamp) throw new TypeError('找不到燈具 ' + group.id + ' 的端點位置。');
      for (const terminal of ['a', 'b']) {
        const source = group.connections[terminal];
        if (source === null || source === undefined) continue;
        ensureNet(source);
        if(layout.columnBus) {
          const lead=columnBranch(layout,source,group.id,terminal);
          nets[source].branches.push({key:group.id+':'+terminal,groupId:group.id,terminal,source,...lead});
          continue;
        }
        const railX = layout.railXs[source];
        const end = point(lamp[terminal]);
        const offset = layout.branchOffsets && layout.branchOffsets[group.id]
          ? layout.branchOffsets[group.id][terminal] : (layout.terminalOffsets || TERMINAL_OFFSETS)[terminal];
        const tap = { x: railX, y: end.y + offset };
        const approachX = layout.branchApproaches?.[group.id]?.[terminal];
        const points = Number.isFinite(approachX)
          ? [tap, { x: approachX, y: tap.y }, { x: approachX, y: end.y }, end]
          : [tap, { x: end.x, y: tap.y }, end];
        nets[source].branches.push({ key: group.id + ':' + terminal, groupId: group.id, terminal, source, points });
      }
    }
    for (let index = 0; index < links.length; index++) {
      const link = links[index];
      const y = layout.linkYs && layout.linkYs[link.id];
      if (!Number.isFinite(y)) throw new TypeError('找不到連接線 ' + link.id + ' 的走線位置。');
      const a = { x: layout.railXs[link.a], y }, b = { x: layout.railXs[link.b], y };
      const source = 'link-' + link.id;
      for (const end of [link.a, link.b]) {
        ensureNet(end).linkTaps.push({ linkId: link.id, y });
        joins.push({ linkSource: source, source: end, x: layout.railXs[end], y });
      }
      const item = { ...link, source, points: [a, b] };
      routedLinks.push(item);
      segments.push(...polylineSegments(item.points, source, source, 'link'));
    }
    for (const net of Object.values(nets)) {
      if(layout.columnBus) {
        const source=net.source, pin=layout.sources[source], x=layout.railXs[source];
        const requests=net.branches.map(b=>({points:b.trunk,branchKey:b.key}));
        if(source==='neutral')requests.push({points:[pin,{x:pin.x,y:layout.columnBus.bottom}]});
        for(const tap of net.linkTaps)requests.push({points:[pin,{x,y:pin.y},{x,y:tap.y}],linkId:tap.linkId});
        net.injectionPoints=[pin];
        net.railPoints=[pin];
        net.trunkSections=sharedSections(requests);
        net.trunkSections.forEach((section,i)=>segments.push(...polylineSegments(section.points,source,source+':trunk:'+i,'rail')));
        for(const branch of net.branches)segments.push(...polylineSegments(branch.points,source,branch.key,'branch'));
        continue;
      }
      const origin = net.injectionPoints[net.injectionPoints.length - 1];
      const tapYs = [...net.branches.map(branch => branch.points[0].y), ...net.linkTaps.map(tap => tap.y)];
      const bounds = layout.railBounds && layout.railBounds[net.source];
      const minimumY = Math.min(bounds ? bounds.start : origin.y, origin.y, ...tapYs);
      const maximumY = Math.max(bounds ? bounds.end : origin.y, origin.y, ...tapYs);
      net.railPoints = [{ x: origin.x, y: minimumY }, { x: origin.x, y: maximumY }];
      segments.push(...polylineSegments(net.injectionPoints, net.source, net.source + ':input', 'injection'));
      segments.push(...polylineSegments(net.railPoints, net.source, net.source + ':rail', 'rail'));
      for (const branch of net.branches) segments.push(...polylineSegments(branch.points, net.source, branch.key, 'branch'));
    }
    const directWires = directRoutes.map(route => ({ ...route }));
    const directEnds = new Map();
    const groupById = new Map(groups.map(group => [group.id, group]));
    for (const wire of directWires) {
      for (const [port, point] of [[wire.from, wire.points[0]], [wire.to, wire.points[wire.points.length - 1]]]) {
        const [, groupId, terminal] = port.split(':');
        if (!directEnds.has(port)) {
          const branch = groupById.get(groupId).connections[terminal];
          directEnds.set(port, branch ? [branch] : []);
        }
        const neighbors = directEnds.get(port);
        for (const source of neighbors) joins.push({ linkSource: wire.source, source, x: point.x, y: point.y, direct: true });
        neighbors.push(wire.source);
      }
    }
    for (const route of directWires) {
      if(layout.columnBus)route.points=jumperPath(layout,route,segments);
      segments.push(...polylineSegments(route.points, route.source, route.source, 'direct'));
    }
    const crossings = [];
    const seenCrossings = new Set();
    const verticals = segments.filter(segment => segment.axis === 'vertical');
    for (const horizontal of segments.filter(segment => segment.axis === 'horizontal')) {
      for (const vertical of verticals) {
        const crossing = crossingAt(horizontal, vertical);
        if (!crossing || crossing.atHorizontalEndpoint) continue;
        const key = horizontal.id + ':' + crossing.x + ':' + crossing.y + ':' + vertical.source;
        if (!seenCrossings.has(key)) { seenCrossings.add(key); crossings.push(crossing); }
      }
    }
    const bridges = [];
    function route(points, source, owner) {
      const result = routePolyline(points, verticals, source, 6, owner);
      bridges.push(...result.bridges);
      return result.path;
    }
    for (const net of Object.values(nets)) {
      const touchingLinks = new Set(joins.filter(item => !item.direct && item.source === net.source).map(item => item.linkSource));
      const connectedGeometry = segments.map(segment => touchingLinks.has(segment.source) ? { ...segment, source: net.source } : segment);
      net.junctions = junctionsFor(connectedGeometry, net.source);
      if(layout.columnBus && net.source==='neutral') {
        // A real socket-to-return join also gets a double dot at the top of a
        // column, where two conductors meet at an elbow instead of a tee.
        const dots=new Map(), existing=new Set(net.junctions.map(coordinate));
        const mark=p=>{if(!existing.has(coordinate(p)))dots.set(coordinate(p),p);};
        for(const branch of net.branches) {
          const tap = branch.points[0];
          mark(tap);
          mark({x:tap.x,y:layout.columnBus.bottom});
        }
        if(net.branches.length)mark({x:layout.sources.neutral.x,y:layout.columnBus.bottom});
        net.placedNeutralDots=[...dots.values()];
      }
      net.injectionPath = route(net.injectionPoints, net.source, net.source + ':input');
      if(net.trunkSections) {
        net.trunkSections.forEach((section,i)=>{section.path=route(section.points,net.source,net.source+':trunk:'+i);});
        net.railPath=net.trunkSections.map(s=>s.path).join(' ') || 'M'+coordinate(net.railPoints[0]);
      } else net.railPath = route(net.railPoints, net.source, net.source + ':rail');
      for (const branch of net.branches) branch.path = route(branch.points, net.source, branch.key);
    }
    for (const link of routedLinks) link.path = route(link.points, link.source, link.source);
    for (const wire of directWires) wire.path = route(wire.points, wire.source, wire.source);
    bridges.forEach((bridge, index) => { bridge.id = 'bridge-' + index; });
    const result = { nets, segments, crossings, bridges, warnings: warningsFor(segments, joins) };
    if (directWires.length) result.directWires = directWires;
    if (routedLinks.length) result.links = routedLinks;
    return result;
  }

  return Object.freeze({build,desktopLayout,rackChannel});
});
