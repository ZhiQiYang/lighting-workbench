(function (root, factory) {
  'use strict';
  const common = typeof module === 'object' && module.exports;
  const api = common
    ? factory(require('./model.js'), require('./materials.js'), require('./enclosure-art.js'), require('./terminal-art.js'), require('./breaker-art.js'), require('./outlet-wires.js'), require('../shared/neutral-wire.js'))
    : factory(root.PanelModel, root.PanelMaterials, root.PanelEnclosureArt, root.PanelTerminalArt, root.PanelBreakerArt, root.PanelOutletWires, root.NeutralWire);
  if (common) module.exports = api;
  root.PanelGraphics = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (M, Materials, Enclosure, Terminals, Breakers, OutletWires, N) {
  'use strict';
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[ch]);
  const cyan = '#087581';
  const labelFont = "'Segoe UI','Microsoft JhengHei',sans-serif";
  const text = (x,y,content,size,color,extra='') => '<text x="'+x+'" y="'+y+'" font-size="'+size+'" fill="'+color+'" '+extra+'>'+esc(content)+'</text>';
  function viewBox(panel) {
    return [-16,-16,panel.width+32,panel.height+46].join(' ');
  }
  function action(attr,id,title,extra='') {
    return '<g '+attr+'="'+esc(id)+'" role="button" tabindex="0" aria-label="'+esc(title)+'" '+extra+'><title>'+esc(title)+'</title>';
  }
  function halo(x,y,w,h,color,dash='',hidden=false) {
    return '<rect '+(hidden?'class="panel-hit-light" opacity="0" ':'')+'x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" rx="3" fill="none" stroke="'+color+'" stroke-width="2" '+(dash?'stroke-dasharray="'+dash+'" ':'')+'pointer-events="none"/>';
  }
  // Label space is in panel coordinates. Its font is derived from real CSS pixels.
  const glyphUnits = ch => /^[\x20-\x7e]$/.test(ch) ? .58 : 1;
  const lineUnits = value => [...value].reduce((sum,ch) => sum + glyphUnits(ch), 0);
  function plaqueGeometry(panel,device,ui,font,name,suffix) {
    const size=M.size(device), padding=font*1.4;
    const maxUnits=Math.max(6,Math.min(14,(panel.width*.45-padding)/font));
    const lines=[];
    let line='', units=0;
    for (const ch of name) {
      const width=glyphUnits(ch);
      if (line && units+width>maxUnits) { lines.push(line); line=''; units=0; }
      line+=ch; units+=width;
    }
    if (suffix && units+lineUnits(suffix)>maxUnits) {
      lines.push(line); line=suffix.replace(/^ · /,'');
    } else line+=suffix;
    lines.push(line);
    const width=Math.max(...lines.map(lineUnits))*font+padding;
    const height=font*(1.58+(lines.length-1)*1.16);
    const left=Math.max(1,Math.min(device.x+(size.width-width)/2,panel.width-width-1));
    const below=device.y+size.height+(device.model==='bh-1p20'?12:8.6);
    const above=device.y-height-7;
    const blockers=panel.devices.map(d=>({...M.size(d),x:d.x-2,y:d.y-2})).concat(ui.placedPlaques);
    let best=null;
    // Prefer beside its own body. A second row keeps neighbouring names independently readable.
    for (const y of [below,above,below+height+3,above-height-3]) {
      if(y < 1 || y+height > panel.height-2) continue;
      const score=blockers.reduce((area,b)=>area+
        Math.max(0,Math.min(left+width,b.x+b.width+4)-Math.max(left,b.x))*
        Math.max(0,Math.min(y+height,b.y+b.height+4)-Math.max(y,b.y)),0);
      if(!best || score < best.score) best={y,score};
      if(score===0) break;
    }
    const y=best?.y ?? Math.max(1,Math.min(below,panel.height-height-1));
    ui.placedPlaques.push({x:left,y,width,height});
    return {x:left-device.x,y:y-device.y,width,height,lines};
  }
  function deviceArt(panel,d,ui,supply) {
    const {width:w,height:h}=M.size(d);
    const breaker=d.kind==='main'||d.kind==='branch'||d.kind==='rcd';
    const bh=d.model==='bh-1p20';
    const rcd=d.kind==='rcd' && supply.rcdStatus?.[d.id];
    const tripped=rcd ? rcd.state==='tripped' : (bh || d.kind==='rcd') && d.tripped;
    const face=rcd && tripped ? {...d,on:false,tripped:true} : d;
    const name=d.name, selected=ui.selectedPart===d.id;
    const controlled=ui.controlledBranches?.get(d.id) ?? (d.kind === 'branch' ? [d.id] : null);
    const count=controlled && ui.branchQuantities ? controlled.reduce((n,id)=>n+(ui.branchQuantities.get(id)||0),0) : null;
    const suffix=(count == null ? '' : ' · '+count+' 盞')+
      (tripped ? ' · 跳脫' : breaker && !d.on ? ' · OFF' : '');
    const font=breaker ? ui.plaqueFont || 11 : 7.5;
    const plaque=!ui.compact && plaqueGeometry(panel,d,ui,font,name,suffix);
    const chipFill=selected ? '#38bdf8' : tripped ? '#3f1419' : '#0f1d2e';
    const chipStroke=selected ? '#38bdf8' : tripped ? '#ef4444' : '#2a4365';
    const chipText=selected ? '#041e2e' : tripped ? '#fca5a5' : d.on ? '#f8fafc' : '#a8c0d8';
    const rcdAttrs=rcd ? 'data-rcd-state="'+esc(rcd.state)+'" '+(rcd.reasonCode?'data-trip-reason="'+esc(rcd.reasonCode)+'" ':'') : '';
    return action('data-part',d.id,name+(tripped?'，已跳脫':'')+'，選取元件',rcdAttrs+(bh?'data-device-model="bh-1p20" ':'')+'aria-pressed="'+selected+'" transform="translate('+d.x+' '+d.y+')"')+
      '<rect x="-1.5" y="-1.5" width="'+(w+3)+'" height="'+(h+3)+'" rx="3" fill="transparent"/>'+
      (breaker?Breakers.render(face,w,h):Terminals.bar(d,w,h))+
      (tripped?halo(-1.5,-1.5,w+3,h+3,'#a46213','3 2'):'')+
      (selected?halo(-2.2,-2.2,w+4.4,h+4.4,'#38bdf8'):'')+
      halo(-2.2,-2.2,w+4.4,h+4.4,cyan,'',true)+
      (plaque?'<g data-panel-device-label="'+esc(d.id)+'"><rect x="'+plaque.x+'" y="'+plaque.y+'" width="'+plaque.width+'" height="'+plaque.height+'" rx="'+(breaker?font*.79:1.3)+'" fill="'+(breaker?chipFill:'#f5f5e9')+'" stroke="'+(breaker?chipStroke:'#aab2a4')+'" stroke-width=".8"/>'+
        '<text text-anchor="middle" font-weight="700" font-size="'+font+'" fill="'+(breaker?chipText:'#283a31')+'">'+
          plaque.lines.map((line,index)=>'<tspan x="'+(plaque.x+plaque.width/2)+'" y="'+(plaque.y+font*(1.15+index*1.16))+'">'+esc(line)+'</tspan>').join('')+
        '</text></g>':'')+'</g>';
  }
  function touchTargets(panel,ui) {
    if (!ui.minimumPartSize || ui.compact) return '';
    // Only extend into empty backplate. The original shells, wires, ports and labels stay above this layer.
    return panel.devices.filter(d=>['main','branch','rcd'].includes(d.kind)).map(d=>{
      const size=M.size(d), width=Math.max(ui.minimumPartSize,size.width+3), height=Math.max(ui.minimumPartSize,size.height+3);
      return '<rect data-part-hit="'+esc(d.id)+'" aria-hidden="true" x="'+(d.x+(size.width-width)/2)+'" y="'+(d.y+(size.height-height)/2)+'" width="'+width+'" height="'+height+'" rx="3" fill="transparent"/>';
    }).join('');
  }
  function wireRun(panel,start,end) {
    let a=start,b=end;
    if (b.deviceId==='supply'||a.id==='load:N') [a,b]=[b,a];
    const p=[a.x,a.y], q=[b.x,b.y];
    if (a.id==='supply:N'||a.id==='supply:PE') {
      const left=a.id==='supply:N', lane=left?16:panel.width-16, y0=left?43:50, y1=Math.max(49,b.y-22);
      return [p,[a.x,y0],[lane,y0],[lane,y1],[b.x,y1],q];
    }
    if (b.id==='load:N') return [p,[a.x,Math.max(a.y+10,b.y-16)],[b.x,Math.max(a.y+10,b.y-16)],q];
    if (a.deviceId==='supply'||a.y<b.y-12||a.y>b.y+12) {
      const middle=(a.y+b.y)/2;
      return [p,[a.x,middle],[b.x,middle],q];
    }
    const lane=Math.max(35,Math.min(a.y,b.y)-13);
    return [p,[a.x,lane],[b.x,lane],q];
  }
  function contactDetail(port, points, color, nColor) {
    const neighbour = points.find(([x,y]) => x !== port.x || y !== port.y);
    if (!neighbour) return null;
    const [x,y] = neighbour;
    const approach = y < port.y ? 'top' : y > port.y ? 'bottom' : x < port.x ? 'left' : 'right';
    return { connected:true, approach, wireColor:color, nColor };
  }
  function conductorKind(panel, wire, result) {
    if (result.earthPorts.has(wire.from)) return 'earth';
    if (result.livePorts.has(wire.from)) return 'live';
    if (result.neutralPorts.has(wire.from) || result.returnPorts.has(wire.from)) return 'neutral';
    // Both ends can float when a two-pole switch is open or a feeder was removed.
    const neutralTerminal = id => {
      if (id === 'supply:N' || id === 'load:N') return true;
      const [deviceId,terminal] = id.split(':');
      const kind = panel.devices.find(d => d.id === deviceId)?.kind;
      return kind === 'neutral' || kind === 'rcd' && (terminal === 'n-in' || terminal === 'n-out');
    };
    return neutralTerminal(wire.from) && neutralTerminal(wire.to) ? 'neutral' : 'other';
  }
  function wireBadge(panel, points, ports, placed) {
    const segments = points.slice(1).map(([x,y],i) => {
      const [x0,y0] = points[i];
      return {x0,y0,dx:x-x0,dy:y-y0,length:Math.hypot(x-x0,y-y0)};
    }).sort((a,b) => b.length-a.length);
    // Prefer a badge on the wire. Very short runs between adjacent terminals
    // may need the badge beside it to leave the clamps and controls accessible.
    const clear = (x,y) => {
      if (x<11 || x>panel.width-11 || y<11 || y>panel.height-11) return false;
      for (const p of ports.values()) if (Math.hypot(x-p.x,y-p.y)<20) return false;
      if (placed.some(p => Math.hypot(x-p.x,y-p.y)<22)) return false;
      return !panel.devices.some(d => {
        const {width,height} = M.size(d);
        return x>d.x-11 && x<d.x+width+11 && y>d.y-11 && y<d.y+height+20;
      });
    };
    for (const offset of [0,-16,16,-32,32]) {
      for (const segment of segments) for (const fraction of [.5,.25,.75,.125,.875]) {
        const x = segment.x0+fraction*segment.dx+(segment.dx===0?offset:0);
        const y = segment.y0+fraction*segment.dy+(segment.dx!==0?offset:0);
        if (clear(x,y)) {
          const marker={x,y};
          placed.push(marker);
          return marker;
        }
      }
    }
    const middle = segments[0];
    return {x:middle.x0+middle.dx/2,y:middle.y0+middle.dy/2-12};
  }
  function wireArt(panel,wire,ports,devices,ui,result,contacts) {
    const a=ports.get(wire.from),b=ports.get(wire.to);
    if (!a||!b) return '';
    const points=wireRun(panel,a,b), path=OutletWires.rounded(points), active=ui.selectedWire===wire.id||ui.trace?.has(a.id)&&ui.trace.has(b.id);
    const kind=conductorKind(panel,wire,result), neutral=kind==='neutral', earth=kind==='earth';
    const fault=ui.shortWires.get(wire.id);
    const nColor=neutral && !fault?(ui.nColor || 'white'):undefined;
    const base=fault?'#DC3545':earth?'#437350':neutral?N.style(nColor).outline:kind==='live'?'#a44732':'#4e5d62';
    const ordered = points[0][0] === a.x && points[0][1] === a.y ? points : [...points].reverse();
    contacts.set(a.id, contactDetail(a, ordered, base, nColor));
    contacts.set(b.id, contactDetail(b, [...ordered].reverse(), base, nColor));
    const endpoint=p=>p.id==='load:N'?'燈具回線 N':(devices.get(p.deviceId)?.name||'進線')+' '+p.label;
    const endpoints=endpoint(a)+' 至 '+endpoint(b);
    if (fault) {
      const name='盤內短路導線 · 施工圖第 '+fault.number+' 條 · '+endpoints;
      return action('data-wire',wire.id,name,'data-traced="'+Boolean(active)+'" fill="none" stroke-linecap="round" stroke-linejoin="round"')+
        '<path d="'+path+'" stroke="transparent" stroke-width="12"/>'+
        (active?'<path d="'+path+'" stroke="#007b83" stroke-width="10"/>':'')+
        '<path d="'+path+'" stroke="#541A26" stroke-width="6"/><path d="'+path+'" stroke="'+base+'" stroke-width="4"/>'+
        '<path d="'+path+'" stroke="#fff" stroke-width="1" stroke-dasharray="3 5" pointer-events="none"/></g>';
    }
    const name=endpoints+(neutral?'（中性線 N）':'');
    return action('data-wire',wire.id,name,'data-traced="'+Boolean(active)+'" fill="none" stroke-linecap="round" stroke-linejoin="round"')+
      '<path d="'+path+'" stroke="transparent" stroke-width="10"/>'+
      '<path d="'+path+'" transform="translate(.7 1.2)" stroke="#586357" stroke-opacity=".4" stroke-width="3.6"/>'+
      (active?'<path d="'+path+'" stroke="#007b83" stroke-width="'+(neutral?9:7)+'"/>':'')+
      (neutral?'<path class="panel-hit-light" d="'+path+'" stroke="#168898" stroke-width="9" opacity="0" pointer-events="none"/>':'')+
      (neutral?N.svg(path,{color:nColor,lightSurface:true,attrs:{'data-neutral-id':wire.id},marker:wireBadge(panel,points,ports,ui.placedBadges)}):
      '<path d="'+path+'" stroke="#424c44" stroke-width="3.8"/>'+
      '<path d="'+path+'" stroke="'+base+'" stroke-width="2.8"/>'+
      '<path d="'+path+'" stroke="'+(earth?'#e5d46b':'#ffffff')+'" stroke-width="'+(earth ? .9 : .45)+'" opacity="'+(earth ? .8 : .57)+'" '+(earth?'stroke-dasharray="5 5"':'transform="translate(-.35 -.42)"')+'/>')+
      (neutral?'':'<path class="panel-hit-light" d="'+path+'" stroke="#168898" stroke-width="5.8" opacity="0" pointer-events="none"/>')+'</g>';
  }
  function ghostArt(ghost,panel) {
    if (!ghost||!Number.isFinite(ghost.x)||!Number.isFinite(ghost.y)) return '';
    const rail=ghost.kind==='rail', color=ghost.ok?'#007778':'#a12f31';
    const size=rail?{width:ghost.length||100,height:Enclosure.visualRailHeight(ghost,panel)}:M.size(ghost.kind);
    const y=ghost.y-(rail?size.height/2:0);
    return '<g pointer-events="none" aria-hidden="true"><rect x="'+ghost.x+'" y="'+y+'" width="'+size.width+'" height="'+size.height+'" rx="3" fill="'+color+'" fill-opacity=".2" stroke="'+color+'" stroke-width="2.4" stroke-dasharray="5 3"/>'+text(ghost.x+size.width/2,y+size.height/2+3,ghost.ok?'可放置':'位置衝突',8,color,'text-anchor="middle" font-weight="700"')+'</g>';
  }
  function outletTargets(panel, centers, active) {
    return Object.entries(centers).map(([side,x]) => {
      const selected = side === active;
      const name = '箱底' + M.outletLabels[side] + '出線孔';
      const title = selected ? name + '（使用中）' : '改從' + name + '出線';
      return action('data-outlet-side',side,title,'aria-pressed="'+selected+'" transform="translate('+x+' '+panel.height+')"')+
        '<rect x="-17" y="-8" width="34" height="22" rx="6" fill="transparent"/>'+
        halo(-17,-8,34,22,cyan,'',true)+'</g>';
    }).join('');
  }
  function render(panel,ui={},supply) {
    const result=supply||M.evaluate(panel);
    const devices=new Map(panel.devices.map(d=>[d.id,d]));
    const ports=new Map(M.ports(panel).map(p=>[p.id,p]));
    const state={...ui,trace:ui.trace instanceof Set?ui.trace:new Set(ui.trace||[]),placedBadges:[],placedPlaques:[]};
    if (ui.roomLoads) {
      state.branchQuantities = new Map();
      for (const room of ui.roomLoads) for (const lamp of room.lamps) {
        const circuit=lamp.connection==='direct'?room.branchId:lamp.branchId;
        if (circuit!=null) state.branchQuantities.set(circuit,(state.branchQuantities.get(circuit)||0)+lamp.quantity);
      }
    }
    const centers=M.outletCenters(panel), active=M.outletSide(panel);
    const outlet=OutletWires.render(panel,ports,centers[active],state.selectedPart,state.branchQuantities,state.nColor);
    const contacts=new Map();
    state.shortWires=new Map((ui.boardShorts || M.shortWireSchedule(panel)).map(row=>[row.id,row]));
    const wires=panel.wires.map(w=>wireArt(panel,w,ports,devices,state,result,contacts)).join('');
    return Materials.definitions+Enclosure.definitions+Terminals.defs+Breakers.definitions+
      '<g font-family="'+labelFont+'">'+Enclosure.box(panel)+
      panel.rails.map(r=>Enclosure.rail(r,state,panel)).join('')+
      touchTargets(panel,state)+Enclosure.outletBack(panel,centers,active)+outlet.inside+wires+
      panel.devices.map(d=>deviceArt(panel,d,state,result)).join('')+
      [...ports.values()].map(p=>Terminals.port(p,devices.get(p.deviceId),state,contacts.get(p.id),outlet.contacts.get(p.id))).join('')+
      outlet.outside+Enclosure.outletFront(panel,centers,active,outlet.hasCable)+outletTargets(panel,centers,active)+
      ghostArt(ui.ghost,panel)+'</g>';
  }
  function passive(markup, prefix) {
    const scope=String(prefix).replace(/[^a-z0-9_-]/gi,'')+'-';
    return markup.replace(/ (?:role="button"|tabindex="0"|aria-pressed="[^"]*"|data-(?:wire|part|port|rail|toggle|traced|outlet-side)="[^"]*")/g,'')
      .replace(/\sid="([^"]+)"/g,(_,id)=>' id="'+scope+id+'"')
      .replace(/url\(#([^)]+)\)/g,(_,id)=>'url(#'+scope+id+')')
      .replace(/((?:xlink:)?href)="#([^"]+)"/g,(_,attr,id)=>attr+'="#'+scope+id+'"');
  }
  function partPreview(item, options={}) {
    const type=typeof item==='string'?item:item.kind;
    const rail=type==='rail', kind=type==='bh'?'branch':type;
    const svg=(bounds,content)=>'<svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false" viewBox="'+bounds.join(' ')+'">'+
      passive(content,options.prefix||'component-'+type)+'</svg>';
    if (rail) {
      const length=typeof item==='object'?item.length:82;
      const r={id:'sample',x:0,y:0,length};
      return svg([-3,-21,length+6,42], Materials.definitions+Enclosure.definitions+Enclosure.rail(r,{}));
    }
    const device=typeof item==='string'?{kind,model:type==='bh'?'bh-1p20':undefined,on:true,name:''}:{...item};
    Object.assign(device,{id:'sample',x:0,y:0});
    const {width,height}=M.size(device), breaker=kind==='branch'||kind==='main'||kind==='rcd';
    const bh=device.model==='bh-1p20', padX=4, padY=bh?9:breaker?8:4;
    const ports=M.ports({width,height,devices:[device]}).filter(p=>p.deviceId===device.id);
    const body=breaker?Breakers.render(device,width,height):Terminals.bar(device,width,height);
    const defs=Materials.definitions+Terminals.defs+(breaker?Breakers.definitions:'');
    return svg([-padX,-padY,width+2*padX,height+2*padY],defs+
      '<g font-family="'+labelFont+'">'+body+ports.map(p=>Terminals.port(p,device,{})).join('')+'</g>');
  }
  function preview(panel,roomLoads,nColor) {
    const p=panel||M.createDefault([]);
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="'+viewBox(p)+'" role="img" aria-label="配電盤預覽"><title>配電盤預覽</title>'+
      passive(render(p,{roomLoads,nColor}),'static-panel')+'</svg>';
  }
  return Object.freeze({viewBox,render,preview,partPreview,conductorKind});
});
