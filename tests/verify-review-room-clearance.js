const assert = require('node:assert/strict');
const {loadProjectModels} = require('./review-model');
const {reportChecks} = require('./suite-result');
const {RoomGeometry:G, LayoutModel:M, LightingProject:P} = loadProjectModels(process.argv[2]);
const checks=[];
const xy=p=>({x:p.x,y:p.y});
function check(label,run){
  try {run();checks.push(true);console.log('PASS 8.11g',label);}
  catch(error){checks.push(false);console.error('FAIL 8.11g',label,error.message);}
}
function site() {
  const s=M.setLampCount(M.defaultState(),1);
  s.lamps[0].x=1; s.lamps[0].y=1;
  s.box={x:5.8,y:.6,hasLive:true};
  s.ic={x:3.9,y:3.5};
  s.junctions=[{id:'j1',name:'北側共接點',x:4.6,y:3.8},{id:'j2',name:'保留接點',x:1,y:2}];
  s.nextJunctionId=3;
  return M.connect(M.connect(s,'box:neutral','junction:j1'),'junction:j1','lamp:g1:b');
}
const devices=s=>new Map([['ic',s.ic],['box',s.box],...s.junctions.map(j=>[j.id,j])]);
function retained(before,report,ids) {
  const {state, movedDevices}=report;
  for(const [id,part] of devices(state)){
    assert.ok(G.contains(state.room,part),id+' 在真實輪廓外');
    const distance=G.wallDistance(state.room,part);
    assert.ok(distance>=.1-1e-8,id+' 離牆僅 '+distance+' m');
  }
  assert.deepEqual([...movedDevices.map(m=>m.id)].sort(),[...ids].sort(),'移回牆內的元件清單');
  for(const m of movedDevices){
    assert.deepEqual(xy(m.from),xy(devices(before).get(m.id)));
    assert.deepEqual(xy(m.to),xy(devices(state).get(m.id)));
    assert.ok(m.name);
  }
  assert.equal(state.box.hasLive,true);
  assert.deepEqual(structuredClone(state.wires),structuredClone(before.wires));
  assert.deepEqual(xy(state.junctions[1]),xy(before.junctions[1]));
}

check('只縮房間移回接線盒、IC和接點；燈位、接法、有效位置與原始草稿都保留',()=>{
  const s=site(),snapshot=structuredClone(s);
  const report=M.updateGeometry(s,{room:{width:3,depth:3},resizeMode:'preserve'});
  retained(s,report,['ic','box','j1']);
  assert.deepEqual(xy(report.state.lamps[0]),xy(s.lamps[0]));
  assert.deepEqual(structuredClone(s),snapshot);
});
check('L 形凹口切進原房；凹角內的接點與跨進缺角的 IC 維持 10 cm 淨距',()=>{
  const s=site(),room=G.makeLRoom(6,4,2.4,2);
  s.junctions[0].x=3.58;s.junctions[0].y=1.99;
  const report=M.updateGeometry(s,{room});
  retained(s,report,['ic','j1']);
  assert.deepEqual(xy(s.box),xy(report.state.box));
});
check('斜牆的真實法向距離；反向列頂點亦成立；重新排燈和移元件在同一筆復原',()=>{
  const s=site(),room={width:6,depth:4,outline:[{x:0,y:4},{x:6,y:0},{x:0,y:0}]};
  const plan={room,points:[{x:2,y:1}]};
  const db=new Map(),storage={getItem:k=>db.get(k)??null,setItem:(k,v)=>db.set(k,v),removeItem:k=>db.delete(k)};
  const store=P.open({initialProject:P.fromLayout(s),storage});
  const original=structuredClone(store.get().layout);
  try {
    store.edit({view:'layout',label:'房間尺寸與排燈'},project=>{
      const report=M.updateGeometry(project.layout,plan);
      retained(s,report,['box','ic','j1']);
      return P.replaceLayout(project,report.state,project.layout);
    });
    assert.equal(store.getHistory().entries.length,1);
    assert.deepEqual(xy(store.get().layout.lamps[0]),plan.points[0]);
    store.undo();assert.deepEqual(structuredClone(store.get().layout),original);
    store.redo();assert.ok(G.wallDistance(room,store.get().layout.box)>=.1-1e-8);
  } finally {store.destroy();}
});
check('按比例縮放時只矯正不足的牆距；只改燈位維持原工程座標',()=>{
  const s=site();s.box.x=.12;s.box.y=.5;
  const fixed=M.updateGeometry(s,{room:{width:3,depth:4},resizeMode:'scale'});
  assert.deepEqual([...fixed.movedDevices.map(part=>part.id)],['box']);
  assert.ok(Math.abs(fixed.state.box.x-.1)<1e-8);
  assert.deepEqual(xy(fixed.state.ic),{x:s.ic.x/2,y:s.ic.y});
  s.box.x=.02;
  const plan=M.updateGeometry(s,{room:s.room,points:[{x:2,y:1}]});
  assert.equal(plan.movedDevices.length,0);
  assert.deepEqual(xy(s.box),xy(plan.state.box));
});
check('減少燈具時新增的接續點，也能帶著原導線移入新輪廓',()=>{
  let s=M.setLampCount(site(),3);
  Object.assign(s.lamps[2],{x:5.5,y:3.5});
  const [first,second,last]=s.lamps.map(l=>'lamp:'+l.id+':a');
  for (const port of ['ic:white',first,second]) s=M.connect(s,last,port);
  const original=structuredClone(s);
  const room={width:3,depth:3},points=[{x:1,y:1},{x:2,y:1}];
  const report=M.updateGeometry(s,{room,points,allowRemove:true});
  const splice=report.state.junctions.find(j=>!s.junctions.some(old=>old.id===j.id));
  assert.ok(splice,'原端點的三條分支必須經由新增接點保留');
  const moved=report.movedDevices.find(part=>part.id===splice.id);
  assert.deepEqual(xy(moved.from),xy(s.lamps[2]));
  assert.deepEqual(xy(moved.to),xy(splice));
  assert.ok(G.contains(room,splice) && G.wallDistance(room,splice)>=.1-1e-8);
  assert.equal(report.state.wires.filter(w=>[w.from,w.to].includes('junction:'+splice.id)).length,3);
  assert.deepEqual(structuredClone(s),original);
});
check('恰好可容納 10 cm 的狹長輪廓仍能留下真實可用位置',()=>{
  const room={width:6,depth:4,outline:[{x:.5,y:1.41},{x:5.5,y:1.41},{x:5.5,y:1.61},{x:.5,y:1.61}]};
  const report=M.updateGeometry(site(),{room});
  for(const part of devices(report.state).values()){
    assert.ok(G.contains(room,part));
    assert.ok(Math.abs(part.y-1.51)<1e-8);
    assert.ok(G.wallDistance(room,part)>=.1-1e-8);
  }
});
check('向右擴房保留原牆旁的舊設備；凹口只移確實受新牆影響的設備',()=>{
  const s=site();
  Object.assign(s.box,{x:.02,y:1.1});
  Object.assign(s.ic,{x:2,y:.03});
  Object.assign(s.junctions[0],{x:1.2,y:3.98});
  const wide=M.updateGeometry(s,{room:{width:8,depth:4},resizeMode:'preserve'});
  assert.equal(wide.movedDevices.length,0,'向右拓寬不應移動其他三面牆旁的設備');
  for(const [id,part] of devices(s)) assert.deepEqual(xy(devices(wide.state).get(id)),xy(part));
  for(const [cutWidth,cutDepth] of [[.01,1.5],[.5,1.5],[.5,1.06]]){
    const room=G.makeLRoom(8,4,cutWidth,cutDepth,'top-left');
    const cut=M.updateGeometry(wide.state,{room});
    assert.deepEqual([...cut.movedDevices.map(part=>part.id)],['box']);
    assert.ok(G.contains(room,cut.state.box) && G.wallDistance(room,cut.state.box)>=.1-1e-8);
    assert.deepEqual(xy(cut.state.ic),xy(s.ic));
    assert.deepEqual(xy(cut.state.junctions[0]),xy(s.junctions[0]));
  }
});
check('無法容納 10 cm 淨距的細長輪廓應明示原因且不改原案',()=>{
  const s=site(), original=structuredClone(s);
  const room={width:6,depth:4,outline:[{x:0,y:0},{x:5,y:3.5},{x:5.1,y:3.5}]};
  assert.throws(()=>M.updateGeometry(s,{room}),/0\.1|10\s*公分/);
  assert.deepEqual(structuredClone(s),original);
});
process.exitCode=reportChecks(checks);
