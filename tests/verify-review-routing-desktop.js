const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {loadProjectModels} = require('./review-model');
const {reportChecks} = require('./suite-result');

const file = process.argv[2], html = fs.readFileSync(file, 'utf8');
const app = loadProjectModels(file);
const bundles = JSON.parse(html.match(/<script id="project-modules"[^>]*>([\s\S]*?)<\/script>/)[1]);
for (const name of ['shared/neutral-wire.js', 'simulator/graph-routing.js', 'simulator/circuit-view.js']) {
  const inline = html.match(new RegExp('<script[^>]*data-project-module="' + name + '"[^>]*>([\\s\\S]*?)</script>'));
  vm.runInContext(inline?.[1] || bundles[name], app, {filename:name});
}
const {CircuitView:V, GraphRouting:R, LightingProject:P, LayoutModel:L} = app;
const colors = ['white', 'blue', 'yellow'];
const tests = [];
function check(title, fn) {
  try { fn(); tests.push(true); console.log('PASS 8.13r',title); }
  catch (error) { tests.push(false); console.error('FAIL 8.13r',title,error.message); }
}
function sourceLayout(sequence, edit) {
  let room = L.setLampCount(L.defaultState(), sequence.length);
  room.box.hasLive = true; room.wires = [];
  const join = (a,b) => { room = L.connect(room,a,b); };
  join('box:control','ic:red'); join('box:neutral','ic:neutral');
  sequence.forEach((source,i) => {
    if(source) join('ic:'+source,'lamp:g'+(i+1)+':a');
    join('box:neutral','lamp:g'+(i+1)+':b');
  });
  if(edit)room=edit(room);
  return room;
}
function diagram(room, organized=false) {
  const project = P.fromLayout(room), state = P.toGraph(project);
  const drawing = V.diagramWires(state, room, {organized});
  const opts = {desktop:true,organized,physicalJunctions:room.junctions,jumpers:drawing.jumpers};
  const args = [drawing.groups,drawing.junctions,drawing.links,opts];
  const layout = R.desktopLayout ? R.desktopLayout(...args) : V.measure(980,...args);
  return {drawing,layout,route:R.build(layout,drawing.groups,drawing.links)};
}
function arcs(route) {
  const paths = Object.values(route.nets).flatMap(net => [net.injectionPath,net.railPath,...net.branches.map(b=>b.path)]);
  return paths.join(' ').match(/A[-\d.]+[, ]+[-\d.]+/g)?.length || 0;
}
function covers(segment,p) {
  const {a,b}=segment;
  return segment.axis==='horizontal' ? p.y===a.y && Math.min(a.x,b.x)<=p.x && p.x<=Math.max(a.x,b.x)
    : p.x===a.x && Math.min(a.y,b.y)<=p.y && p.y<=Math.max(a.y,b.y);
}
function joins(segments,source,from,to) {
  const wires=segments.filter(s=>s.source===source);
  const seen=new Set(), queue=wires.filter(s=>covers(s,from));
  while(queue.length) {
    const s=queue.pop();
    if(seen.has(s))continue;
    if(covers(s,to))return true;
    seen.add(s);
    for(const next of wires) {
      if(seen.has(next))continue;
      if([s.a,s.b].some(p=>covers(next,p)) || [next.a,next.b].some(p=>covers(s,p)))queue.push(next);
    }
  }
  return false;
}
const normal=[...colors,...colors];
for(const [title,sequence,expected] of [['示範',normal,0],['審查 C',['yellow','blue','yellow','white','blue','yellow'],1]]) {
  check(title+'的實際 SVG 路徑、輸出排序及每欄 N 回流',()=>{
    const {route,layout}=diagram(sourceLayout(sequence));
    assert.equal(arcs(route),expected,title+'實際路徑上的交叉拱橋');
    assert.equal(route.bridges.length,expected);
    assert.equal(route.warnings.length,0,JSON.stringify(route.warnings.slice(0,2)));
    assert.equal(layout.width,980);
    const neutral=route.segments.filter(s=>s.source==='neutral');
    for(const [i,source] of sequence.entries()){
      const id='g'+(i+1),lamp=layout.lamps[id],col=i%3;
      assert.deepEqual([lamp.cx,lamp.cy],[360+230*col,350+180*Math.floor(i/3)]);
      assert.ok(joins(route.segments,source,layout.sources[source],lamp.a),'IC→'+id+' A');
      assert.ok(joins(neutral,'neutral',layout.sources.neutral,lamp.b),'N→'+id+' B');
      for(const p of [{x:lamp.cx+84,y:lamp.b.y},{x:lamp.cx+84,y:618}]) {
        assert.ok(neutral.some(s=>covers(s,p)),id+' 應沿欄旁下引線匯流 '+JSON.stringify(p));
      }
    }
    if(expected)assert.deepEqual([route.bridges[0].x,route.bridges[0].y],[290,230]);
  });
}
for(const count of [6,12,24]){
  check(count+'組的整線分組與一般檢視每個實接端子均可從 IC／N 追到',()=>{
    const sequence=Array.from({length:count},(_,i)=>colors[i%3]), room=sourceLayout(sequence);
    for(const organized of [false,true]){
      const {route,layout}=diagram(room,organized);
      assert.equal(arcs(route),0);
      assert.equal(layout.width,980);
      if(organized) {
        assert.deepEqual(colors.map(id=>layout.sources[id].x),[340,290,240]);
        assert.deepEqual([layout.lamps.g1.a.x,layout.lamps.g1.a.y],[540,268]);
      }
      sequence.forEach((source,i)=>{
        const lamp=layout.lamps['g'+(i+1)];
        assert.ok(joins(route.segments,source,layout.sources[source],lamp.a));
        assert.ok(joins(route.segments,'neutral',layout.sources.neutral,lamp.b));
      });
    }
  });
}
check('交換三欄接法後輸出腳依實際服務範圍重排，未使用的輸出腳仍可接線',()=>{
  for(const sequence of [['blue','yellow','white','blue','yellow','white'],['yellow',null,'white','yellow',null,'white']]) {
    const {route,layout}=diagram(sourceLayout(sequence));
    const active=[...new Set(sequence.filter(Boolean))];
    assert.deepEqual(active.map(id=>layout.sources[id].x),active.map((_,i)=>240+i*50));
    assert.equal(new Set(colors.map(id=>layout.sources[id].x)).size,3);
    assert.equal(arcs(route),0);
  }
});
check('實際跳線與共接點仍保有自身導線與端點，不會當成 IC 或 N 的分支',()=>{
  const room=sourceLayout(['blue',null,null,null,null,null],r=>{
    r=L.addJunction(r,{x:1,y:1},'接點甲');r=L.addJunction(r,{x:2,y:1},'接點乙');
    for(const [a,b] of [['lamp:g1:a','lamp:g2:a'],['ic:yellow','junction:j1'],['junction:j1','junction:j2'],['junction:j2','lamp:g3:a']])r=L.connect(r,a,b);
    return r;
  });
  const {route,drawing,layout}=diagram(room);
  assert.equal(layout.width,980);
  assert.deepEqual(Array.from(drawing.directWires,w=>[w.from,w.to]),[['lamp:g1:a','lamp:g2:a']]);
  assert.equal(drawing.groups[1].connections.a,null);
  assert.ok(drawing.junctions.length>=2 && route.links.length>=2);
  assert.equal(route.warnings.length,0,'不同實體共接點的引線相撞 '+JSON.stringify(route.warnings.slice(0,3)));
  for(const branch of Object.values(route.nets).flatMap(net=>net.branches)) {
    const p=branch.points.at(-1), end=layout.lamps[branch.groupId][branch.terminal];
    assert.deepEqual([p.x,p.y],[end.x,end.y]);
  }
  const project=P.fromLayout(room), state=P.toGraph(project), result=P.evaluateGraph(project);
  app.WiringComponentArt={controller:'',wallOn:'',wallOff:''};
  const svg=V.render({state,result,layout,organized:false,diagramWires:drawing,inputWires:room.wires});
  assert.equal(Number(svg.match(/id="connection-layer"[^>]*data-routing-warnings="(\d+)"/)[1]),0,'含實際跳線的成品路徑不應壓到其它接腳');
  const wire=drawing.directWires[0], hit=svg.match(new RegExp('<path[^>]+data-direct-wire="'+wire.id+'"[^>]*>'))?.[0];
  assert.ok(hit,'真實跳線應在圖上可點選');
  const d=hit.match(/ d="([^"]+)"/)[1],from=layout.lamps.g1.a,to=layout.lamps.g2.a;
  assert.ok(d.startsWith('M'+from.x+','+from.y),d);
  assert.ok(d.endsWith('H'+to.x)||d.endsWith('V'+to.y),d);
});
check('A 接 N、B 接輸出、B 接 L、不接線均依實體端子繞線，錯腳不偷接到回流幹線',()=>{
  let room=sourceLayout(normal);
  for(const [id,terminal,source] of [['g3','a','box:neutral'],['g1','b','ic:blue'],['g5','b','box:live'],['g6','b',null]]) {
    const port='lamp:'+id+':'+terminal;
    room.wires=room.wires.filter(w=>w.from!==port&&w.to!==port);
    if(source)room=L.connect(room,source,port);
  }
  const {route,layout}=diagram(room);
  for(const [id,terminal,source] of [['g3','a','neutral'],['g1','b','blue'],['g5','b','live']]){
    const lamp=layout.lamps[id],key=id+':'+terminal;
    const b=route.nets[source].branches.find(item=>item.key===key);
    assert.ok(b && joins(route.segments,source,layout.sources[source],lamp[terminal]),key+' 未接實際來源 '+source);
    for(let i=1;i<b.points.length;i++){
      const a=b.points[i-1],z=b.points[i];
      if(a.y===z.y && a.y>lamp.cy-44 && a.y<lamp.cy+46)
        assert.ok(Math.min(a.x,z.x)>=lamp.a.x+128 || Math.max(a.x,z.x)<=lamp.a.x,key+'導線橫越燈卡');
    }
  }
  assert.ok(!Object.values(route.nets).some(net=>net.branches.some(b=>b.key==='g6:b')));
});
check('審查 C 真實跳線從第一燈 A 接到第三燈 A，整張圖最多兩個實體跨線弧',()=>{
  let room=sourceLayout(['yellow','blue',null,'white','blue','yellow']);
  room=L.connect(room,'box:neutral','ic:common');
  room=L.connect(room,'lamp:g1:a','lamp:g3:a');
  const {layout,drawing}=diagram(room), project=P.fromLayout(room);
  app.WiringComponentArt={controller:'',wallOn:'',wallOff:''};
  const svg=V.render({state:P.toGraph(project),result:P.evaluateGraph(project),layout,
    organized:false,diagramWires:drawing,inputWires:room.wires});
  const layer=svg.match(/id="connection-layer"[^>]+/)[0];
  const count=Number(layer.match(/data-crossings="(\d+)"/)[1]);
  assert.ok(count>=1 && count<=2,'實際跨線 '+count);
  assert.equal((svg.match(/data-bridge-hit=/g)||[]).length,count);
  const visiblePaths=[...svg.matchAll(/<path\b[^>]*>/g)].map(match=>match[0])
    .filter(tag=>/class="wire-path (wire-core|power-rail)"/.test(tag));
  assert.equal(visiblePaths.reduce((sum,tag)=>sum+(tag.match(/A6,6 /g)||[]).length,0),count,'可見導線上的 6px 橋和點選區應相符');
  assert.equal(Number(layer.match(/data-routing-warnings="(\d+)"/)[1]),0);
  const wire=drawing.directWires[0];
  const hit=svg.match(new RegExp('<path[^>]+data-direct-wire="'+wire.id+'"[^>]*>'))[0];
  assert.ok(hit.includes('M'+layout.lamps.g1.a.x+','+layout.lamps.g1.a.y));
});
check('24 個燈組透過 23 條真實跳線連接，每條線保留兩端接腳並可分別點選',()=>{
  let room=sourceLayout(['white',...Array(23).fill(null)]);
  for(let i=1;i<24;i++)room=L.connect(room,'lamp:g'+Math.max(1,i-1)+':a','lamp:g'+(i+1)+':a');
  const {drawing,layout}=diagram(room), project=P.fromLayout(room);
  const svg=V.render({state:P.toGraph(project),result:P.evaluateGraph(project),layout,
    organized:false,diagramWires:drawing,inputWires:room.wires});
  const hits=[...svg.matchAll(/<path\b[^>]+class="direct-wire-hit"[^>]*>/g)].map(m=>m[0]);
  assert.equal(hits.length,23);
  assert.match(svg,/data-routing-warnings="0"/);
  for(const w of drawing.directWires) {
    const hit=hits.find(tag=>tag.includes('data-direct-wire="'+w.id+'"'));
    assert.ok(hit,'缺少實體導線 '+w.id);
    for(const port of [w.from,w.to]) {
      const [,id,end]=port.split(':');
      assert.ok(hit.includes(app.LampNumbers.label(room.lamps.find(l=>l.id===id))+' '+end.toUpperCase()+' 端'),w.id+' 的 '+port);
    }
  }
});
check('整線按任一端實接的 IC 輸出分組，正常、倒接、錯接、跳線、缺線各自保留 A/B 實線',()=>{
  let room=sourceLayout(Array(7).fill(null));
  room.wires=room.wires.filter(w=>!w.from.startsWith('lamp:')&&!w.to.startsWith('lamp:'));
  room.lamps[1].quantity=3;
  const pairs=[
    ['ic:blue','box:neutral'],['box:neutral','ic:blue'],['box:live','ic:blue'],
    ['box:neutral','lamp:g2:b'],[null,null],[null,'ic:blue'],['box:live','box:neutral']
  ];
  for(const [i,ends] of pairs.entries())for(const [j,source] of ends.entries()){
    if(source)room=L.connect(room,source,'lamp:g'+(i+1)+':'+['a','b'][j]);
  }
  const project=P.fromLayout(room),state=P.toGraph(project),result=P.evaluateGraph(project);
  const drawing=V.diagramWires(state,room,{organized:true});
  for(const [width,desktop] of [[374,false],[980,true]]) {
    const opts={organized:true,desktop,evaluatedGroups:result.groups,jumpers:drawing.jumpers,physicalJunctions:room.junctions};
    const layout=V.measure(width,drawing.groups,drawing.junctions,drawing.links,opts);
    const caption=c=>desktop?c.label+'・'+c.quantity+' 盞':c.rows.join('');
    const blue=layout.clusters.find(c=>c.key==='blue');
    assert.equal(blue && caption(blue),'藍線組・7 盞',width+'px');
    assert.equal(caption(layout.clusters.find(c=>c.key==='live')),'火線組・1 盞');
    assert.equal(caption(layout.clusters.find(c=>c.key===null)),'A 端待接組・1 盞');
    assert.ok(!layout.clusters.some(c=>c.key==='neutral'));
    const route=R.build(layout,drawing.groups,drawing.links);
    for(const [id,terminal,source] of [['g1','a','blue'],['g2','a','neutral'],['g2','b','blue'],
      ['g3','a','live'],['g3','b','blue'],['g4','a','neutral'],['g4','b','blue'],['g6','b','blue']]) {
      assert.ok(joins(route.segments,source,layout.sources[source],layout.lamps[id][terminal]),width+' '+id+' '+terminal+' '+source);
    }
    assert.ok(!Object.values(route.nets).some(net=>net.branches.some(b=>b.groupId==='g5')));
    const twoLeads=route.warnings.filter(w=>w.type==='collinear-overlap' &&
      w.segments.some(k=>k.startsWith('g2:a:'))&&w.segments.some(k=>k.startsWith('g2:b:')));
    assert.equal(twoLeads.length,0,'倒接時 N 和藍色支線應分開繞卡片');
    assert.ok(drawing.jumpers.has('lamp:g4:b'),'整線仍揭示真正的跨燈跳線');
    const svg=V.render({state,result,layout,diagramWires:drawing,organized:true,inputWires:room.wires});
    assert.match(svg,/>A N<\/text>/);
    assert.match(svg,/>B 藍<\/text>/);
  }
});
check('桌面整線正接、倒接與錯腳的每個端子文字都和實際導線留有間距',()=>{
  let room=sourceLayout(['white','blue','yellow',null,null,null]);
  const change=(id,terminal,source)=>{
    const port='lamp:'+id+':'+terminal;
    room.wires=room.wires.filter(w=>w.from!==port && w.to!==port);
    if(source)room=L.connect(room,source,port);
  };
  change('g4','a','box:neutral'); change('g4','b','ic:blue');
  change('g5','a','ic:blue'); change('g5','b','box:live');
  change('g6','a','box:neutral'); change('g6','b',null);
  const project=P.fromLayout(room),state=P.toGraph(project),result=P.evaluateGraph(project);
  const drawing=V.diagramWires(state,room,{organized:true});
  const layout=V.measure(980,drawing.groups,drawing.junctions,drawing.links,{desktop:true,organized:true,evaluatedGroups:result.groups});
  const route=R.build(layout,drawing.groups,drawing.links);
  const lampIssues=new Map([['g5',{label:'B 端接到火線 L',pins:{b:{code:'wrong',source:'live',label:'B 端接到火線 L'}}}]]);
  const svg=V.render({state,result,layout,organized:true,diagramWires:drawing,inputWires:room.wires,lampIssues});
  const labels=svg.split('<g class="terminal"').slice(1).map(chunk=>{
    const port=chunk.match(/data-group="([^"]+)" data-terminal="([^"]+)"/);
    const label=chunk.match(/(<text\b[^>]*class="pin-name"[^>]*>)([^<]+)<\/text>/);
    assert.ok(port && label,'每個可選端子都應有可見標籤');
    const [,tag,content]=label, attr=k=>tag.match(new RegExp(' '+k+'="([^"]+)"'))?.[1];
    const x=Number(attr('x')), y=Number(attr('y')), align=attr('text-anchor');
    // A conservative 12px Han/Latin text box, including descenders. Browser
    // verification additionally samples the actual glyphs in the integration UI.
    const width=[...content].reduce((n,c)=>n+(c===' '?4:c.codePointAt(0)<128?9:12),0);
    const left=align==='end'?x-width:x;
    return {port:port[1]+':'+port[2],content,left,right:left+width,top:y-13,bottom:y+4};
  });
  assert.equal(labels.length,12);
  assert.equal(labels.find(l=>l.port==='g4:a').content,'A N');
  assert.equal(labels.find(l=>l.port==='g4:b').content,'B 藍');
  assert.match(labels.find(l=>l.port==='g5:b').content,/⚠.*B.*火線/);
  const status=svg.match(/<text\b[^>]+data-card-outcome=""[^>]*>⚠<\/text>/)[0];
  const right=Number(status.match(/ x="([^"]+)"/)[1]);
  assert.ok(layout.lamps.g5.b.x-12.25-right>=3,'卡內警告符號也必須讓開 B 故障圈');
  for(const label of labels)for(const s of route.segments){
    const gutter=2+(s.source==='neutral'?3.25:1.75);
    const collides=label.left<=Math.max(s.a.x,s.b.x)+gutter && label.right>=Math.min(s.a.x,s.b.x)-gutter &&
      label.top<=Math.max(s.a.y,s.b.y)+gutter && label.bottom>=Math.min(s.a.y,s.b.y)-gutter;
    assert.ok(!collides,label.port+' '+label.content+' 被 '+s.source+' '+s.id+' 壓住');
  }
});
check('共接點名字與電壓徽章在一般與整線都留在其真實引線之外',()=>{
  let room=sourceLayout(['white',null,'yellow','white',null,'yellow']);
  room=L.addJunction(room,{x:1.2,y:1},'第一共接點');
  room=L.addJunction(room,{x:2.4,y:2},'第二共接點');
  for(const [from,to] of [['ic:blue','junction:j1'],['junction:j1','junction:j2'],
    ['junction:j1','lamp:g2:a'],['junction:j2','lamp:g5:a']])room=L.connect(room,from,to);
  const project=P.fromLayout(room),state=P.toGraph(project),result=P.evaluateGraph(project);
  for(const organized of [false,true]) {
    const drawing=V.diagramWires(state,room,{organized});
    const layout=V.measure(980,drawing.groups,drawing.junctions,drawing.links,{desktop:true,organized,
      physicalJunctions:room.junctions,jumpers:drawing.jumpers,evaluatedGroups:result.groups});
    const route=R.build(layout,drawing.groups,drawing.links);
    const svg=V.render({state,result,layout,organized,diagramWires:drawing,inputWires:room.wires});
    const groups=svg.split('<g class="common-terminal"').slice(1);
    assert.equal(groups.length,2);
    const attr=(s,key)=>s.match(new RegExp(' '+key+'="([^"]+)"'))?.[1];
    const hits=(box,s)=>{
      const margin=2+(s.source==='neutral'?3.25:1.75);
      return box.x<=Math.max(s.a.x,s.b.x)+margin && box.right>=Math.min(s.a.x,s.b.x)-margin &&
        box.y<=Math.max(s.a.y,s.b.y)+margin && box.bottom>=Math.min(s.a.y,s.b.y)-margin;
    };
    for(const chunk of groups){
      const name=chunk.match(/(<text\b[^>]*>)([^<]+)<\/text>/);
      const badge=chunk.match(/<g class="voltage-badge"[^>]*>(<rect\b[^>]*>)/)[1];
      const x=Number(attr(name[1],'x')),y=Number(attr(name[1],'y'));
      const span=[...name[2]].reduce((size,c)=>size+(c===' '?4:c.codePointAt(0)<128?9:12),0);
      const anchor=attr(name[1],'text-anchor'), left=anchor==='middle'?x-span/2:anchor==='end'?x-span:x;
      const bx=Number(attr(badge,'x')),by=Number(attr(badge,'y'));
      const boxes=[{x:left,y:y-13,right:left+span,bottom:y+4},{x:bx,y:by,right:bx+Number(attr(badge,'width')),bottom:by+Number(attr(badge,'height'))}];
      for(const box of boxes)for(const wire of route.segments)assert.ok(!hits(box,wire),(organized?'整線':'一般')+' '+name[2]+' '+JSON.stringify(box)+' 與 '+wire.id+' '+JSON.stringify([wire.a,wire.b])+' 重疊');
    }
  }
});
check('實體線跨頁投影只含這條線的共用和專屬段，獨立水平跳線維持原路與可操作命中層',()=>{
  let room=sourceLayout(['white',null,'yellow','white',null,'yellow']);
  room.wires=room.wires.filter(w=>w.from!=='lamp:g1:b'&&w.to!=='lamp:g1:b');
  room=L.connect(room,'lamp:g1:b','lamp:g2:a');
  const {layout,drawing,route}=diagram(room),project=P.fromLayout(room);
  const wireIds=new Map(room.wires.filter(w=>w.to.startsWith('lamp:')&&!w.from.startsWith('lamp:'))
    .map(w=>[w.to.substring(5),w.id]));
  const svg=V.render({state:P.toGraph(project),result:P.evaluateGraph(project),layout,organized:false,diagramWires:drawing,
    inputWires:room.wires,wiringActions:{candidates:new Set(),wireIds}});
  const paths=[...svg.matchAll(/<path\b[^>]+>/g)].map(m=>m[0]);
  function selection(id) {
    const paint=paths.find(tag=>tag.includes('data-wire-id="'+id+'"')&&tag.includes('data-wire-projection'));
    assert.ok(paint,'缺少實體導線 '+id+' 的完整標亮路徑');
    assert.match(paint,/stroke-opacity="0"/,'平常不可畫出藍色投影');
    assert.match(paint,/pointer-events="none"/,'定位顯示不應取代原本可點選的電線');
    return paint.match(/ d="([^"]+)"/)[1];
  }
  const id=wireIds.get('g1:a'), core=selection(id), net=route.nets.white;
  for(const branch of net.branches)assert.equal(core.includes(branch.path),branch.key==='g1:a',branch.key);
  for(const section of net.trunkSections)assert.equal(core.includes(section.path),section.branchKeys.includes('g1:a'),section.path);
  assert.ok(paths.some(p=>p.includes('data-wire-id="'+id+'"')&&p.includes('class="wire-hit"')&&p.includes('role="button"')));
  const direct=drawing.directWires[0],jump=paths.find(p=>p.includes('class="direct-wire-hit"')&&p.includes('data-direct-wire="'+direct.id+'"'));
  const {x,y}=layout.lamps.g1.b, end=layout.lamps.g2.a;
  assert.equal(y,end.y);
  const straight='M'+x+','+y+'H'+end.x;
  assert.ok(jump.includes('d="'+straight+'"'),'原來的水平跳線不可造折角 '+jump);
  assert.ok(selection(direct.id).startsWith(straight+' '),'水平線與其兩個端點均能定位');
});
process.exitCode=reportChecks(tests);
