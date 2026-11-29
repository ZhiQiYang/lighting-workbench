
(() => {
  'use strict';
  const P = window.LightingProject, V = window.LayoutView;
  const branches = p => (p.panel || window.PanelModel.createDefault(p.layout.lamps)).devices.filter(device => device.kind === 'branch');
  const branchName = device => device.name || device.id;

  function choices(project) {
    return [
      {label:'依房間', options:project.rooms.map(room => ({value:'room:'+room.id,label:room.name}))},
      {label:project.panel ? '依分路' : '住宅配電盤範例', options:branches(project).map(device => ({value:'branch:'+device.id,
        label:(project.panel ? '' : '範例 · ')+branchName(device)}))}
    ];
  }

  // Lamp terminals and junctions can carry a run onward. Stop at box and IC
  // terminals, then include the IC supply run when a lamp uses an IC output.
  function branchSegments(wires, lamps, ports) {
    const connected = new Map();
    for (const wire of wires) {
      for (const pin of [wire.from,wire.to]) {
        if (!connected.has(pin)) connected.set(pin,[]);
        connected.get(pin).push(wire);
      }
    }
    const selected = new Set(), visited = new Set();
    const ends = new Set(lamps.flatMap(lamp => ['lamp:'+lamp.id+':a','lamp:'+lamp.id+':b']));
    const floating=new Set();
    for(const pin of ends) {
      const members=ports[pin].members;
      if(!members.some(p=>/^(ic|box):/.test(p))) for(const p of members) floating.add(p);
    }
    let usesOutput = false;
    function walk(queue) {
      while (queue.length) {
        const pin = queue.pop();
        if (visited.has(pin)) continue;
        visited.add(pin);
        for (const wire of connected.get(pin) || []) {
          const next = wire.from === pin ? wire.to : wire.from;
          selected.add(wire.id);
          if (/^ic:(blue|yellow|white|common)$/.test(next)) usesOutput = true;
          if (!/^(box|ic):/.test(next)) queue.push(next);
        }
      }
    }
    walk([...ends]);
    if (usesOutput) walk(['ic:red','ic:neutral','ic:common']);
    // A common neutral or junction may also feed a lamp outside this IC.
    // Keep through-connections, but omit dead-end runs to those other lamps.
    const degree=new Map();
    for(const wire of wires) if(selected.has(wire.id)) for(const pin of [wire.from,wire.to]) degree.set(pin,(degree.get(pin)||0)+1);
    const queue=[...degree.keys()].filter(pin=>degree.get(pin)===1);
    while(queue.length) {
      const pin=queue.pop();
      if(ends.has(pin) || floating.has(pin) || /^(ic|box):/.test(pin) || degree.get(pin)!==1) continue;
      const wire=connected.get(pin).find(candidate=>selected.has(candidate.id));
      const next=wire.from===pin?wire.to:wire.from;
      selected.delete(wire.id);
      degree.set(pin,0); degree.set(next,degree.get(next)-1);
      if(degree.get(next)===1) queue.push(next);
    }
    return selected;
  }

  function sheetFrame(state,width) {
    // Leave the real room geometry at a uniform scale. Reserve only the
    // margin needed for symbols straddling a wall, including their terminals.
    let left=8,right=8;
    const items=[{p:state.box,hx:34,hy:22},{p:state.ic,hx:42,hy:22},
      ...state.lamps.map(p=>({p,hx:48,hy:18})),...state.junctions.map(p=>({p,hx:16,hy:16}))];
    for(let pass=0;pass<4;pass++){
      const scale=(width-left-right)/state.room.width;
      for(const {p,hx} of items){
        left=Math.max(left,hx-p.x*scale+4);
        right=Math.max(right,hx-(state.room.width-p.x)*scale+4);
      }
    }
    const scale=(width-left-right)/state.room.width, height=state.room.depth*scale;
    const top=Math.max(40,...items.map(({p,hy})=>hy-p.y*scale+21));
    const bottom=Math.max(16,...items.map(({p,hy})=>hy-(state.room.depth-p.y)*scale+5));
    const fixedFrame={width,height:Math.ceil(top+height+bottom),scale,roomRect:{x:left,y:top,width:width-left-right,height},screenScale:1};
    const frame=V.measure(width,state,{fixedFrame});
    const u=Math.max(1,frame.width/width);
    function equipment(key,w,h){
      const o=frame.items[key];o.bounds={x:o.x-w*u/2,y:o.y-h*u/2,width:w*u,height:h*u};
      return o;
    }
    function port(key,owner,dx,dy,nx,ny){
      if(frame.ports[key])Object.assign(frame.ports[key],{x:owner.x+dx*u,y:owner.y+dy*u,nx,ny});
    }
    const box=equipment('box:box',60,26),ic=equipment('ic:ic',80,26);
    const side=box.x<=ic.x?1:-1;
    port('box:control',box,side*30,-8,side,0);port('box:neutral',box,side*30,8,side,0);
    port('box:live',box,0,-13,0,-1);
    const commonToBox=state.wires.some(w=>[w.from,w.to].includes('ic:common') && [w.from,w.to].includes('box:neutral'));
    port('ic:red',ic,-side*40,-8,-side,0);
    if(commonToBox) {
      port('ic:common',ic,-side*40,8,-side,0);
      // Preserve each recorded arrival point when both legacy leads exist.
      port('ic:neutral',ic,-side*25,-13,0,-1);
    } else {
      port('ic:neutral',ic,-side*40,8,-side,0);
      port('ic:common',ic,side*40,0,side,0);
    }
    port('ic:blue',ic,-22,13,0,1);port('ic:yellow',ic,0,13,0,1);port('ic:white',ic,22,13,0,1);
    return frame;
  }

  // Keep the measured room and installation points fixed. The printed terminal
  // symbols take real page space even when two ceiling lights are very close.
  function placeLamps(state,frame,uses) {
    const obstacles=Object.values(frame.items).filter(o=>o.type!=='lamp').map(o=>o.bounds);
    const fixtures=state.lamps.map(lamp=>{
      const key='lamp:'+lamp.id, owner=frame.items[key];
      const half=32+Math.max(24,String(lamp.number).length*9+9)/2;
      return {key,owner,half,number:lamp.number,x:owner.x,y:owner.y,left:half+(uses.has(key+':a')?6:24),right:half+(uses.has(key+':b')?6:24)};
    });
    const rows=new Map();
    for(const f of fixtures){
      const key=f.y.toFixed(1);
      if(!rows.has(key)) rows.set(key,[]);
      rows.get(key).push(f);
    }
    const occupied=obstacles.map(r=>({x:r.x-4,y:r.y-4,width:r.width+8,height:r.height+8}));
    const intersects=(a,b)=>a.x<b.x+b.width-.01 && a.x+a.width>b.x+.01 && a.y<b.y+b.height-.01 && a.y+a.height>b.y+.01;
    const room=frame.roomRect, leaders=[];
    function withinRoom(r){
      if(r.x<room.x || r.y<room.y || r.x+r.width>room.x+room.width || r.y+r.height>room.y+room.height)return false;
      return !state.room.outline || [r.x,r.x+r.width].every(x=>[r.y,r.y+r.height].every(y=>
        window.RoomGeometry.contains(state.room,V.screenToWorld(frame,{x,y}))));
    }
    const side=(a,b,c)=>(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
    function crosses(a,b,c,d){return side(a,b,c)*side(a,b,d)<0 && side(c,d,a)*side(c,d,b)<0;}
    function placeNumberMarkers(){
      // A compact number can still cover an actual device terminal. Keep the
      // wire endpoints at the installation and move only its printed number.
      const equipment=obstacles.map(r=>({x:r.x-7,y:r.y-7,width:r.width+14,height:r.height+14}));
      const reserved=[...equipment];
      const displaced=[];
      const markerBox=(x,y,half)=>({x:x-half-.4,y:y-10.5,width:2*half+.8,height:21});
      const free=r=>withinRoom(r) && reserved.every(other=>!intersects(r,other));
      for(const f of fixtures){
        const o=f.owner, half=Math.max(10,String(f.number).length*3.8+3);
        const area=markerBox(f.x,f.y,half);
        o.marker={dx:0,dy:0};
        if(free(area))reserved.push(area);
        else displaced.push({f,half});
        o.bounds={x:f.x-half,y:f.y-10,width:half*2,height:20};
        Object.assign(frame.ports[f.key+':a'],{x:f.x-half,y:f.y});
        Object.assign(frame.ports[f.key+':b'],{x:f.x+half,y:f.y});
      }
      const anchors=fixtures.map(f=>({x:f.x-3,y:f.y-3,width:6,height:6}));
      const lines=[];
      for(const {f,half} of displaced){
        let best=null;
        // Small rings first; diagonal and axial choices let labels stay near
        // their own lamp even at the inside corner of a concave room.
        const maxRadius=Math.hypot(room.width,room.height);
        for(let radius=4;radius<=maxRadius && !best;radius+=4){
          const samples=Math.max(8,Math.ceil(2*Math.PI*radius/5));
          for(let i=0;i<samples;i++){
            const angle=-Math.PI/2+i*2*Math.PI/samples;
            const x=f.x+radius*Math.cos(angle),y=f.y+radius*Math.sin(angle);
            const area=markerBox(x,y,half), center={x,y};
            if(!free(area) || anchors.some(a=>intersects(a,area)) ||
               lines.some(l=>crosses(f,center,l.a,l.b)))continue;
            best={x,y,area};break;
          }
        }
        // An extremely small room may not have enough drawing space even for
        // numbers. The overflow key is outside the footprint; positions and
        // conductor endpoints on the plan remain exact.
        if(!best){
          const gap=30, columns=Math.max(1,Math.floor((frame.width-16)/gap));
          const index=frame.numberKeyCount||0;
          frame.numberKeyCount=index+1;
          const x=16+(index%columns)*gap, y=room.y+room.height+28+Math.floor(index/columns)*gap;
          best={x,y,area:markerBox(x,y,half)};
          frame.height=Math.max(frame.height,y+15);
        }
        reserved.push(best.area);
        lines.push({a:f,b:best});
        Object.assign(f.owner.marker,{dx:best.x-f.x,dy:best.y-f.y});
      }
    }
    // All full touch targets are disjoint. If they cannot fit even without
    // equipment and wires, switch to the installed numbers before packing.
    if(fixtures.reduce((area,f)=>area+(f.left+f.right)*44,0)>(room.width+48)*(room.height+44)){
      placeNumberMarkers();
      return;
    }
    for(const row of rows.values()){
      row.sort((a,b)=>a.x-b.x);
      // Spread a crowded row evenly about its measured centre when it fits.
      let end=-Infinity;
      for(const f of row){f.pref=Math.max(f.x,end+f.left);end=f.pref+f.right+3;}
      const first=row[0],last=row.at(-1);
      if(last.pref+last.right-first.pref+first.left<=frame.width-6){
        const mean=row.reduce((sum,f)=>sum+f.pref-f.x,0)/row.length;
        const shift=Math.max(last.pref+last.right-frame.width+3,Math.min(mean,first.pref-first.left-3));
        row.forEach(f=>f.pref-=shift);
      }else row.forEach(f=>f.pref=f.x);
      for(const f of row){
        const minX=f.left+2,maxX=frame.width-f.right-2;
        const clampX=x=>Math.min(maxX,Math.max(minX,x));
        const xs=new Set([clampX(f.pref),clampX(f.x),minX,maxX]);
        // A callout must not hide the actual mounting point of its neighbour.
        const mounts=fixtures.filter(other=>other!==f).map(other=>({x:other.x-10,y:other.y-10,width:20,height:20}));
        const ys=new Set([f.y,room.y+14,room.y+room.height-14,...mounts.flatMap(r=>[r.y-14,r.y+r.height+14])]);
        for(const o of occupied){
          xs.add(clampX(o.x-f.right-2));xs.add(clampX(o.x+o.width+f.left+2));
          ys.add(o.y-24);ys.add(o.y+o.height+24);
        }
        let best=null;
        for(const x of xs) for(const y of ys){
          if(y<frame.roomRect.y+16)continue;
          const area={x:x-f.left,y:y-22,width:f.left+f.right,height:44};
          if(occupied.some(o=>intersects(area,o)))continue;
          const pill={x:x-f.half,y:y-12,width:f.half*2,height:24};
          if(!withinRoom(pill) || mounts.some(o=>intersects(pill,o)))continue;
          const leader=Math.abs(f.x-x)>f.half || Math.abs(f.y-y)>12;
          if(leader && (intersects(pill,{x:f.x-10,y:f.y-10,width:20,height:20}) ||
              leaders.some(l=>crosses(f,{x,y},l.from,l.to))))continue;
          const cost=(x-f.pref)**2+2*(y-f.y)**2;
          if(!best||cost<best.cost)best={x,y,area,cost,leader};
        }
        if(!best){placeNumberMarkers();return;}
        occupied.push(best.area);
        if(best.leader)leaders.push({from:f,to:best});
        f.placed=best;
      }
    }
    for(const f of fixtures){
      const {x,y}=f.placed, o=f.owner;
      if(Math.hypot(f.x-x,f.y-y)>.5)o.anchor={x:f.x,y:f.y};
      o.x=x;o.y=y;o.bounds={x:x-f.half,y:y-12,width:f.half*2,height:24};
      Object.assign(frame.ports[f.key+':a'],{x:x-f.half,y});
      Object.assign(frame.ports[f.key+':b'],{x:x+f.half,y});
    }
  }

  function clearLampRuns(state,frame,routed){
    const lamps=Object.values(frame.items).filter(o=>o.type==='lamp');
    const obstacles=Object.values(frame.items).map(o=>o.bounds);
    const between=(value,lo,hi)=>Math.max(0,lo-value,value-hi);
    function clips(a,b,o){
      const r=o.bounds,radius=r.height/2,cy=o.y;
      if(Math.abs(a.x-b.x)<1e-4){
        const dx=between(a.x,r.x+radius,r.x+r.width-radius);
        return Math.hypot(dx,between(cy,Math.min(a.y,b.y),Math.max(a.y,b.y)))<radius-.001;
      }
      if(Math.abs(a.y-b.y)<1e-4){
        const dx=Math.max(0,r.x+radius-Math.max(a.x,b.x),Math.min(a.x,b.x)-(r.x+r.width-radius));
        return Math.hypot(dx,Math.abs(a.y-cy))<=radius+.001;
      }
      // Authored diagonal turns can enter and leave the same symbol.
      const n=Math.ceil(Math.hypot(a.x-b.x,a.y-b.y)/2);
      for(let i=1;i<n;i++){
        const x=a.x+(b.x-a.x)*i/n,y=a.y+(b.y-a.y)*i/n;
        if(Math.hypot(between(x,r.x+radius,r.x+r.width-radius),y-cy)<radius-.001)return true;
      }
      return false;
    }
    const clear=(a,b,boxes)=>boxes.every(r=>
      Math.max(a.x,b.x)<=r.x+.001||Math.min(a.x,b.x)>=r.x+r.width-.001||
      Math.max(a.y,b.y)<=r.y+.001||Math.min(a.y,b.y)>=r.y+r.height-.001);
    const compact=points=>{
      const out=[];
      for(const p of points){
        const last=out.at(-1);
        if(last && Math.hypot(last.x-p.x,last.y-p.y)<.001)continue;
        const a=out.at(-2);
        if(a && (Math.abs(a.x-last.x)<.001 && Math.abs(last.x-p.x)<.001 && (last.y-a.y)*(p.y-last.y)>=0 ||
                 Math.abs(a.y-last.y)<.001 && Math.abs(last.y-p.y)<.001 && (last.x-a.x)*(p.x-last.x)>=0))out.pop();
        out.push(p);
      }
      return out;
    };
    function detour(a,b,boxes){
      const xs=new Set([a.x,b.x,1,frame.width-1]),ys=new Set([a.y,b.y,1,frame.height-1]);
      for(const r of boxes){xs.add(r.x);xs.add(r.x+r.width);ys.add(r.y);ys.add(r.y+r.height);}
      const xx=[...xs].sort((p,q)=>p-q),yy=[...ys].sort((p,q)=>p-q);
      const queue=[],scores=new Map();
      function push(s){
        s.priority=s.score+Math.abs(xx[s.i]-b.x)+Math.abs(yy[s.j]-b.y);
        let i=queue.length;
        while(i>0){
          const parent=(i-1)>>1;
          if(queue[parent].priority<=s.priority)break;
          queue[i]=queue[parent];i=parent;
        }
        queue[i]=s;
      }
      function pop(){
        const first=queue[0],last=queue.pop();
        if(queue.length){
          let i=0;
          while(i*2+1<queue.length){
            let child=i*2+1;
            if(child+1<queue.length && queue[child+1].priority<queue[child].priority)child++;
            if(queue[child].priority>=last.priority)break;
            queue[i]=queue[child];i=child;
          }
          queue[i]=last;
        }
        return first;
      }
      push({i:xx.indexOf(a.x),j:yy.indexOf(a.y),dir:0,score:0,previous:null});
      // Search only the actual obstacle edge coordinates. A turn penalty avoids
      // stair-stepping through adjacent free cells at equal Manhattan length.
      while(queue.length){
        const s=pop(),p={x:xx[s.i],y:yy[s.j]},key=[s.i,s.j,s.dir].join(',');
        if(scores.has(key)&&scores.get(key)<s.score)continue;
        if(p.x===b.x && p.y===b.y){
          const path=[];
          for(let n=s;n;n=n.previous)path.push({x:xx[n.i],y:yy[n.j]});
          return compact(path.reverse());
        }
        for(const [di,dj,dir] of [[1,0,1],[-1,0,1],[0,1,2],[0,-1,2]]){
          const i=s.i+di,j=s.j+dj,q={x:xx[i],y:yy[j]};
          if(!Number.isFinite(q.x)||!Number.isFinite(q.y)||!clear(p,q,boxes))continue;
          const score=s.score+Math.abs(q.x-p.x)+Math.abs(q.y-p.y)+(s.dir && s.dir!==dir?8:0);
          const next=[i,j,dir].join(',');
          if(scores.has(next)&&scores.get(next)<=score)continue;
          scores.set(next,score);
          push({i,j,dir,score,previous:s});
        }
      }
      return null;
    }
    // A dense callout plan needs one clear return on which to print the
    // neutral identifier; preserve all authored bends and real endpoints.
    let returnLane=null;
    if(lamps.some(o=>o.marker || o.anchor && (Math.abs(o.anchor.x-o.x)>o.bounds.width/2 || Math.abs(o.anchor.y-o.y)>12))){
      const candidates=routed.filter(w=>[w.from,w.to].includes('box:neutral') && !state.wires.find(s=>s.id===w.id).bends.length)
        .map(w=>({w,p:frame.ports[w.from==='box:neutral'?w.to:w.from]})).filter(c=>c.p.ownerKey.startsWith('lamp:'));
      for(const c of candidates){
        const edge=c.p.nx<0?13:frame.width-13,distance=(edge-c.p.x)*c.p.nx;
        if(distance<13)continue;
        const priority=c.p.y-distance;
        if(!returnLane||priority>returnLane.priority)returnLane={...c,edge,priority};
      }
    }
    for(const [index,w] of routed.entries()){
      const marked=returnLane?.w===w;
      if(!marked && !w.points.slice(1).some((p,i)=>lamps.some(o=>clips(w.points[i],p,o))))continue;
      const a=frame.ports[w.from],b=frame.ports[w.to], margin=3+(index%4)*.75;
      const boxes=obstacles.map(r=>({x:r.x-margin,y:r.y-margin,width:r.width+2*margin,height:r.height+2*margin}));
      const exit=p=>({x:p.x+p.nx*(margin+1),y:p.y+p.ny*(margin+1)});
      const turns=state.wires.find(wire=>wire.id===w.id).bends.map(p=>V.worldToScreen(frame,p));
      if(marked){
        const {edge,p}=returnLane,upper=Math.min(...lamps.map(o=>o.bounds.y))-6;
        const side=[{x:edge,y:upper},{x:edge,y:p.y}];
        turns.push(...(w.from==='box:neutral'?side:side.reverse()));
      }
      const stops=[exit(a),...turns,exit(b)],points=[a];let complete=true;
      for(let i=1;i<stops.length;i++){
        // A saved bend may coincide with a symbol. Keep that engineering
        // waypoint accessible instead of silently replacing the recorded route.
        const available=boxes.filter(r=>[stops[i-1],stops[i]].every(p=>p.x<=r.x||p.x>=r.x+r.width||p.y<=r.y||p.y>=r.y+r.height));
        const part=detour(stops[i-1],stops[i],available);
        if(!part){complete=false;break;}
        points.push(...part);
      }
      if(complete)w.points=compact([...points,b]);
    }
  }
  function build(project, choice) {
    const byBranch = choice.startsWith('branch:'), id = choice.slice(choice.indexOf(':')+1);
    const devices = new Map(branches(project).map(device => [device.id,branchName(device)]));
    const result = {title:byBranch ? devices.get(id) : project.rooms.find(room => room.id === id)?.name, byBranch, example:byBranch && !project.panel, rooms:[]};
    for (const room of project.rooms) {
      if (!byBranch && room.id !== id) continue;
      const branchId = project.panel && devices.has(room.branchId) ? room.branchId : null;
      if (byBranch && branchId !== id) continue;
      const snap = P.roomSnapshot(project, room.id), state = snap.layout;
      const connections = P.lampConnections(state);
      const lamps = byBranch ? state.lamps.filter(lamp=>connections.get(lamp.id).startsWith('ic')) : state.lamps;
      const lampById = new Map(state.lamps.map(lamp => [lamp.id,lamp]));
      if (byBranch && !lamps.length) continue;
      const evaluated = P.evaluateLayout({layout:state, panel:project.panel, branchId});
      const wireIds = byBranch ? branchSegments(state.wires, lamps, evaluated.ports) : new Set(state.wires.map(wire => wire.id));
      const nColor = project.nColor || 'white';
      const width = 358;
      const frame = sheetFrame(state,width), units = Math.max(1,frame.width/width);
      const insulation = window.LayoutPlanning.wireColors(state,nColor);
      const uses = new Map();
      for (const wire of state.wires) {
        const ends=[wire.from,wire.to], paint=insulation[wire.id];
        // Both legacy keys name the IC's black common lead. Externally drawn
        // segments still have independent identifiers, endpoints and bends.
        if(ends.some(pin=>pin==='ic:neutral'||pin==='ic:common')){
          insulation[wire.id]={...paint,kind:'com',color:'black',reason:'IC 黑線（COM）'};
        }
        for (const key of ends) {
          if (!uses.has(key)) uses.set(key,[]);
          uses.get(key).push(insulation[wire.id]);
        }
      }
      function designation(key) {
        const connected = (uses.get(key) || []).map(w => w?.kind || w?.color || 'unknown');
        const roles = [...new Set(connected)];
        if (!roles.length) return 'missing';
        if (roles.includes('neutral') && roles.every(r=>r==='neutral'||r==='com')) return 'neutral';
        return roles.length===1 ? roles[0] : 'unknown';
      }
      // The renderer and router use the same terminal locations, including
      // multi-digit lamp numbers and the extra width of an unwired end.
      placeLamps(state,frame,uses);
      const wires = evaluated.wires.filter(wire => wireIds.has(wire.id));
      const attached = new Set(state.wires.flatMap(wire => [wire.from,wire.to]));
      const usedPorts = new Set(wires.flatMap(wire => [wire.from,wire.to]));
      const items = new Set(['box:box','ic:ic',...state.lamps.map(lamp => 'lamp:'+lamp.id),...[...usedPorts].map(pin => frame.ports[pin].ownerKey)]);
      if (!byBranch) state.junctions.forEach(j => items.add('junction:'+j.id));
      const symbols = [
        {key:'box:box',label:'接線盒'}, {key:'ic:ic',label:'控制器'},
        ...state.junctions.map(j => ({key:'junction:'+j.id, label:j.name})),
        ...state.lamps.map(lamp => ({key:'lamp:'+lamp.id, id:lamp.id, number:lamp.number, label:LampNumbers.label(lamp),
          target:!byBranch || connections.get(lamp.id).startsWith('ic')}))
      ].filter(s => items.has(s.key)).map(s => ({...s, bounds:frame.items[s.key].bounds, x:frame.items[s.key].x, y:frame.items[s.key].y,
        anchor:frame.items[s.key].anchor, marker:frame.items[s.key].marker,
        ports:Object.values(frame.ports).filter(pin => pin.ownerKey === s.key).map(pin=>({...pin,
          label:['ic:neutral','ic:common'].includes(pin.id)?'IC 黑線（COM）':pin.label,role:designation(pin.id)}))}));
      const loads = evaluated.lamps.filter(lamp=>!byBranch || connections.get(lamp.id).startsWith('ic')).map(lamp => ({
        ...lamp,number:lampById.get(lamp.id).number, aRole:designation('lamp:'+lamp.id+':a'), bRole:designation('lamp:'+lamp.id+':b'),
        branch:connections.get(lamp.id).startsWith('ic') ? devices.get(branchId) || '未指派'
          : connections.get(lamp.id)==='direct' ? '直接供電・未經 IC'
          : connections.get(lamp.id)==='unwired' ? '未接線・不亮' : '接線待檢查',
        missing:['a','b'].filter(side => !attached.has('lamp:'+lamp.id+':'+side)).map(side => side.toUpperCase())
      }));
      function terminal(key) {
        const [kind,owner,side] = key.split(':');
        const label = ({'ic:neutral':'IC 黑線（COM）','ic:common':'IC 黑線（COM）','box:neutral':'接線盒 · N'})[key] || evaluated.ports[key].label;
        return kind === 'lamp' ? {label,lamp:lampById.get(owner),pin:side.toUpperCase()+' 端'} : {label};
      }
      const routed=V.routeWires(state,{...evaluated,wires},frame);
      const rowLanes=new Map();
      for(const wire of routed) {
        if(state.wires.find(w=>w.id===wire.id)?.bends.length) continue;
        const from=frame.ports[wire.from],to=frame.ports[wire.to], a=frame.items[from.ownerKey],b=frame.items[to.ownerKey];
        // Fixtures have width on the drawing but are points in the saved
        // metre plan. Fan straight, unbent runs into their actual A/B pins.
        if(a.type==='lamp' && b.type==='lamp' && from.nx===to.nx){
          if(Math.abs(from.x-to.x)<1) wire.points=[from,to];
          else if(Math.abs(from.y-to.y)<1){
            const row=from.y.toFixed(2)+':'+from.nx, lane=rowLanes.get(row)||0;
            rowLanes.set(row,lane+1);
            const offset=(28+lane*13)*units;
            const spaceBelow=frame.roomRect.y+frame.roomRect.height-from.y-5*units;
            const y=spaceBelow>=offset ? from.y+offset : from.y-offset;
            wire.points=[from,{x:from.x,y},{x:to.x,y},to];
          }
        } else if([from.id,to.id].includes('ic:neutral') && [from.id,to.id].includes('box:neutral') && frame.ports['ic:neutral'].ny===-1){
          const box=frame.ports['box:neutral'],black=frame.ports['ic:neutral'];
          const x=box.x+box.nx*6*units, y=Math.min(black.y,frame.items['box:box'].bounds.y)-6*units;
          wire.points=[box,{x,y:box.y},{x,y},{x:black.x,y},black];
          if(from.id!==box.id) wire.points.reverse();
        } else if((a.type==='ic'&&b.type==='box'||a.type==='box'&&b.type==='ic') && from.nx && to.nx && Math.abs(from.y-to.y)<24*units){
          const x=(from.x+to.x)/2;
          wire.points=[from,{x,y:from.y},{x,y:to.y},to];
        } else {
          const reverse=a.type==='lamp',source=reverse?to:from,target=reverse?from:to;
          if(!target.id.startsWith('lamp:') || (!source.id.startsWith('ic:')&&source.id!=='box:neutral')) continue;
          const index=['ic:blue','ic:yellow','ic:white','box:neutral'].indexOf(source.id);
          if(index<0) continue;
          const box=frame.items['box:box'],ic=frame.items['ic:ic'];
          const top=Math.abs(box.y-ic.y)<28*units?Math.max(box.bounds.y+box.bounds.height,ic.bounds.y+ic.bounds.height):source.y;
          if(target.y-top<28*units) continue;
          const lane=Math.min(12*units,(target.y-top-4*units)/4);
          const y=top+(index+1)*lane;
          wire.points=[source,{x:source.x,y},{x:target.x,y},target];
          if(source.id==='box:neutral' && lane>=8*units){
            // Approach a return from the free side of its pin, leaving a leg on
            // which its neutral badge can sit clear of both adjacent lamp labels.
            const side=target.nx || 1, x=target.x+side*13*units, bend=target.y-13*units;
            const right=frame.roomRect.x+frame.roomRect.width;
            if(x>frame.roomRect.x+5*units && x<right-5*units && target.y-top>43*units) {
              const y0=top+2.5*lane;
              wire.points=[source,{x:source.x,y:y0},{x,y:y0},{x,y:bend},{x:target.x,y:bend},target];
            }
          }
          if(reverse) wire.points.reverse();
        }
      }
      clearLampRuns(state,frame,routed);
      V.findCrossings(routed,frame);
      const routes = routed.map(wire => {
        const from = terminal(wire.from), to = terminal(wire.to);
        return {...wire, kind:insulation[wire.id]?.kind, color:insulation[wire.id]?.color, colorReason:insulation[wire.id]?.reason,
          fault:evaluated.faults.find(fault => fault.nodeId === wire.nodeId)?.message,
          fromTerminal:from, toTerminal:to, fromLabel:from.label, toLabel:to.label};
      });
      const outline = window.RoomGeometry.vertices(state.room).map(p => V.worldToScreen(frame,p));
      result.rooms.push({id:room.id,name:room.name, width:frame.width,height:frame.height, room:state.room,nColor,units,
        roomHeight:snap.roomModel.height, lampDrop:snap.materials.lampDropM, outline, symbols, loads, routes});
    }
    return result;
  }

  window.LightingConstructionSheets = Object.freeze({choices,build});
})();
