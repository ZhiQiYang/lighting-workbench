const assert = require('node:assert/strict');

async function demo(env) {
  const page=await env.open();
  const welcome=page.locator('dialog[data-workbench-welcome-dialog][open]');
  const frame=page.frameLocator('#layout-frame');
  await frame.locator('html[data-ready="live"] #plan .layout-scene').waitFor({state:'attached'});
  await env.act(welcome.locator('[data-start-project="demo"]'));
  await welcome.waitFor({state:'hidden'});
  await frame.locator('#plan [data-item="lamp:g6"]').waitFor();
  return {page,frame};
}
const history=page=>page.evaluate(()=>LightingProjectHost.getHistory());
const project=page=>page.evaluate(()=>LightingProjectHost.get().layout);
async function chromeState(frame) {
  return frame.locator('body').evaluate(async()=>{
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const box=n=>{const r=n.getBoundingClientRect();return [r.left,r.top,r.right,r.bottom].map(Math.round);};
    const header=document.querySelector('[data-workbench-header]'),dock=document.querySelector('#switch-dock');
    const controls=[...header.querySelectorAll('[data-open-rooms],[data-history-undo],[data-history-redo],[data-open-construction],[data-workbench-file]>summary,.studio-nav>*'),
      ...dock.querySelectorAll('[data-power-switch],[data-power-stages] button')];
    const blocked=controls.filter(el=>{
      const r=el.getBoundingClientRect();
      return !r.width || !r.height || !el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
    }).map(el=>el.textContent.trim());
    return {width:innerWidth,height:innerHeight,documentY:document.scrollingElement.scrollTop,
      header:box(header),dock:box(dock),blocked};
  });
}
function checkChrome(state,original,context) {
  const evidence=context+' '+JSON.stringify(state);
  assert.equal(state.documentY,0,evidence);
  assert.equal(state.header[1],0,evidence);
  assert.ok(state.dock[3]<=state.height+1 && state.dock[1]>=state.header[3],evidence);
  assert.ok(Math.abs(state.dock[3]-original.dock[3])<=2 && Math.abs(state.dock[1]-original.dock[1])<=2,'段位列移位 '+evidence);
  if(state.width<=600)assert.ok(Math.abs(state.dock[3]-state.height)<=2,evidence);
  assert.deepEqual(state.blocked,[],evidence);
}
async function editDialog(frame,act){
  await act(frame.locator('#geometry-open'));
  const dialog=frame.locator('dialog[open]:has([data-ge-tab="room"])');
  await act(dialog.locator('[data-ge-tab="room"]'));
  return dialog;
}

async function noChange(env) {
  const {page,frame}=await demo(env),{act,shot}=env;
  const start=await history(page), original=await project(page),initial=await chromeState(frame);
  const errors=[];
  let dialog=await editDialog(frame,act);
  const apply=()=>dialog.locator('[data-ge-action="apply"]');
  const width=()=>dialog.locator('[data-ge-field="width"]');
  const changed=String(original.room.width-1), unchanged=String(original.room.width);
  if(!await apply().isDisabled())errors.push('剛開啟、沒有改動時可按套用');
  await width().fill(changed);
  assert.ok(await apply().isEnabled(),'真正修改尺寸時必須能套用');
  await width().fill(unchanged);
  if(!await apply().isDisabled())errors.push('把尺寸改回原值仍可按套用');
  await shot(page,'button');
  if(await apply().isEnabled())await act(apply());
  else await act(dialog.locator('.ge-header [data-ge-action="close"]'));
  await dialog.waitFor({state:'hidden'});
  await shot(page);
  const after=await chromeState(frame);
  try{checkChrome(after,initial,'無改動');}catch(e){errors.push(e.message);}
  assert.deepEqual(await project(page),original);
  assert.deepEqual(await history(page),start);
  if(await frame.locator('#toast.visible,[data-history-notice]:visible').count())errors.push('沒有套用差異卻顯示成功提示');
  dialog=await editDialog(frame,act);
  await width().fill(changed);await act(apply());
  await dialog.waitFor({state:'hidden'});
  await frame.locator('[data-history-notice]:visible').waitFor();
  await shot(page,'changed');
  assert.equal((await project(page)).room.width,Number(changed));
  assert.equal((await history(page)).cursor,start.cursor+1);
  try{checkChrome(await chromeState(frame),initial,'實際套用');}catch(e){errors.push(e.message);}
  assert.deepEqual(errors,[]);
}

async function selectLamp(env){
  const {page,frame}=await demo(env),{act,shot,mobile}=env;
  const before=await history(page),initial=await chromeState(frame);
  const lamp=frame.locator('#plan [data-item="lamp:g6"]');
  await act(lamp.locator('[data-fixture="trim"]'));
  const drawer=frame.locator('#layout-drawer');
  await drawer.waitFor();
  await frame.locator('#linked-selection').waitFor();
  await shot(page);
  const result=await chromeState(frame);
  const selection=await frame.locator('#linked-selection [data-linked-object]').innerText();
  assert.match(selection,/燈具\s*6/);
  assert.deepEqual(await history(page),before,'選取屬於檢視');
  if(mobile){
    const visible=await lamp.locator('[data-fixture="trim"]').evaluate(n=>{
      const r=n.getBoundingClientRect(),a=n.ownerDocument.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
      return n.closest('[data-item]').contains(a);
    });
    assert.ok(visible,'抽屜開啟時仍可以在圖面上看到選取的燈具6：'+JSON.stringify(result));
  }
  checkChrome(result,initial,'點燈選取');
  const stages=frame.locator('#switch-dock [data-power-stages]');
  const originalStage=Number(await stages.locator('[aria-pressed="true"]').getAttribute('data-stage'));
  for(let offset=1;offset<=3;offset++){
    const stage=(originalStage+offset)%3,button=stages.locator('[data-stage="'+stage+'"]');
    await act(button);
    assert.equal(await button.getAttribute('aria-pressed'),'true');
    assert.equal((await project(page)).stageIndex,stage);
  }
  checkChrome(await chromeState(frame),initial,'切換三個段位後');
  await act(frame.locator('[data-workbench-header] [data-open-construction]'));
  await page.locator('[data-construction-viewer][data-view=home]').waitFor();
}

async function deleteUndo(env){
  const {page,frame}=await demo(env),{act,shot}=env;
  const original=await project(page), start=await history(page),initial=await chromeState(frame);
  const lamp=frame.locator('#plan [data-item="lamp:g2"]');
  await act(lamp.locator('[data-fixture="trim"]'));
  await act(frame.locator('[data-direct-action="item-details"]:visible').first());
  const item=frame.locator('#component-dialog[open]');
  await act(item.locator('[data-remove-lamp-info]>summary'));
  await act(item.locator('[data-action="remove-lamp"]'));
  await lamp.waitFor({state:'detached'});
  const removed=await project(page);
  assert.equal(removed.lamps.length,original.lamps.length-1);
  assert.equal(removed.wires.length,original.wires.length-2);
  assert.equal((await history(page)).cursor,start.cursor+1);
  await act(frame.locator('[data-history-undo]'));
  await lamp.waitFor();
  const notice=frame.locator('[data-history-notice]:visible');
  await notice.waitFor();
  assert.match(await notice.innerText(),/已復原/);
  await frame.locator('#linked-selection').waitFor();
  const result=await chromeState(frame);
  await shot(page);
  assert.deepEqual(await project(page),original,'復原需還原兩條接線及燈具');
  assert.equal((await history(page)).cursor,start.cursor);
  assert.match(await frame.locator('#linked-selection [data-linked-object]').innerText(),/燈具\s*2/);
  checkChrome(result,initial,'刪燈並復原');
  await act(notice.locator('[data-history-action="redo"]'));
  await lamp.waitFor({state:'detached'});
}
module.exports={cases:[
  {id:'S4',title:'無改動不能套用，真正套用後提示不移動段位列',run:noChange},
  {id:'S5',title:'選取燈具6只調圖面，實際頁首與段位仍可操作',run:selectLamp},
  {id:'S6',title:'真實刪燈、復原與重新套用時定位列不擠動段位',run:deleteUndo}
]};
