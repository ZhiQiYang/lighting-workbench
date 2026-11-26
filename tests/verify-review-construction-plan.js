const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {loadProjectModels} = require('./review-model');
const {reportChecks} = require('./suite-result');

function loadSheets(file) {
  const app=loadProjectModels(file), html=fs.readFileSync(file,'utf8');
  const json=id=>JSON.parse(html.match(new RegExp('<script id="'+id+'"[^>]*>([\\s\\S]*?)</script>'))[1]);
  const bundle=json('project-modules');
  app.window=app; app.innerWidth=390;
  function source(name) {
    return bundle[name] || html.match(new RegExp('<script[^>]*data-project-module="'+name+'"[^>]*>([\\s\\S]*?)</script>'))?.[1];
  }
  for(const name of ['shared/neutral-wire.js','layout/layout-view.js','layout/planning.js']) vm.runInContext(source(name),app,{filename:name});
  const plan=source('shared/construction-plan.js');
  if(plan) vm.runInContext(plan,app,{filename:'shared/construction-plan.js'});
  const sheets=source('shared/construction-sheets.js');
  if(sheets) vm.runInContext(sheets,app,{filename:'shared/construction-sheets.js'});
  else {
    const doc=json('layout-document'),script=[...doc.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m=>m[1]).find(s=>s.includes('window.LightingConstructionSheets ='));
    vm.runInContext(script.slice(0,script.indexOf("  const dialog = document.getElementById('construction-sheet')"))+'})();',app);
  }
  return app;
}

function fixture(app) {
  const {LayoutModel:M,LightingProject:P}=app;
  let state=M.setLampCount(M.defaultState(),6);
  state=M.sanitize({...state,room:{width:6,depth:4},box:{x:3,y:.38},ic:{x:5,y:.38},lamps:state.lamps.map((l,i)=>({...l,x:1+2*(i%3),y:i<3?1.55:3,name:'主燈'}))});
  let edges=[['box:control','ic:red'],['ic:common','box:neutral']];
  for(let column=0;column<3;column++) {
    const upper='lamp:g'+(column+1), lower='lamp:g'+(column+4);
    edges.push(['ic:'+['blue','yellow','white'][column],upper+':a'],[upper+':a',lower+':a']);
  }
  edges.push(['box:neutral','lamp:g2:b'],['lamp:g2:b','lamp:g1:b'],['lamp:g1:b','lamp:g4:b'],['lamp:g2:b','lamp:g5:b'],['lamp:g5:b','lamp:g6:b'],['lamp:g6:b','lamp:g3:b']);
  for(const [a,b] of edges) state=M.connect(state,a,b);
  return P.assignRoomBranch(P.fromLayout(state),'r1','d2');
}

function checkPlan(file) {
  const app=loadSheets(file), S=app.LightingConstructionSheets;
  const p=fixture(app), roomId=p.activeRoomId, checks=[];
  const section=(project=p)=>S.build(project,'room:'+roomId).rooms[0];
  const draw=(s,opts={})=>(app.LightingConstructionPlan||S.diagram)(s,opts);
  const check=(title,fn)=>{try{fn();checks.push(true);console.log('PASS 8.15P',title);}catch(e){checks.push(false);console.log('FAIL 8.15P',title,e.message.slice(0,230));}};
  check('兩尺寸同一份 358 單位房形、6m真實尺寸線和安裝位置',()=>{
    const s=section();app.innerWidth=1440;
    const wide=section();app.innerWidth=390;
    assert.equal(s.width,358);assert.equal(wide.width,358);assert.deepEqual(wide.outline,s.outline);
    assert.match(draw(s),/data-plan-dimension/);
    assert.ok(s.outline[0].y>=38);
    const [origin,right]=s.outline, scale=(right.x-origin.x)/s.room.width;
    for(const item of s.symbols) {
      const mount=item.id ? p.layout.lamps.find(lamp=>lamp.id===item.id) :
        ({'ic:ic':p.layout.ic,'box:box':p.layout.box})[item.key];
      assert.ok(mount,item.key+' 的實際安裝位置');
      assert.ok(Math.abs(origin.x+mount.x*scale-item.x)<.01 && Math.abs(origin.y+mount.y*scale-item.y)<.01,item.key);
    }
  });
  check('十四條真實路徑落在膠囊 A/B ±44 的接點，提交的線與永久號可逐一點選',()=>{
    const s=section(), image=draw(s), pins=new Map(s.symbols.flatMap(item=>item.ports.map(pin=>[pin.id,pin])));
    assert.equal(s.routes.length,14);
    for(const lamp of s.symbols.filter(i=>i.id)) {
      assert.ok(image.includes('data-c-lamp="'+lamp.id+'"'));
      assert.equal(lamp.bounds.width,88);
      assert.ok(image.includes('data-lamp-number="'+lamp.number+'"'));
      const [a,b]=lamp.ports.slice().sort((a,b)=>a.id.localeCompare(b.id));
      assert.ok(Math.abs(a.x-(lamp.x-44))<.01 && Math.abs(b.x-(lamp.x+44))<.01);
    }
    assert.match(image,/width="100" height="44"/);
    for(const route of s.routes) {
      assert.ok(image.includes('data-c-wire="'+route.id+'"'));
      assert.ok(image.includes('data-plan-wire="'+route.id+'"'));
      for(const [id,point] of [[route.from,route.points[0]],[route.to,route.points.at(-1)]]) {
        const pin=pins.get(id); assert.ok(Math.hypot(point.x-pin.x,point.y-pin.y)<.01,route.id+' → '+id);
      }
    }
  });
  check('點燈只亮該燈與直接接線，選一條導線僅保留那一條',()=>{
    const s=section(), before=JSON.stringify(s), lit='g2';
    function opacity(svg,selector,id) {
      const tag=[...svg.matchAll(/<g\b[^>]*>/g)].map(m=>m[0]).find(s=>s.includes(selector+'="'+id+'"'));
      assert.ok(tag,selector+' '+id);return Number(tag.match(/ opacity="([^"]+)"/)?.[1]||1);
    }
    const selected=draw(s,{selectedLamp:lit}), selectedWire=s.routes.find(w=>w.to==='lamp:g3:a').id, single=draw(s,{selectedWire});
    for (const lamp of s.symbols.filter(s=>s.id)) assert.equal(opacity(selected,'data-c-lamp',lamp.id),lamp.id===lit ? 1 : .45);
    for(const w of s.routes) {
      const attached=[w.from,w.to].some(id=>id.startsWith('lamp:'+lit+':'));
      assert.equal(opacity(selected,'data-c-wire',w.id),attached?1:.22);
      assert.equal(opacity(single,'data-c-wire',w.id),w.id===selectedWire?1:.22);
    }
    assert.equal(JSON.stringify(s),before);
  });
  check('雙線 N、獨立 COM、反接和原位缺 B 保留實際來源，不按燈的左右邊猜測',()=>{
    const M=app.LayoutModel;
    let state=M.setLampCount(M.defaultState(),3);
    state=M.sanitize({...state,lamps:state.lamps.map((l,i)=>({...l,x:1+2*i,y:2.6,name:'主燈'}))});
    for(const [from,to] of [['box:control','ic:red'],['ic:common','box:neutral'],['box:neutral','lamp:g1:a'],['ic:blue','lamp:g1:b'],['ic:white','lamp:g3:a']]) state=M.connect(state,from,to);
    const project=app.LightingProject.assignRoomBranch(app.LightingProject.fromLayout(state),roomId,'d2');
    for(const nColor of ['white','black']) {
      const image=draw(section({...project,nColor}));
      assert.match(image,/>A N</);assert.match(image,/>B藍</);assert.match(image,/>A白</);assert.match(image,/>B未接</);
      assert.ok(image.includes('data-neutral-wire="'+nColor+'"'));assert.match(image,/data-n-badge/);
      assert.match(image,/data-missing-pin="b"[^>]+22/);
      assert.match(image,/data-sheet-pin="a"/);assert.match(image,/>COM</);
    }
  });
  check('單一 N 返回在兩個無接點的輸出交叉均畫跨越弧，整線不穿過燈面',()=>{
    const s=section(), neutral=s.routes.find(w=>[w.from,w.to].includes('box:neutral') && [w.from,w.to].includes('lamp:g2:b'));
    assert.ok((neutral.path.match(/A[0-9]/g)||[]).length>=2,'不同導線相交時漏了跨線弧');
    for(const route of s.routes) for(const [i,end] of route.points.entries()) {
      if(!i)continue;
      const start=route.points[i-1],length=Math.hypot(end.x-start.x,end.y-start.y);
      const samples=Math.ceil(length/2);
      for(let q=0;q<=samples && samples>0;q++) {
        const x=start.x+(end.x-start.x)*q/samples, y=start.y+(end.y-start.y)*q/samples;
        for(const lamp of s.symbols.filter(s=>s.id)) {
          const dx=Math.max(0,Math.abs(x-lamp.x)-(lamp.bounds.width/2-12)), dy=Math.abs(y-lamp.y);
          assert.ok(Math.hypot(dx,dy)>=11.5,route.id+' 穿過 '+lamp.id+' 的膠囊 '+x+', '+y);
        }
      }
    }
  });
  check('使用者保存的轉折與共點保留，分路頁保留其他燈端名但不把它算成分路負載',()=>{
    const M=app.LayoutModel,P=app.LightingProject;
    let state=M.setLampCount(M.defaultState(),3);
    state=M.sanitize({...state,room:{width:6,depth:4},box:{x:1,y:.55},ic:{x:4.7,y:.7},lamps:state.lamps.map((lamp,i)=>({...lamp,x:i*2+1,y:3}))});
    state=M.connect(state,'box:neutral','ic:neutral',[{x:1.6,y:1.7},{x:4.1,y:1.7}]);
    state=M.connect(state,'box:control','ic:red');
    state=M.addJunction(state,{x:2.6,y:2});
    const junction='junction:'+state.junctions.at(-1).id;
    state=M.connect(state,'ic:blue',junction);state=M.connect(state,junction,'lamp:g1:a');
    state=M.connect(state,'box:neutral','lamp:g1:b');
    state=M.connect(state,'box:neutral','lamp:g2:b');
    const pr=P.assignRoomBranch(P.fromLayout(state),roomId,'d2'), s=S.build(pr,'branch:d2').rooms[0], svg=draw(s);
    assert.equal(s.loads.length,1);assert.ok(s.symbols.some(symbol=>symbol.key===junction));
    assert.match(svg,/data-context-lamp="g2"/);assert.match(svg,/>B N</);
    assert.equal(s.routes.some(w=>w.to==='lamp:g2:b'),false);
    const [origin,right]=s.outline, scale=(right.x-origin.x)/s.room.width;
    const wire=s.routes.find(w=>w.from==='box:neutral' && w.to==='ic:neutral');
    for(const bend of state.wires[0].bends) {
      const x=origin.x+bend.x*scale, y=origin.y+bend.y*scale;
      const covered=wire.points.slice(1).some((b,i)=>{
        const a=wire.points[i], dx=b.x-a.x,dy=b.y-a.y;
        const t=Math.max(0,Math.min(1,((x-a.x)*dx+(y-a.y)*dy)/(dx*dx+dy*dy || 1)));
        return Math.hypot(x-a.x-t*dx,y-a.y-t*dy)<.1;
      });
      assert.ok(covered,'施工路徑未通過手動轉折 '+JSON.stringify(bend));
    }
  });
  return reportChecks(checks);
}
if(require.main===module) process.exitCode=checkPlan(process.argv[2]);
module.exports={loadSheets,fixture};
