const assert = require('node:assert/strict');
const {loadProjectModels} = require('./review-model');
const {PanelModel:M, LightingProject:P, LayoutModel:L} = loadProjectModels(process.argv[2]);
const reason = 'rcd-neutral-bypass';
let passed=0, failed=0;
function check(id,text,task) {
  try {task(); passed++; console.log('PASS',id,text);}
  catch (e) {failed++; console.error('FAIL',id,text,e.message);}
}
function removeLink(panel,a,b) {
  const wire=panel.wires.find(w => (w.from===a && w.to===b)||(w.from===b && w.to===a));
  assert.ok(wire,'測試使用的端點沒有接線');
  return M.disconnect(panel,wire.id);
}
function fixture() {
  let p = M.add(M.createDefault([]),'rcd');
  const id=p.devices.at(-1).id;
  p=removeLink(p,'d1:out','d3:in');
  p=M.connect(p,'d1:out',id+':l-in');
  p=M.connect(p,id+':l-out','d3:in');
  return {p,id};
}
function throughNeutral(p,id) {
  p=removeLink(p,'supply:N','d4:1');
  p=M.connect(p,'supply:N',id+':n-in');
  return M.connect(p,id+':n-out','d4:1');
}
function breaker(p,id) {return p.devices.find(d=>d.id===id);}
check('8.5m1','缺 N 且下游負載有回流才跳，開兩極並保留獨立分路供電',()=>{
  const {p,id}=fixture(), original=JSON.stringify(p);
  const idle=M.evaluate(p,[]);
  assert.equal(idle.branchPower.d3,true);
  assert.equal(idle.rcdStatus[id].state,'incomplete');
  const result=M.evaluate(p,['d2','d3']);
  assert.equal(result.rcdStatus[id].state,'tripped');
  assert.deepEqual(Array.from(result.rcdStatus[id].downstreamBranchIds),['d3']);
  assert.equal(result.branchRcdTrip.d3.deviceId,id);
  assert.equal(result.branchRcdTrip.d3.reasonCode,reason);
  assert.equal(result.branchRcdTrip.d2,undefined);
  assert.equal(result.branchPower.d3,false); assert.equal(result.branchPower.d2,true);
  assert.equal(result.returnReady,true); assert.equal(result.fault,false);
  assert.equal(result.livePorts.has(id+':l-out'),false);
  assert.equal(JSON.stringify(p),original,'讀取狀態不得改動面盤');
});
check('8.5m2','空裝、只有 L-in、上游關閉、分路關閉與全回路無回流均維持未跳',()=>{
  const {p,id}=fixture();
  const inputOnly=removeLink(p,id+':l-out','d3:in');
  for (const [state,expected] of [[removeLink(inputOnly,'d1:out',id+':l-in'),'unwired'],[inputOnly,'incomplete'],
    [M.toggle(p,'d1'),'unpowered'],[removeLink(p,'supply:N','d4:1'),'incomplete']]) {
    assert.equal(M.evaluate(state,['d3']).rcdStatus[id].state,expected);
    assert.ok(!breaker(M.settleRcdTrips(state,['d3']),id).tripped);
  }
  const openLoad=M.toggle(p,'d3');
  assert.ok(!breaker(M.settleRcdTrips(openLoad,['d3']),id).tripped);
  const noReturn=M.evaluate(removeLink(p,'supply:N','d4:1'),['d3']);
  assert.equal(noReturn.returnReady,false);
  assert.equal(noReturn.livePorts.has(id+':l-out'),true,'全回路斷開時 L 端仍可能帶電');
});
check('8.5m3','只接 N-in 或 N-out 而有回流時跳；完整兩極正常，L 旁路時保留來源',()=>{
  const {p,id}=fixture();
  for (const state of [M.connect(p,'supply:N',id+':n-in'),M.connect(p,id+':n-out','d4:1')])
    assert.equal(M.evaluate(state,['d3']).rcdStatus[id].state,'tripped');
  const healthy=M.evaluate(throughNeutral(p,id),['d3']);
  assert.equal(healthy.rcdStatus[id].state,'on'); assert.equal(healthy.branchPower.d3,true);
  const bypass=M.evaluate(M.connect(p,'d1:out','d3:in'),['d3']);
  assert.equal(bypass.branchPower.d3,true); assert.equal(bypass.branchRcdTrip.d3,undefined);
});
check('8.5m4','跳脫可存讀，修好 N 後先復歸至 OFF，再合閘；仍有缺線則再次跳脫',()=>{
  const {p,id}=fixture();
  const latched=M.settleRcdTrips(p,['d3']);
  assert.equal(breaker(latched,id).on,false); assert.equal(breaker(latched,id).tripped,true);
  assert.equal(breaker(latched,id).tripReason,reason);
  const restored=M.normalize(JSON.parse(JSON.stringify(latched)));
  assert.equal(M.evaluate(restored).rcdStatus[id].state,'tripped');
  const fixed=throughNeutral(restored,id);
  assert.equal(M.evaluate(fixed,['d3']).rcdStatus[id].state,'tripped');
  const reset=M.toggle(fixed,id);
  assert.equal(breaker(reset,id).on,false); assert.ok(!breaker(reset,id).tripped);
  assert.equal(M.evaluate(reset,['d3']).rcdStatus[id].state,'off');
  assert.equal(M.evaluate(M.toggle(reset,id),['d3']).branchPower.d3,true);
  const retried=M.toggle(M.toggle(restored,id),id);
  assert.equal(M.evaluate(retried,['d3']).rcdStatus[id].state,'tripped');
  const initial=P.fromLayout(L.demoState()); initial.panel=latched;
  const after={...initial,panel:M.toggle(latched,id)};
  const revived=P.replayHistory(after,P.historyEntry(initial,after));
  assert.equal(breaker(revived.panel,id).tripReason,reason);
});
check('8.5m5','動態元件代號、兩顆串聯及另一支平行分路仍依實際接線歸屬',()=>{
  let {p,id:first}=fixture();
  p=M.add(p,'rcd');
  const second=p.devices.at(-1).id;
  p=removeLink(p,first+':l-out','d3:in');
  p=M.connect(p,first+':l-out',second+':l-in');
  p=M.connect(p,second+':l-out','d3:in');
  const both=M.evaluate(p,['d3']);
  assert.equal(both.rcdStatus[first].state,'tripped');
  assert.equal(both.rcdStatus[second].state,'tripped');
  assert.equal(both.rcdStatus[first].linePowered,true);
  assert.equal(both.rcdStatus[second].linePowered,false);
  p=throughNeutral(p,first);
  // Only the bedroom draws here: its live and neutral both cross the first
  // RCCB. The separate two-loaded-room case is covered by fixback-rcd (R2).
  const settled=M.settleRcdTrips(p,['d3']), state=M.evaluate(settled);
  assert.ok(!breaker(settled,first).tripped); assert.equal(breaker(settled,second).tripped,true);
  assert.equal(state.branchRcdTrip.d3.deviceId,second);
  assert.equal(state.branchPower.d2,true);
  assert.equal(state.branchRcdTrip.d2,undefined);
  let reversed=removeLink(p,'supply:N',first+':n-in');
  reversed=removeLink(reversed,first+':n-out','d4:1');
  reversed=M.connect(reversed,'supply:N',second+':n-in');
  reversed=M.connect(reversed,second+':n-out','d4:1');
  const transient=M.evaluate(reversed,['d3']);
  assert.equal(transient.rcdStatus[first].state,'tripped');
  assert.equal(transient.rcdStatus[second].state,'unpowered');
  assert.equal(transient.rcdStatus[second].linePowered,false);
});
check('8.5m6','盤內附加試驗負載有獨立回流時鎖存漏電跳脫，BH 不累計下游斷電時間',()=>{
  let p=M.add(M.createDefault([]),'rcd'),id=p.devices.at(-1).id;
  p=removeLink(p,'d1:out','d2:in');
  p=M.connect(p,'d1:out',id+':l-in');p=M.connect(p,id+':l-out','d2:in');
  p=M.advance(M.setLoad(p,'d2',4400),300);
  assert.equal(breaker(p,id).tripped,true);
  assert.equal(breaker(p,'d2').tripped,false);
  p=M.setLoad(p,'d2',0);
  assert.equal(M.evaluate(p).branchPower.d2,false);
});
console.log(passed+' 項通過，'+failed+' 項未通過');
if (!passed || failed) process.exitCode=1;
