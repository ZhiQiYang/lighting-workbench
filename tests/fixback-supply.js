const assert = require('node:assert/strict');
const {loadProjectModels} = require('./review-model');
const {createFixture} = require('./verify-review-rcd-ui');
const {mixedFeed} = require('./fixback-rcd');
const {navigate,overview} = require('./verify-review-unassigned');
const {constructionPage}=require('./construction-page');

async function supply({file,open,shot}) {
  const {LightingProject:P,PanelModel:M} = loadProjectModels(file);
  const room = P.createDemoProject(), observations = [];
  const main = room.panel.devices.find(device=>device.kind==='main');
  const withoutReturn = M.disconnect(room.panel, room.panel.wires.find(w=>[w.from,w.to].includes('supply:N')).id);
  const mixed=mixedFeed(file,M);
  const bypass=P.switchRoom({...mixed.project,panel:mixed.panel},mixed.bypass);
  const scenes = [
    ['未指派',P.assignRoomBranch(room,room.activeRoomId,null),false],
    ['總開關斷開',{...room,panel:M.toggle(room.panel,main.id)},false],
    ['漏電跳脫',createFixture(file,{neutral:'bypassed'}).project,false],
    ['L有電而N開路',{...room,panel:withoutReturn},true],
    ['跳脫但L旁路',bypass,true],
    ['完整回路',room,true]
  ];
  for(const [name,project,live] of scenes) {
    const page = await open(P.toStoredProject(project),'simulator');
    const frame = page.frameLocator('#simulator-frame');
    const rail = frame.locator('#board [data-input="upstreamLive"]');
    const terminal = frame.locator('#board [data-source="live"][data-tap="supply"]');
    await rail.waitFor({state:'attached'});
    await shot(page,name);
    const core=rail.locator('.wire-core');
    observations.push({name,live,potential:await rail.getAttribute('data-potential'),
      flow:await rail.locator('.current-flow').count(),opacity:await core.evaluate(n=>Number(getComputedStyle(n).opacity)),
      label:await terminal.getAttribute('aria-label'),hint:await frame.locator('#wall-switch-hint').textContent()});
  }
  const problems=[];
  for(const o of observations) {
    const flowExpected=o.name==='完整回路';
    if((o.potential==='live')!==o.live || Math.abs(o.opacity-(o.live?1:.28))>.02 || (o.flow>0)!==flowExpected ||
        (o.live ? !/帶電|火線電位/.test(o.label) : /火線電位|帶電\s*[・·]?\s*110/.test(o.label)) ||
        (o.name==='跳脫但L旁路' && !/L\s*仍帶電.*N\s*回路中斷/.test(o.hint))) problems.push(o);
  }
  assert.deepEqual(problems,[],'L 母線亮度、光點與端點文字須對應實際上游供電');
}

async function branchMembership({file,open,act,shot,mobile}) {
  const {LightingProject:P,LayoutModel:L}=loadProjectModels(file);
  const project=P.createDemoProject(),room=project.rooms.find(r=>r.id===project.activeRoomId);
  const page=await open(P.toStoredProject(project),'layout');
  const layout=await navigate(page,'layout',act),count=layout.locator('#lamp-count');
  const flipSettings=async()=>{
    const summary=layout.locator('#configuration > summary');
    if(mobile) await act(summary);
    else { await summary.waitFor(); await summary.focus(); await summary.press('Enter'); }
  };
  if(!await count.isVisible()) await flipSettings();
  await count.fill('7'); await count.press('Enter');
  await page.waitForFunction(()=>LightingProjectHost.get().layout.lamps.length===7);
  const config=layout.locator('#configuration');
  if(await config.evaluate(n=>n.open)) {
    const close=config.locator('[data-layout-more-close]');
    if(await close.isVisible()) await act(close); else await flipSettings();
  }
  const added=await page.evaluate(()=>LightingProjectHost.get().layout.lamps.at(-1).id);
  async function inventory(name) {
    const list=await overview(page,act);
    const frame=page.frameLocator('#panel-frame');
    const intro=await list.innerText();
    const details=frame.locator('[data-branch-lamps="'+room.branchId+'"]');
    if(!await details.isVisible()) await act(list.locator('button[data-select-part="'+room.branchId+'"]:visible').first());
    await details.waitFor();
    const rooms=details.locator('[data-room-load="'+room.id+'"]');
    await rooms.scrollIntoViewIfNeeded();
    await shot(page,name+'-配電盤');
    const panel=await rooms.locator('.b2-count').innerText();
    const dots=await rooms.locator('[data-lamp-lit]').count();
    await navigate(page,'layout',act);
    await act(layout.locator('[data-open-construction]:visible'));
    const sheet=constructionPage(page,act);
    await sheet.choose('branch',room.branchId);
    const otherOutline=await sheet.plan(room.id).locator('[data-context-lamp="'+added+'"]').count();
    await sheet.tab('lamps');
    const rows=sheet.rows(room.id,'load');
    await rows.last().scrollIntoViewIfNeeded(); await shot(page,name+'-分路施工圖');
    const branchIds=await rows.evaluateAll(ns=>ns.map(n=>n.dataset.loadRow));
    await sheet.choose('room',room.id);
    await sheet.tab('lamps');
    const last=sheet.rows(room.id,'load').and(sheet.root.locator('[data-load-row="'+added+'"]'));
    await last.scrollIntoViewIfNeeded(); await shot(page,name+'-房間施工圖');
    const roomRow=await last.innerText();
    await sheet.close();
    return {panel,dots,branchIds,roomRow,intro,otherOutline};
  }
  const before=await inventory('未接');
  const lamp=layout.locator('#plan [data-item="lamp:'+added+'"]');
  await act(lamp.locator('[data-fixture="lens"]'));
  await act(layout.locator('#direct-context').getByRole('button',{name:'改接線',exact:true}));
  const connect=layout.locator('[data-direct-source="blue"][data-direct-lamp="'+added+'"]:visible');
  await act(connect.first());
  await act(layout.locator('#direct-context').getByRole('button',{name:'完成',exact:true}));
  await page.waitForFunction(id=>LightingProjectHost.get().layout.wires.filter(w=>[w.from,w.to].some(ref=>ref.startsWith('lamp:'+id+':'))).length===2,added);
  const close=layout.locator('#layout-drawer-close:visible');
  if(await close.count()) await act(close);
  const after=await inventory('已接');
  assert.match(before.panel,/^6\s*盞$/);
  assert.equal(before.dots,6);
  assert.equal(before.branchIds.length,6);
  assert.equal(before.branchIds.includes(added),false);
  assert.equal(before.otherOutline,1,'分路平面圖應保留其他燈的淡輪廓');
  assert.match(before.roomRow,/未接線・不亮/);
  if(mobile) {
    assert.match(before.intro,/全屋\s*2\s*間.*11\s*盞燈.*已接分路\s*10\s*盞.*1\s*盞未接線/s);
    assert.match(after.intro,/全屋\s*2\s*間.*11\s*盞燈.*已接分路\s*11\s*盞/s);
  }
  assert.match(after.panel,/^7\s*盞$/);
  assert.equal(after.dots,7);
  assert.equal(after.branchIds.length,7);
  assert.ok(after.branchIds.includes(added));
  // The same visible wire can be shared by lamps on the selected IC, by a
  // direct load or by a lamp whose other pin has not been connected yet.
  let layoutModel=L.setLampCount(project.layout,9);
  const pins=(n,side)=>'lamp:'+layoutModel.lamps[n-1].id+':'+side;
  const group7=layoutModel.lamps[6].id,group8=layoutModel.lamps[7].id,group9=layoutModel.lamps[8].id;
  layoutModel=L.connect(layoutModel,'box:neutral',pins(7,'a'));
  layoutModel=L.connect(layoutModel,'box:control',pins(8,'a'));
  layoutModel=L.connect(layoutModel,pins(7,'a'),pins(8,'b'));
  layoutModel=L.connect(layoutModel,pins(1,'a'),pins(9,'b'));
  const modelRows=()=>P.panelRoomLoads(P.replaceLayout(project,layoutModel),room.branchId)[0].lamps;
  assert.ok(!modelRows().some(lamp=>lamp.id===group7),'只有共用 N 不能歸屬 IC');
  assert.ok(!modelRows().some(lamp=>lamp.id===group8),'直供燈不能歸到 IC 輸出');
  assert.equal(modelRows().find(lamp=>lamp.id===group9)?.connection,'ic-partial','透過燈腳轉接到 IC 但缺一端，仍需列出待補接線');
  layoutModel=L.connect(layoutModel,pins(1,'a'),pins(7,'b'));
  assert.equal(modelRows().find(lamp=>lamp.id===group7)?.connection,'ic','A/B 對調、N 共接、輸出跳線均能辨認');
}

function labelCollisions(svg) {
  const faults=[],labels=[...svg.querySelectorAll('[data-lamp-pins]')];
  const inside=(p,b,margin=0)=>p.x>b.left+margin && p.x<b.right-margin && p.y>b.top+margin && p.y<b.bottom-margin;
  const touches=(a,b)=>Math.min(a.right,b.right)-Math.max(a.left,b.left)>0 && Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>0;
  const names=[...svg.querySelectorAll('[data-lamp-name]')];
  const bounds=labels.concat(names).map(label=>({lamp:label.closest('[data-item]').dataset.item,box:label.getBoundingClientRect(),label:label.textContent}));
  for(let i=0;i<bounds.length;i++) for(const other of bounds.slice(i+1)) {
    const one=bounds[i];
    if(one.lamp!==other.lamp && touches(one.box,other.box)) faults.push(one.label+' 覆蓋 '+other.label);
  }
  const paths=[...svg.querySelectorAll('[data-wire-group] [data-neutral-outline], [data-wire-group] [data-wire-core]')];
  for(const label of labels.concat(names)) {
    const r=label.getBoundingClientRect(),item=label.closest('[data-item]');
    for(const path of paths) {
      const matrix=path.getScreenCTM(),length=path.getTotalLength();
      const scale=Math.hypot(matrix.a,matrix.b)||1;
      const stride=1.5/scale,ink=parseFloat(getComputedStyle(path).strokeWidth)*scale/2;
      const id=path.closest('[data-wire-group]').dataset.wireGroup;
      for(let d=0;d<length;d+=stride) {
        const point=path.getPointAtLength(d).matrixTransform(matrix);
        if(inside(point,r,-ink)) {
          faults.push(item.dataset.item+' 的「'+label.textContent+'」被線 '+id+' 穿過'); break;
        }
      }
    }
  }
  return {faults,labels:labels.length,paths:svg.querySelectorAll('[data-wire-group] [data-neutral-outline]').length};
}

async function readableLabels({file,mobile,open,act,shot}) {
  const {LightingProject:P}=loadProjectModels(file);
  const page=await open(P.toStoredProject(P.createDemoProject()),'layout');
  const frame=await navigate(page,'layout',act);
  await frame.locator('#plan [data-lamp-pins]').last().waitFor();
  await shot(page,'六燈示範布局');
  const measured=await frame.locator('#plan').evaluate(labelCollisions);
  assert.equal(measured.labels,6);
  assert.ok(measured.paths>0,'六燈示範的 N 回路應畫在布局圖上');
  assert.deepEqual(measured.faults,[],'燈具的名稱和接腳標籤必須能與其他燈及其回路分辨');
  if(!mobile) {
    // The demo has a clear lane between the two rows. Its top-centre lamp
    // should not be identified by a nameplate sitting directly below lamp 5.
    const distances=await frame.locator('#plan').evaluate(svg=>{
      function center(selector) {
        const b=svg.querySelector(selector).getBoundingClientRect();
        return {x:b.x+b.width/2,y:b.y+b.height/2};
      }
      const label=center('[data-lamp-name="g2"]');
      function distance(id) {
        const lamp=center('[data-item="lamp:'+id+'"] [data-fixture="trim"]');
        return Math.hypot(label.x-lamp.x,label.y-lamp.y);
      }
      return {owner:distance('g2'),nextRow:distance('g5')};
    });
    console.log('R9 桌面第 2 燈名牌距本燈 '+distances.owner.toFixed(1)+' px，距第 5 燈 '+distances.nextRow.toFixed(1)+' px');
    assert.ok(distances.owner<distances.nextRow,
      '六燈示範第 2 燈的名牌應就近辨識：距本燈 '+distances.owner.toFixed(1)+' px，距下排第 5 燈 '+distances.nextRow.toFixed(1)+' px');
  }
}

module.exports={labelCollisions,cases:[
  {id:'R4',title:'接線圖 L 母線顯示實際上游供電',run:supply},
  {id:'R5',title:'分路明細與施工圖只計入實際接上 IC 的燈具',run:branchMembership},
  {id:'R9',title:'六燈示範的端子文字與相鄰燈名、N 回線分開可讀',run:readableLabels}
]};
