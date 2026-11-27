const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {loadProjectModels}=require('./review-model');
const {reportChecks}=require('./suite-result');

function loadTools(file) {
  const html=fs.readFileSync(file,'utf8'),c=loadProjectModels(file);
  vm.runInContext('window=globalThis; innerWidth=390',c);
  const modules=new Map([...html.matchAll(/<script\b[^>]*data-project-module="([^"]+)"[^>]*>([\s\S]*?)<\/script>/g)].map(m=>[m[1],m[2]]));
  const packed=JSON.parse(html.match(/<script id="project-modules"[^>]*>([\s\S]*?)<\/script>/)[1]);
  for(const name of ['shared/neutral-wire.js','layout/layout-view.js','layout/planning.js','shared/construction-sheets.js','shared/construction-data.js']){
    const source=modules.get(name)||packed[name];
    if(source) vm.runInContext(source,c,{filename:name});
  }
  return c;
}
function run(file) {
  const ctx=loadTools(file),{LightingProject:P,LayoutModel:L}=ctx,results=[];
  const data=p=>{
    assert.equal(typeof ctx.constructionData,'function','缺少跨圖面共用的施工資料');
    return JSON.parse(JSON.stringify(ctx.constructionData(p,ctx.LightingConstructionSheets)));
  };
  function check(name,test,id='8.15d') {
    try{test();console.log('PASS',id,name);results.push(true);}
    catch(e){console.error('FAIL',id,name,e.message);results.push(false);}
  }
  let state=L.setLampCount(L.defaultState(),4);
  state=L.removeLamp(state,'g2');
  for(const lamp of state.lamps)lamp.name='主燈';
  for(const [a,b] of [['ic:red','box:control'],['box:neutral','ic:neutral'],['ic:common','lamp:g1:b'],
    ['ic:yellow','lamp:g1:a'],['lamp:g1:a','lamp:g3:a'],['box:neutral','lamp:g4:b']])state=L.connect(state,a,b);
  let project=P.fromLayout(state);
  const first=project.activeRoomId;
  project=P.assignRoomBranch(project,first,'d2');
  project=P.addRoom(project,'臥室');const bedroom=project.activeRoomId;
  project=P.replaceLayout(project,{...state,profileId:'ws5004'});
  project=P.assignRoomBranch(project,bedroom,'d3');
  project=P.switchRoom(project,first);
  check('同名與刪燈後固定號、真跳線兩端、無法臆測缺線',()=>{
    const model=data(project),r=model.rooms[0];
    assert.deepEqual(r.loads.map(l=>[l.id,l.number,l.name]),[['g1',1,'主燈'],['g3',3,'主燈'],['g4',4,'主燈']]);
    const jumper=r.routes.find(w=>w.from==='lamp:g1:a'&&w.to==='lamp:g3:a');
    assert.match(jumper.fromLabel,/1.*主燈.*A 端/);assert.match(jumper.toLabel,/3.*主燈.*A 端/);
    assert.deepEqual(jumper.lampIds,['g1','g3']);
    const g3=r.loads[1];
    assert.deepEqual(g3.missing,['B']);assert.equal(g3.pins.b.role,'missing');
    assert.equal(g3.pins.b.expectedRole,'neutral');
    assert.equal(r.loads[2].pins.a.expectedRole,null);
    assert.deepEqual(g3.pins.a.wireIds,[jumper.id]);
    assert.equal(g3.pins.a.peers[0].label,jumper.fromLabel);
    assert.doesNotMatch(g3.acceptance,/第.*段.*會亮/);
  });
  check('分路只列實接的燈與線，房間識別不同可同用本地燈線號',()=>{
    const model=data(project);
    for(const [id,rid] of [['d2',first],['d3',bedroom]]){
      const b=model.branches.find(b=>b.id===id);
      assert.deepEqual(b.roomIds,[rid]);assert.equal(b.quantity,2);
      const r=b.sections[0];
      assert.deepEqual(r.loads.map(l=>l.id),['g1','g3']);
      assert.equal(r.symbols.find(s=>s.id==='g4').target,false);
      assert.ok(!r.routes.some(w=>w.lampIds.includes('g4')));
    }
    assert.equal(model.branches.find(b=>b.id==='d2').ratingAmps,20);
    assert.equal(model.branches.find(b=>b.id==='d3').ratingAmps,null);
  });
  check('COM 導線繞經燈具回到 N 時，卡片指出真正的下一個端子',()=>{
    const wireNote=p=>data(p).rooms[0].routes.find(w=>[w.from,w.to].includes('ic:common'));
    const indirect=L.connect(state,'lamp:g1:b','box:neutral');
    const via=wireNote(P.fromLayout(indirect));
    assert.equal(via.to,'lamp:g1:b');
    assert.ok(via.note.includes(via.toLabel) && via.note.includes('N'),'接到燈具 B 的引線與接線盒 N 的後續導線要能區分');
    const removed=L.disconnect(indirect,via.id);
    const direct=wireNote(P.fromLayout(L.connect(removed,'ic:common','box:neutral')));
    assert.equal(direct.to,'box:neutral');
    assert.match(direct.note,/IC 黑線（COM）已接 N/);
  },'8.16-COM');
  check('既有兩根導線保留各自落點，同一 IC 黑線（COM）名稱與等電位、N 支線依專案色',()=>{
    for(const color of ['white','black']){
      const r=data({...project,nColor:color}).rooms[0];
      const input=r.routes.find(w=>w.to==='ic:neutral'),common=r.routes.find(w=>w.from==='ic:common');
      const neutral=r.routes.find(w=>w.from==='box:neutral'&&w.to==='lamp:g4:b');
      assert.equal(neutral.role,'neutral');assert.equal(neutral.label,'N 線（'+(color==='white'?'白':'黑')+'）');
      assert.notEqual(input.id,common.id);
      for(const wire of [input,common]){
        assert.equal(wire.role,'com');assert.equal(wire.label,'IC 黑線（COM）');assert.match(wire.note,/已接 N/);
      }
      assert.equal(input.toLabel,common.fromLabel);assert.equal(common.fromLabel,'IC 黑線（COM）');
      assert.equal(r.loads[0].pins.b.role,'com');
      assert.ok(r.symbols.some(s=>s.id==='g1'&&s.ports.some(p=>p.role==='com')));
    }
  });
  check('驗收依各房真實型號段表、與分享時模擬及面盤開關無關',()=>{
    const initial=data(project);
    assert.match(initial.rooms[0].loads[0].acceptance,/第\s*1、2\s*段/);
    assert.match(initial.rooms[1].loads[0].acceptance,/第\s*3、4\s*段/);
    const changed={...project,layout:{...project.layout,powerOn:false,stageIndex:2},panel:ctx.PanelModel.toggle(project.panel,'d2')};
    assert.deepEqual(data(changed).rooms[0],initial.rooms[0]);
  });
  check('黃色輸出使用黑色外皮，平面線與接線卡同色、接腳與驗收仍依原輸出',()=>{
    const wires=state.wires.map(w=>w.from==='ic:yellow'?{...w,color:'black'}:w);
    const room=data(P.replaceLayout(project,{...state,wires})).rooms[0];
    const row=room.routes.find(w=>w.from==='ic:yellow');
    assert.equal(row.color,'black');assert.equal(row.insulationColor,'black');assert.equal(row.role,'yellow');
    assert.match(row.label,/黑線.*IC 黃輸出/);assert.match(row.note,/外皮.*黑/);
    const lamp=room.loads.find(l=>l.id==='g1');
    assert.match(lamp.pins.a.label,/IC 黃輸出.*黑線/);
    assert.deepEqual(lamp.stages,[1,2]);
  });
  check('缺控制器供電、不同輸出相接及直接供電都不宣稱既定驗收段數',()=>{
    let layout=L.disconnect(state,state.wires.find(w=>w.from==='ic:red').id);
    const missing=data(P.replaceLayout(project,layout)).rooms[0];
    assert.doesNotMatch(missing.loads[0].acceptance,/第.*段/);
    layout=L.connect(state,'ic:blue','lamp:g1:a');
    const conflicted=data(P.replaceLayout(project,layout)).rooms[0];
    assert.doesNotMatch(conflicted.loads[0].acceptance,/第.*段/);
    layout=L.connect({...state,box:{...state.box,hasLive:true}},'box:live','lamp:g4:a');
    const direct=data(P.replaceLayout(project,layout)).rooms[0].loads.find(l=>l.id==='g4');
    assert.equal(direct.connection,'direct');assert.doesNotMatch(direct.acceptance,/第.*段/);
    layout=L.disconnect(state,state.wires.find(w=>w.to==='ic:neutral').id);
    layout=L.connect({...layout,box:{...layout.box,hasLive:true}},'box:live','ic:neutral');
    const input=data(P.replaceLayout(project,layout)).rooms[0].routes.find(r=>r.to==='ic:neutral');
    assert.equal(input.role,'com');assert.equal(input.label,'IC 黑線（COM）');assert.match(input.note,/火線/);
  });
  check('已指派的空 IC 保留房間關係，同房其他燈不加入分路施工圖',()=>{
    const empty=P.addRoom(project);
    const chosen=P.assignRoomBranch(empty,empty.activeRoomId,'d3');
    const b=data(chosen).branches.find(b=>b.id==='d3');
    assert.deepEqual(b.roomIds,[bedroom,empty.activeRoomId]);
    assert.deepEqual(b.sections.map(s=>s.id),[bedroom]);
    assert.equal(b.quantity,2);
  });
  check('舊檔若房名重複仍可檢索，碰到既有尾碼會繼續找可用名稱',()=>{
    const p=P.addRoom(project);
    p.rooms[1].name=p.rooms[0].name;
    p.rooms[2].name=p.rooms[0].name+'（2）';
    const {rooms,nameNotes}=data(p);
    assert.deepEqual(rooms.map(r=>r.name),[p.rooms[0].name,p.rooms[0].name+'（3）',p.rooms[2].name]);
    assert.equal(nameNotes[0].roomId,p.rooms[1].id);
  });
  check('未建盤保留只讀範例，施工資料不建立分路也不修改任何存檔',()=>{
    const original=P.fromLayout(state),before=JSON.stringify(original),model=data(original);
    assert.equal(model.hasPanel,false);assert.ok(model.branches.length);
    assert.ok(model.branches.every(b=>b.example&&b.quantity===0&&!b.roomIds.length));
    assert.equal(JSON.stringify(original),before);
    assert.equal(data({...original,updatedAt:0}).updatedAt,undefined);
    assert.equal(data({...original,updatedAt:1700000123456}).updatedAt,1700000123456);
  });
  return reportChecks(results);
}
if(require.main===module)process.exitCode=run(process.argv[2]);
