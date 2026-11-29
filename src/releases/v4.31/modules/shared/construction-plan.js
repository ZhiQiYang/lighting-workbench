
function constructionPlan(section, options = {}) {
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => (
    {'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[ch]
  ));
  const u = section.units || 1;
  const n = section.nColor || 'white';
  const selectedLamp = options.selectedLamp, selectedWire = options.selectedWire;
  const paint = {blue:'#3B82F6', yellow:'#FACC15', white:'#F8FAFC', red:'#F43F5E', black:'#64748B', unknown:'#94A3B8'};
  const text = (x,y,value,size,color,attrs='') =>
    '<text x="'+x+'" y="'+y+'" font-size="'+size+'" font-weight="700" fill="'+color+'" text-anchor="middle" dominant-baseline="central" '+attrs+'>'+esc(value)+'</text>';
  const dot = (x,y,r,fill,attrs='') =>
    '<circle cx="'+x+'" cy="'+y+'" r="'+r+'" fill="'+fill+'" stroke="#07111E" stroke-width="1.5" '+attrs+'/>';
  const active = w => selectedLamp ? [w.from,w.to].some(p=>p.startsWith('lamp:'+selectedLamp+':')) : !selectedWire || w.id===selectedWire;
  const markers=[], labels=[];
  const strokes = section.routes.map(w=>({id:w.id,spans:w.points.slice(1).map((to,i)=>({from:w.points[i],to}))}));
  function nearSegment(x,y,a,b) {
    const dx=b.x-a.x, dy=b.y-a.y;
    const fraction=Math.max(0,Math.min(1,((x-a.x)*dx+(y-a.y)*dy)/(dx*dx+dy*dy || 1)));
    return Math.hypot(x-a.x-fraction*dx,y-a.y-fraction*dy);
  }
  // Reserve a badge on its own conductor. A crossing or an unrelated parallel
  // run behind a circle would incorrectly suggest an electrical junction.
  function placeNBadge(w) {
    const pad=10.75*u;
    const spans=w.points.slice(1).map((b,i)=>({a:w.points[i],b,length:Math.hypot(b.x-w.points[i].x,b.y-w.points[i].y)})).sort((a,b)=>b.length-a.length);
    const candidates=[];
    for(const {a,b,length} of spans) {
      if(length>=pad*2.3) {
        for(const t of [.5,.35,.65,.2,.8])candidates.push({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t});
        const steps=Math.ceil(length/(3*u));
        for(let i=1;i<steps;i++)candidates.push({x:a.x+(b.x-a.x)*i/steps,y:a.y+(b.y-a.y)*i/steps});
      }
    }
    candidates.push(...w.points.slice(1,-1));
    for(const {x,y} of candidates) {
      if(section.symbols.some(({bounds:r})=>x>=r.x-pad && x<=r.x+r.width+pad && y>=r.y-pad && y<=r.y+r.height+pad)) continue;
      if(markers.some(p=>Math.hypot(x-p.x,y-p.y)<pad*2)) continue;
      if(strokes.some(other=>other.id!==w.id && other.spans.some(s=>nearSegment(x,y,s.from,s.to)<pad))) continue;
      markers.push({x,y,wire:w});return true;
    }
    return false;
  }
  const neutralRoutes=section.routes.filter(w=>w.kind==='neutral');
  for(const w of neutralRoutes) {
    const lampRun=[w.from,w.to].some(id=>id.startsWith('lamp:'));
    if(lampRun && (w.from==='box:neutral' || w.to==='box:neutral' || w.points[0].y===w.points.at(-1).y)) placeNBadge(w);
  }
  if(!markers.length) neutralRoutes.some(placeNBadge);
  function wire(w) {
    const neutral=w.kind==='neutral';
    const com=w.kind==='com', stroke=com ? '#64748B' : paint[w.color] || paint.unknown;
    const title=w.fromLabel+' → '+w.toLabel+(w.insulationColor && w.label?'（'+w.label+'）':''), endpoints=[w.from,w.to];
    const path=esc(w.path), lit=active(w), emphasis=(selectedWire || selectedLamp) && lit;
    const input=com && endpoints.includes('box:neutral') ? 'COM' :
      endpoints.includes('ic:red') && endpoints.includes('box:control') ? 'L′' : '';
    if(input) {
      const a=w.points[0],b=w.points.at(-1);
      const width=Math.min((input==='COM'?34:23)*u,Math.abs(b.x-a.x)-2*u);
      const centerX=(a.x+b.x)/2,centerY=(a.y+b.y)/2;
      const onWire=w.points.slice(1).some((point,i)=>nearSegment(centerX,centerY,w.points[i],point)<1);
      if(width>=(input==='COM'?29:18)*u && onWire && !labels.some(l=>l.input===input)) {
        const x=(a.x+b.x)/2,y=(a.y+b.y)/2;
        labels.push({input,html:'<g pointer-events="none" data-plan-wire-label="'+esc(w.id)+'" opacity="'+(lit?1:.22)+'" transform="translate('+x+' '+y+') scale('+u+')"><rect x="'+(-width/(2*u))+'" y="-7.5" width="'+width/u+'" height="15" rx="7.5" fill="'+stroke+'" stroke="#07111E" stroke-width="1.5"/>'+text(0,0,input,12,'#F8FAFC')+'</g>'});
      }
    }
    const casing='<path d="'+path+'" fill="none" stroke="#07111E" stroke-width="'+((neutral?8.5:7)*u)+'" stroke-linejoin="round" stroke-linecap="round"/>';
    const core=neutral ? NeutralWire.svg(w.path,{color:n,scale:u,attrs:{'data-wire':'N'},outlineAttrs:{'data-plan-wire':w.id},outlineWidth:emphasis?8:6.5,title}) :
      '<path data-plan-wire="'+esc(w.id)+'" d="'+path+'" fill="none" stroke="'+stroke+'" stroke-width="'+((emphasis?4.5:3.5)*u)+'" stroke-linejoin="round" stroke-linecap="round"><title>'+esc(title)+'</title></path>';
    return '<g data-c-wire="'+esc(w.id)+'" opacity="'+(lit?1:.22)+'"><title>'+esc(title)+'</title><path d="'+path+'" fill="none" stroke="transparent" stroke-width="'+12*u+'" pointer-events="stroke"/>'+casing+core+'</g>';
  }
  function pinStyle(role) {
    if(role==='neutral') return {name:' N', fill:n==='black'?'#05080D':'#F8FAFC',ink:n==='black'?'#F8FAFC':'#07111E'};
    if(role==='missing') return {name:'未接',fill:'#3F1419',ink:'#FCA5A5'};
    if(role==='live') return {name:'火',fill:paint.red,ink:'#F8FAFC'};
    if(role==='com') return {name:' COM',fill:'#64748B',ink:'#F8FAFC'};
    const color=role==='white-output'?'white':role;
    return {name:({blue:'藍',white:'白',yellow:'黃',red:'紅',black:'黑'})[color] || '待查',fill:paint[color] || '#344257',ink:['yellow','white'].includes(color)?'#07111E':'#F8FAFC'};
  }
  function lamp(s) {
    const transform='transform="translate('+s.x+' '+s.y+') scale('+u+')"';
    const selected=s.target && s.id===selectedLamp, dim=!s.target || selectedLamp && !selected;
    const target=s.target ? 'class="lamp" data-plan-lamp="'+esc(s.id)+'" data-c-lamp="'+esc(s.id)+'" role="button" tabindex="0" aria-label="'+esc(s.label)+'，查看接法"' :
      'data-context-lamp="'+esc(s.id)+'"';
    const half=s.bounds.width/(2*u), cap=half-32, number=s.number;
    const missing=s.ports.some(p=>p.role==='missing');
    const border=selected?'#38BDF8':missing?'#EF4444':'#A8C0D8';
    if(s.marker){
      const contacts=s.ports.map(p=>{
        const side=p.id.endsWith(':a')?'a':'b', style=pinStyle(p.role);
        return dot((p.x-s.x)/u,0,2,p.role==='missing'?'#EF4444':style.fill,'data-sheet-pin="'+side+'"');
      }).join('');
      const description=s.ports.map(p=>p.id.slice(-1).toUpperCase()+pinStyle(p.role).name).join('、');
      const dx=s.marker.dx||0,dy=s.marker.dy||0;
      const offset=dx||dy;
      return '<g '+target+' '+transform+' opacity="'+(dim ? .45 : 1)+'"><title>'+esc(s.label+'，'+description)+'</title>'+
        (offset?dot(0,0,2.5,'#F8FAFC')+contacts:'')+'<g transform="translate('+dx+' '+dy+')">'+
        '<rect data-plan-lamp-hit data-number-touch x="-22" y="-22" width="44" height="44" display="none" fill="transparent"/>'+
        '<rect data-plan-number-marker x="'+(-half)+'" y="-10" width="'+(2*half)+'" height="20" rx="10" fill="#0B1928" stroke="'+border+'" stroke-width="'+(selected?2.5:1.3)+'"/>'+
        (offset?'':contacts)+text(0,0,number,13,'#F8FAFC','data-lamp-number="'+number+'"')+'</g></g>';
    }
    const ends=s.ports.map(p=>{
      const side=p.id.endsWith(':a')?'a':'b', sign=side==='a'?-1:1;
      const px=(p.x-s.x)/u, role=p.role, style=pinStyle(role);
      const outer=(half-12)*sign, inner=cap*sign, fixed=side==='a'?0:1;
      const segment='M'+inner+' -11H'+outer+'A11 11 0 0 '+fixed+' '+outer+' 11H'+inner+'Z';
      const pin='data-sheet-pin="'+side+'"';
      const endDot=role==='neutral'?NeutralWire.dot(px,0,{color:n,attrs:{'data-sheet-pin':side}}):
        dot(px,0,4.5,role==='missing'?'#EF4444':style.fill,pin);
      const stub=role==='missing'?'<path data-missing-pin="'+side+'" d="M'+px+' 0h'+(sign*22)+'" fill="none" stroke="#EF4444" stroke-width="2.5" stroke-dasharray="4 3"/>':'';
      const name=side.toUpperCase()+style.name, narrow=name.length>3 || ['missing','unknown'].includes(role);
      const attr='data-port-label="'+side+'"'+(narrow?' textLength="30" lengthAdjust="spacingAndGlyphs"':'');
      return stub+endDot+'<path d="'+segment+'" fill="'+style.fill+'"/>'+text(sign*(cap+16),0,name,narrow?12:13,style.ink,attr);
    }).join('');
    const centre=cap<=12?'<circle r="12"':'<rect x="'+(-cap)+'" y="-12" width="'+2*cap+'" height="24" rx="12"';
    let installation='';
    if(s.anchor && (Math.abs(s.anchor.x-s.x)>s.bounds.width/2 || Math.abs(s.anchor.y-s.y)>12*u)){
      const ax=(s.anchor.x-s.x)/u,ay=(s.anchor.y-s.y)/u;
      installation='<g transform="translate('+ax+' '+ay+')"><circle r="9" fill="#0B1928" stroke="'+border+'" stroke-width="1.5"/>'+
        text(0,0,number,12,'#F8FAFC','data-installed-lamp-number="'+number+'"')+'</g>';
    }
    return '<g '+target+' '+transform+' opacity="'+(dim ? .45 : 1)+'"><title>'+esc(s.label)+'</title>'+
      '<rect data-plan-lamp-hit x="'+(-half-6)+'" y="-22" width="'+(2*half+12)+'" height="44" fill="transparent"/>'+
      '<rect class="pill" data-plan-pill x="'+(-half)+'" y="-12" width="'+half*2+'" height="24" rx="12" fill="#182B42" stroke="'+border+'" stroke-width="'+(selected?3:1.5)+'"/>'+
      ends+centre+' fill="#07111E" stroke="#F8FAFC" stroke-width="1.5"/>'+
      text(0,0,number,14,'#F8FAFC','data-lamp-number="'+number+'"')+installation+'</g>';
  }
  function equipment(s) {
    const box=s.key==='box:box', ic=s.key==='ic:ic', w=s.bounds.width/u,h=s.bounds.height/u;
    const pins=s.ports.map(p=>{
      const x=(p.x-s.x)/u,y=(p.y-s.y)/u;
      if((p.id==='ic:common' || p.id==='ic:neutral') && (p.role==='missing' || s.commonMissing)){
        if(!s.commonMissing || p.id!=='ic:neutral')return '';
        return '<g data-sheet-equipment-pin="ic:neutral"><title>IC 黑線（COM）未接</title>'+
          '<circle cx="'+x+'" cy="'+y+'" r="4.5" fill="#391B24" stroke="#FDA4AF" stroke-width="2" stroke-dasharray="3 2"/></g>';
      }
      const color={'ic:red':paint.red,'box:control':paint.red,'ic:neutral':paint.black,'ic:common':paint.black,'ic:blue':paint.blue,'ic:yellow':paint.yellow,'ic:white':paint.white}[p.id]||'#A8C0D8';
      return '<g data-sheet-equipment-pin="'+esc(p.id)+'"><title>'+esc(s.label+' '+p.label)+'</title>'+
        (p.id==='box:neutral' || p.role==='neutral'?NeutralWire.dot(x,y,{color:n}):dot(x,y,4,color))+'</g>';
    }).join('');
    return '<g transform="translate('+s.x+' '+s.y+') scale('+u+')"><title>'+esc(s.label)+'</title>'+
      '<rect data-plan-equipment="'+(box?'box':ic?'ic':esc(s.key))+'" x="'+(-w/2)+'" y="'+(-h/2)+'" width="'+w+'" height="'+h+'" rx="5" fill="'+(box?'#182B42':'#111827')+'" stroke="'+(box?'#A8C0D8':'#64748B')+'" stroke-width="1.5"/>'+
      (s.commonMissing?text(0,-6,'控制器 IC',12,'#F8FAFC')+text(0,6,'COM 未接',12,'#FDA4AF'):
        text(0,0,box?'接線盒':ic?'控制器 IC':s.label,13,'#F8FAFC'))+pins+'</g>';
  }
  const vertices=section.outline, left=Math.min(...vertices.map(p=>p.x)), right=Math.max(...vertices.map(p=>p.x));
  const top=Math.min(...vertices.map(p=>p.y)), y=Math.max(12*u,top-10*u), mid=(left+right)/2;
  const dimension='<g data-plan-dimension><path d="M'+left+' '+y+'H'+right+'M'+left+' '+(y-5*u)+'v'+10*u+'M'+right+' '+(y-5*u)+'v'+10*u+'" fill="none" stroke="#A8C0D8" stroke-width="'+u+'"/>'+
    '<rect x="'+(mid-22*u)+'" y="'+(y-9*u)+'" width="'+44*u+'" height="'+18*u+'" fill="#0A1626"/>'+text(mid,y,Number(section.room.width.toFixed(2))+' m',13*u,'#A8C0D8')+'</g>';
  const paths=section.routes.map(wire).join('');
  const callouts=section.symbols.filter(s=>s.anchor && (Math.abs(s.anchor.x-s.x)>s.bounds.width/2 || Math.abs(s.anchor.y-s.y)>12*u));
  const leaders=callouts.map(s=>{
    const a=s.anchor;
    return '<g pointer-events="none" data-installation-point="'+esc(s.id)+'"><title>'+esc(s.label)+' 實際安裝位置</title>'+
      '<path d="M'+a.x+' '+a.y+'L'+s.x+' '+s.y+'" stroke="#94A3B8" stroke-width="1" fill="none"/></g>';
  }).join('');
  const numberLeaders=section.symbols.filter(s=>s.marker && (s.marker.dx||s.marker.dy)).map(s=>
    '<path pointer-events="none" data-plan-number-leader="'+esc(s.id)+'" d="M'+s.x+' '+s.y+'l'+s.marker.dx+' '+s.marker.dy+
    '" fill="none" stroke="#CBD5E1" stroke-width="1.5"/>').join('');
  const badges=markers.map(({x,y,wire:w})=>'<g opacity="'+(active(w)?1:.22)+'">'+NeutralWire.badge(x,y,{color:n,scale:u,attrs:{'data-sheet-marker-for':w.id}})+'</g>').join('');
  const note=callouts.length?text(section.width/2,section.height+3,'圓點為實際燈位，細線連到 A／B 接法',12,'#CBD5E1'):'';
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+section.width+' '+(section.height+(note?15:0))+'" role="group" aria-label="'+esc(section.name+' 施工平面圖')+'" font-family="system-ui, sans-serif">'+
    '<polygon data-plan-outline points="'+vertices.map(p=>p.x+','+p.y).join(' ')+'" fill="#0F1D2E" stroke="#A8C0D8" stroke-width="'+2.5*u+'"/>'+
    dimension+paths+leaders+numberLeaders+badges+labels.map(l=>l.html).join('')+
    section.symbols.filter(s=>s.id).map(lamp).join('')+section.symbols.filter(s=>!s.id).map(equipment).join('')+note+'</svg>';
}
if (typeof window !== 'undefined') window.LightingConstructionPlan = constructionPlan;
