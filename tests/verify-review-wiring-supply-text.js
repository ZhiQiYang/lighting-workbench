const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {loadProjectModels}=require('./review-model');
const {mixedFeed}=require('./fixback-rcd');
const {createFixture}=require('./verify-review-rcd-ui');
const {reportChecks}=require('./suite-result');

function run(file) {
  const context=loadProjectModels(file),html=fs.readFileSync(file,'utf8');
  const names=new Set(['shared/wiring-component-art.js','shared/neutral-wire.js','simulator/graph-routing.js','simulator/circuit-view.js']);
  for(const module of html.matchAll(/<script\b[^>]*data-project-module="([^"]+)"[^>]*>([\s\S]*?)<\/script>/g)) {
    if(names.delete(module[1]))vm.runInContext(module[2],context,{filename:module[1]});
  }
  assert.equal(names.size,0);
  const {LightingProject:P,PanelModel:M,CircuitView:V}=context;
  const room=P.createDemoProject(),main=room.panel.devices.find(device=>device.kind==='main');
  const mixed=mixedFeed(file,M),noReturn=M.disconnect(room.panel,room.panel.wires.find(w=>[w.from,w.to].includes('supply:N')).id);
  const scenes=[
    ['未指派',P.assignRoomBranch(room,room.activeRoomId,null),false],
    ['總開關斷開',{...room,panel:M.toggle(room.panel,main.id)},false],
    ['漏電保護已切斷 L',createFixture(file,{neutral:'bypassed'}).project,false],
    ['N 開路',{...room,panel:noReturn},true],
    ['跳脫但 L 旁路',P.switchRoom({...mixed.project,panel:mixed.panel},mixed.bypass),true],
    ['完整回路',room,true]
  ],checks=[];
  for(const [name,p,live] of scenes){
    try{
      const state=P.toGraph(p),{current,stages}=P.graphResults(p),net=current.electrical.inputs.upstreamLive;
      assert.equal(net.potential==='live',live);
      const drawing=V.diagramWires(state,p.layout);
      const layout=V.measure(980,drawing.groups,drawing.junctions,drawing.links,{desktop:true,inputWires:p.layout.wires,evaluatedGroups:current.groups});
      const svg=V.render({layout,diagramWires:drawing,state,result:current,stageResults:stages,inputWires:p.layout.wires});
      const terminal=svg.match(/<g\b[^>]*data-source="live"[^>]*data-tap="supply"[^>]*>/)?.[0];
      assert.ok(terminal,'桌面 L 實體端子');
      const label=terminal.match(/aria-label="([^"]+)"/)?.[1];
      assert.ok(label.includes(net.label),name+' 無障礙名稱缺目前電位「'+net.label+'」：'+label);
      const visible=svg.match(/<text\b[^>]*data-upstream-potential[^>]*>L 火線・([^<]+)<\/text>/)?.[1];
      assert.ok(visible,name+' 圖面少了 L 端目前電位');
      assert.ok(net.label.includes(visible) || live && visible==='帶電',name+' 圖面「'+visible+'」應對應「'+net.label+'」');
      if(!live)assert.doesNotMatch(visible,/帶電|火線電位/);
      console.log('PASS 8.13 L 端文字',name);checks.push(true);
    }catch(error){console.error('FAIL 8.13 L 端文字',name,error.message);checks.push(false);}
  }
  return reportChecks(checks);
}
if(require.main===module)process.exitCode=run(process.argv[2]);
