// Measure each painted row in iframe CSS pixels. The lamp group's bounding box
// includes its labels, terminals and transparent hit targets, so it cannot
// serve as either the position of the fixture or a measure of visible lettering.
function measureCards(svg) {
  const bounds = element => {
    const {left, top, right, bottom, width, height} = element.getBoundingClientRect();
    return {left, top, right, bottom, width, height};
  };
  const center = r => ({x:(r.left + r.right) / 2, y:(r.top + r.bottom) / 2});
  const visible = n => n.checkVisibility({opacityProperty:true, visibilityProperty:true}) &&
    n.getBoundingClientRect().width > 0 && n.getBoundingClientRect().height > 0;
  const combine = boxes => {
    const left=Math.min(...boxes.map(b=>b.left)), right=Math.max(...boxes.map(b=>b.right));
    const top=Math.min(...boxes.map(b=>b.top)), bottom=Math.max(...boxes.map(b=>b.bottom));
    return {left, right, top, bottom, width:right-left, height:bottom-top};
  };
  const order=new Map([...svg.querySelectorAll('*')].map((node,i)=>[node,i]));
  const canvas = document.createElement('canvas').getContext('2d');
  function letterBounds(text) {
    const css=getComputedStyle(text), transform=text.getScreenCTM();
    canvas.font=css.fontWeight+' '+css.fontSize+' '+css.fontFamily;
    const letters=[];
    for(let i=0;i<text.getNumberOfChars();i++){
      const ch=text.textContent[i];
      if(!ch || !ch.trim())continue;
      const origin=text.getStartPositionOfChar(i), extent=text.getExtentOfChar(i);
      const measure=canvas.measureText(ch);
      const vertical=css.writingMode.startsWith('vertical') || text.getRotationOfChar(i)!==0;
      const x=vertical?extent.x:origin.x-measure.actualBoundingBoxLeft;
      const y=vertical?extent.y:origin.y-measure.actualBoundingBoxAscent;
      const w=vertical?extent.width:measure.actualBoundingBoxRight+measure.actualBoundingBoxLeft;
      const h=vertical?extent.height:measure.actualBoundingBoxAscent+measure.actualBoundingBoxDescent;
      if(!w || !h)continue;
      const pts=[[x,y],[x+w,y],[x,y+h],[x+w,y+h]].map(([a,b])=>new DOMPoint(a,b).matrixTransform(transform));
      const left=Math.min(...pts.map(p=>p.x)),right=Math.max(...pts.map(p=>p.x));
      const top=Math.min(...pts.map(p=>p.y)),bottom=Math.max(...pts.map(p=>p.y));
      letters.push({ch,left,right,top,bottom,width:right-left,height:bottom-top});
    }
    return letters;
  }
  function rows(node, role){
    const textNodes=node.querySelector('tspan') ? [...node.querySelectorAll('tspan')] : [node];
    return textNodes.filter(visible).map(text=>{
      const glyphs=letterBounds(text);
      if(!glyphs.length)return null;
      return {role, text:text.textContent, box:combine(glyphs), glyphs, order:order.get(text)};
    }).filter(Boolean);
  }
  const groups=[...svg.querySelectorAll('[data-item^="lamp:"]')];
  const lamps=groups.map(group=>{
    const lens=bounds(group.querySelector('[data-fixture="lens"]'));
    const trim=bounds(group.querySelector('[data-fixture="trim"]'));
    const names=[...group.querySelectorAll('text[data-lamp-name]')].filter(visible);
    const details=[...group.querySelectorAll('text[data-lamp-pins],text[data-lamp-status],g[data-lamp-assignment] text')].filter(visible);
    const backs=[...group.querySelectorAll('[data-name-backing],[data-feed-badge]')].filter(visible)
      .map(n=>({role:n.hasAttribute('data-name-backing')?'name':'detail',box:bounds(n),order:order.get(n)}));
    return {id:group.dataset.item.slice(5),center:center(lens),lens,trim,
      name:names.map(n=>n.textContent).join(''),rows:[...names.flatMap(n=>rows(n,'name')),...details.flatMap(n=>rows(n,'detail'))],backs};
  });
  const terminalLabels=[...svg.querySelectorAll('text[data-terminal-label]')].filter(visible)
    .map(n=>({id:n.dataset.terminalLabel, text:n.textContent, glyphs:letterBounds(n)}));
  const equipment=[...svg.querySelectorAll('[data-equipment-art="controller"],[data-item="box:box"] > rect[stroke]:not([fill="none"]),[data-item="switch:switch"] [data-equipment-art]')]
    .filter(visible).map(n=>({id:n.closest('[data-item]').dataset.item,box:bounds(n)}));
  const frame=window.frameElement, outer=frame.getBoundingClientRect();
  const overlays=[...document.querySelectorAll('#layout-drawer')].filter(visible).map(n=>({id:n.id,box:bounds(n)}));
  return {lamps,equipment,overlays,terminalLabels,offset:{x:outer.left+frame.clientLeft+parent.scrollX, y:outer.top+frame.clientTop+parent.scrollY}};
}

const mid = r=>({x:(r.left+r.right)/2,y:(r.top+r.bottom)/2});
const distance = (a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
function overlaps(a,b) {
  return Math.min(a.right,b.right)-Math.max(a.left,b.left)>.65 &&
    Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>.65;
}
function separatedBy(a,b,box) {
  // Clip the sightline to the interior of the equipment body. A line merely
  // touching its outline is harmless.
  let lo=0,hi=1;
  for(const [v,d,min,max] of [[a.x,b.x-a.x,box.left+1,box.right-1],[a.y,b.y-a.y,box.top+1,box.bottom-1]]){
    if(Math.abs(d)<.001){if(v<=min || v>=max)return false;continue;}
    const t0=(min-v)/d,t1=(max-v)/d;
    lo=Math.max(lo,Math.min(t0,t1));hi=Math.min(hi,Math.max(t0,t1));
  }
  return hi>lo+.002;
}
const rounded=value=>Math.round(value*10)/10;
function auditCards(drawing, options){
  const {dense,mobile,draft,wide}=options, faults=[], distances=[];
  const pinColors=['藍','黃','白','藍','黃','白'];
  if(options.selected){
    for(const side of ['a','b'])if(!drawing.terminalLabels.some(port=>port.id===options.selected+':'+side && port.text===side.toUpperCase() && port.glyphs.length))
      faults.push(options.selected+' 缺少端子上的 '+side.toUpperCase());
  }
  for(const lamp of drawing.lamps){
    const index=Number(lamp.id.slice(1)), origin=lamp.center;
    const neighbors=drawing.lamps.filter(l=>l!==lamp);
    const pitch=Math.min(...neighbors.map(other=>distance(origin,other.center)));
    const titles=lamp.rows.filter(row=>row.role==='name'),details=lamp.rows.filter(row=>row.role==='detail');
    const name=lamp.name.replace(/\s/g,''), expected='燈具'+index;
    if(name!==expected && !(dense && mobile && name===String(index)))faults.push(lamp.id+' 燈名實際為「'+name+'」');
    const combined=details.map(row=>row.text).join('').replace(/[\s·・:：]/g,'');
    const wideCompact = wide && mobile && !details.length && (index===2 || index===3);
    if((!dense || !mobile) && !wideCompact){
      if(index<=6){
        const live='A'+pinColors[index-1]+'BN';
        if(!combined.includes(live) && !(draft && index===2 && combined.includes('A藍BN')))faults.push(lamp.id+' 缺本燈 A/B「'+live+'」，實際「'+combined+'」');
      }else if(!combined.includes('未接線'))faults.push(lamp.id+' 缺未接線，實際「'+combined+'」');
    }
    const items=[...lamp.rows.map(row=>({box:row.box,role:row.role})),...lamp.backs];
    for(const row of lamp.rows){
      for(const overlay of drawing.overlays)if(row.glyphs.some(g=>overlaps(g,overlay.box)))faults.push(lamp.id+'「'+row.text+'」被可見抽屜遮擋');
      const point=mid(row.box), own=distance(origin,point);
      const other=Math.min(...neighbors.map(neighbor=>distance(neighbor.center,point)));
      const advantage=Math.min(12,.15*pitch);
      // Use centre-to-centre distance for association and account for one
      // caption's width. At minimum its nearer edge must be within a lamp
      // symbol and one text line; never allow a metre-scale remote label.
      const maxReach=Math.min(112, .55*pitch+Math.min(31, Math.max(row.box.width,row.box.height)/2));
      distances.push({lamp:lamp.id,row:row.text,own:rounded(own),other:rounded(other),max:rounded(maxReach),margin:rounded(advantage)});
      if(own>maxReach+.65)faults.push(lamp.id+'「'+row.text+'」距自己 '+rounded(own)+'px（上限 '+rounded(maxReach)+'）');
      if(other-own<advantage-.65)faults.push(lamp.id+'「'+row.text+'」和第二近燈僅差 '+rounded(other-own)+'px（需 '+rounded(advantage)+'）');
      for(const dev of drawing.equipment)if(separatedBy(origin,point,dev.box))faults.push(lamp.id+'「'+row.text+'」與燈心隔著 '+dev.id);
    }
    // A legitimate two-line A/B capsule can put B one line farther from
    // the name. Look for a continuous cluster of printed rows starting at
    // the name instead of comparing the first and last rows in isolation.
    const attached=new Set(titles), queue=[...titles];
    while(queue.length){
      const previous=queue.shift().box;
      for(const row of details){
        if(attached.has(row))continue;
        const b=row.box;
        const dx=Math.max(0,previous.left-b.right,b.left-previous.right);
        const dy=Math.max(0,previous.top-b.bottom,b.top-previous.bottom);
        if(Math.hypot(dx,dy)<=Math.max(10,Math.min(previous.height,b.height)*1.1)){
          attached.add(row);queue.push(row);
        }
      }
    }
    for(const detail of details){
      if(!attached.has(detail))faults.push(lamp.id+' 燈名與「'+detail.text+'」沒有成組');
      for(const title of titles){
        // Rows on a single horizontal or vertical side of the lens are
        // associated even if their centres bracket the fixture's x or y.
        if(separatedBy(mid(title.box),mid(detail.box),lamp.lens)){
          faults.push(lamp.id+' 燈名與「'+detail.text+'」分在燈具兩側');
        }
      }
    }
    for(const row of lamp.rows){
      for(const other of lamp.rows)if(row.role==='name' && other.role==='detail' && overlaps(row.box,other.box))faults.push(lamp.id+' 燈名字與接線字相疊');
      for(const back of lamp.backs)if(back.role!==row.role && back.order>row.order && row.glyphs.some(g=>overlaps(g,back.box)))faults.push(lamp.id+'「'+row.text+'」筆畫與另一列底卡相疊');
    }
    for(const item of items){
      for(const port of drawing.terminalLabels)if(port.glyphs.some(g=>overlaps(item.box,g)))faults.push(lamp.id+' 卡片與實體端子字 '+port.id+' 重疊');
      for(const equipment of drawing.equipment)if(overlaps(item.box,equipment.box))faults.push(lamp.id+' 卡片蓋到 '+equipment.id);
      for(const other of neighbors){
        const x=Math.max(item.box.left,Math.min(other.center.x,item.box.right));
        const y=Math.max(item.box.top,Math.min(other.center.y,item.box.bottom));
        if(Math.hypot(x-other.center.x,y-other.center.y)<other.trim.width/2-.65)faults.push(lamp.id+' 卡片蓋到 '+other.id+' 燈面');
        if(index>=Number(other.id.slice(1)))continue;
        if([...other.rows,...other.backs].some(part=>overlaps(item.box,part.box)))faults.push(lamp.id+' 與 '+other.id+' 卡片交疊');
      }
    }
  }
  return {faults:[...new Set(faults)],distances};
}
module.exports={measureCards,auditCards};
