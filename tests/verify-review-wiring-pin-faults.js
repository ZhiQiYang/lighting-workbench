const assert = require('node:assert/strict');
const {mkdirSync} = require('node:fs');
const {resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {loadProjectModels} = require('./review-model');
const {contextOptions} = require('./verify-header');
const {seedExisting} = require('./verify-review-room-journey');
const {reportChecks} = require('./suite-result');

const scenarios = [
  {key:'live',id:'g5',pin:'b',source:'box:live',fault:/B 端接到火線 L/,fix:true},
  {key:'neutral',id:'g3',pin:'a',source:'box:neutral',fault:/A 端接到中性線 N/},
  {key:'output',id:'g1',pin:'b',source:'ic:blue',fault:/B 端接到.*藍.*輸出/,fix:true},
  {key:'missing',id:'g3',pin:'a',source:null,fault:/缺 A 端/},
  {key:'daisy',id:'g5',pin:'b',source:'junction:j1',fault:/B 端接到火線 L/,fix:true},
  {key:'reversed-live',id:'g5',pin:'a',source:'box:live',fault:/A 端接到火線 L/,fix:true},
  {key:'reversed-splice',id:'g5',pin:'a',source:'junction:j1',fault:/A 端接到火線 L/,fix:true},
  {key:'reversed-multiple',id:'g5',pin:'a',source:'junction:j1',fault:/A 端接到火線 L/},
  {key:'reversed-stale',id:'g5',pin:'a',source:'box:live',fault:/A 端接到火線 L/,fix:true},
  {key:'reversed-missing',id:'g5',pin:'a',source:null,fault:/缺 A 端/,fix:true},
  {key:'stale',id:'g5',pin:'b',source:'box:live',fault:/B 端接到火線 L/,fix:true},
  {key:'valid'}
];
function seed(models,test) {
  const {LayoutModel:L,LightingProject:P}=models;
  let state=L.defaultState();
  state.box.hasLive=true;
  const add=(a,b)=>{state=L.connect(state,a,b)};
  add('box:control','ic:red'); add('box:neutral','ic:neutral');
  if(test.source==='junction:j1') {
    state=L.addJunction(state,{x:1,y:1},'燈槽分線點');
    add('box:live','junction:j1');
    if(test.key==='reversed-multiple') {
      state=L.addJunction(state,{x:2,y:2},'未標示的引線');
      add('lamp:g5:a','junction:j2');
    }
  }
  for(let i=1;i<=6;i++) {
    const id='g'+i, output='ic:'+['white','blue','yellow'][(i-1)%3];
    let a=output,b='box:neutral';
    if(test.key==='valid') {
      if(i===3) [a,b]=[b,a]; // An AC load can use either terminal as the return.
      if(i===4) a='box:control';
      if(i===6) a='lamp:g3:b';
    }
    if(test.key==='daisy' && i===5) a='lamp:g2:a';
    if(test.key.startsWith('reversed-') && i===5) b=output;
    if(id===test.id) {
      if(test.pin==='a') a=test.source;
      else b=test.source;
    }
    if(a) add(a,'lamp:'+id+':a');
    if(b) add(b,'lamp:'+id+':b');
  }
  if(test.fix && test.source) {
    const wire=state.wires.find(w=>w.to==='lamp:'+test.id+':'+test.pin);
    state=L.setWireBends(state,wire.id,[{x:1,y:1}]);
  }
  if(test.key==='valid') state=L.setLamp(state,'g4',{quantity:3});
  const p=P.fromLayout(state);
  return structuredClone(P.toStoredProject(P.assignRoomBranch(p,p.activeRoomId,'d2')));
}
const snapshot=page=>page.evaluate(()=>({
  wires:LightingProjectHost.get().layout.wires,
  history:LightingProjectHost.getHistory().cursor
}));
function verifyModel(models) {
  const {LightingProject:P,LayoutModel:L}=models;
  const project=seed(models,scenarios[0]), original=JSON.stringify(project.layout.wires);
  const stages=P.stageSummaryGraph(project), physical=P.stageSummaryLayout(project);
  for(let i=0;i<3;i++){
    const active=i===0;
    for(const [id,whenActive] of [['g2',true],['g5',false]]) {
      const expected=active?whenActive:null;
      assert.equal(physical[i].lamps.find(l=>l.id===id).isOn,expected,'實體燈 '+id+' 段位 '+(i+1));
      assert.equal(stages[i].groups.find(l=>l.id===id).isOn,expected,'接線投影 '+id+' 段位 '+(i+1));
      if(!active)assert.equal(stages[i].groups.find(l=>l.id===id).voltageAcross,null,'回送路徑的電壓保持未知');
    }
  }
  const bad=stages[0].groups.find(l=>l.id==='g5');
  assert.notEqual(bad.wiringStatus,'valid','有確切的兩端等電位仍是錯接');
  assert.equal(bad.voltageAcross,0);
  assert.equal(stages[0].litGroupCount,3);
  const crossed=seed(models,scenarios.find(s=>s.key==='output'));
  assert.equal(P.evaluateLayout(crossed,0,true).lamps.find(l=>l.id==='g1').isOn,null,'跨不同輸出維持未判定');
  const unknown=L.disconnect(project.layout,project.layout.wires.find(w=>w.to==='ic:neutral').id);
  assert.notEqual(L.evaluate(unknown).lamps.find(l=>l.id==='g2').isOn,true,'IC 無確定供電不能報亮');
  const short=L.connect(project.layout,'ic:blue','box:neutral');
  assert.equal(L.evaluate(short).lamps.find(l=>l.id==='g2').status,'fault','真短路優先');
  assert.equal(JSON.stringify(project.layout.wires),original,'切換檢視與判定不改導線');
}
async function verify(browser,file,models,mobile,test,out) {
  const ctx=await browser.newContext(contextOptions(mobile));
  try {
    await seedExisting(ctx,seed(models,test));
    const page=await ctx.newPage(), url=pathToFileURL(file);
    url.searchParams.set('view','simulator');
    await page.goto(url.href,{waitUntil:'domcontentloaded'});
    const f=page.frameLocator('#simulator-frame'),drawer=f.locator('#lamp-inline-tools');
    await f.locator('#board [data-edit-lamp="g1"]').first().waitFor();
    const act=locator=>mobile?locator.tap():locator.click();
    const shot=async stage=>{
      if(out){mkdirSync(out,{recursive:true}); await page.screenshot({path:resolve(out,(mobile?'mobile':'desktop')+'-'+test.key+'-'+stage+'.png')});}
    };
    const trigger=f.locator('#wiring-issues'), list=f.locator('#wiring-issue-list');
    if(!test.id){
      assert.ok(await trigger.isHidden(),'正確換向 AC、直接供電與跨燈跳接均可用');
      await act(f.locator('#board [data-edit-lamp="g4"]').first());
      assert.match(await drawer.locator('#lamp-drawer-branch').innerText(),/這顆 IC 的 5 盞燈.*另 3 盞未接到此 IC/);
      return;
    }
    const initial=await snapshot(page);
    await shot('banner'); await act(trigger); await shot('list');
    const ids=await list.locator('[data-locate-issue]').evaluateAll(nodes=>nodes.map(n=>n.dataset.locateIssue));
    const listRepair=list.locator('[data-repair-issue="'+test.id+'"]');
    const offeredInList=await listRepair.count();
    await act(list.locator('[data-locate-issue="'+test.id+'"]')); await drawer.waitFor();
    await drawer.evaluate(node=>Promise.all(node.getAnimations().map(animation=>animation.finished)));
    await shot('drawer');
    assert.deepEqual(ids,[test.id],'只將自己缺腳／接錯腳的燈列入清單');
    assert.match(await drawer.locator('#lamp-drawer-status').innerText(),test.fault);
    assert.equal(await drawer.locator('#lamp-drawer-terminals [data-pin-issue]').count(),1);
    assert.equal(await drawer.locator('#lamp-drawer-terminals [data-pin-issue]').getAttribute('data-pin-issue'),test.pin);
    const fix=drawer.locator('#lamp-repair-b'),pin=test.pin.toUpperCase();
    assert.equal(await fix.isVisible(),Boolean(test.fix),pin+' 端能唯一修正才顯示按鈕');
    assert.equal(offeredInList,Number(Boolean(test.fix)));
    if(!test.fix) return;
    assert.match(await fix.innerText(),new RegExp(pin+' 端.*N'));
    assert.match(await listRepair.getAttribute('aria-label'),new RegExp(pin+' 端.*N'));
    if(test.key==='live') {
      assert.match(await f.locator('#lamp-count').textContent(),/3／6 組亮.*1 組需檢查/);
      assert.ok(await f.locator('#board [data-edit-lamp="g2"]').first().evaluate(node=>node.classList.contains('lit')),'同線的正常燈在藍線已知輸出段照常點亮');
      assert.match(await drawer.innerText(),/燈具 2.*接法正確/);
      assert.deepEqual(await drawer.locator('#lamp-drawer-stages strong').allTextContents(),['不亮（兩端同電位）','無法判定','無法判定']);
      assert.match(await drawer.locator('#lamp-stage-uncertainty').textContent(),/第 2、3 段.*回送.*電位與亮滅無法判定/);
      const body=drawer.locator('.lamp-drawer-body');
      if(mobile) {
        const box=await body.boundingBox(),finger=await ctx.newCDPSession(page);
        const x=Math.round(box.x+box.width/2),start=Math.round(box.y+box.height*.86);
        try{
          for(let i=0;i<3;i++){
            await finger.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y:start}]});
            for(let j=1;j<=6;j++)await finger.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:Math.round(start-box.height*.72*j/6)}]});
            await finger.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
          }
        }finally{await finger.detach();}
      }else{await body.hover();await page.mouse.wheel(0,700);}
      await page.waitForFunction(()=>{
        const doc=document.querySelector('#simulator-frame').contentDocument;
        const body=doc.querySelector('.lamp-drawer-body').getBoundingClientRect();
        const note=doc.querySelector('#lamp-stage-uncertainty').getBoundingClientRect();
        return note.top>=body.top-1 && note.bottom<=body.bottom+1;
      },undefined,{timeout:3500});
      await shot('stage-note');
      await act(drawer.locator('#lamp-inline-dismiss'));
      await act(f.locator('#board [data-edit-lamp="g2"]').first());
      assert.match(await drawer.locator('#lamp-drawer-status').innerText(),/接法正確/);
      assert.match(await drawer.innerText(),/燈具 5.*接錯腳/);
      await shot('neighbor');
      await act(drawer.locator('#lamp-inline-dismiss'));await act(trigger);await act(listRepair);
    } else if(test.key==='reversed-splice') {
      await act(drawer.locator('#lamp-inline-dismiss'));await act(trigger);await act(listRepair);
    } else if(test.key.endsWith('stale')) {
      const port='lamp:'+test.id+':'+test.pin;
      await fix.evaluate((button,port)=>{
        button.addEventListener('click',()=>{
          const w=parent, writer=w.LightingProject.open({isHost:true,storage:w.localStorage,environment:{}});
          try {writer.edit({view:'layout',label:'另一頁改成黃輸出'},p=>{
            const previous=p.layout.wires.find(w=>[w.from,w.to].includes(port));
            return w.LightingProject.editLampBranch(p,port,'ic:yellow',previous);
          });}finally{writer.destroy?.();}
        },{capture:true,once:true});
      },port);
      await act(fix);
      const stored=await page.evaluate(()=>JSON.parse(localStorage.getItem(LightingProject.STORAGE)).layout.wires);
      assert.ok(stored.some(w=>[w.from,w.to].includes(port)&&[w.from,w.to].includes('ic:yellow')),'舊 L 錯接修正不可覆寫新提交的黃線');
      return;
    } else await act(fix);
    const after=await snapshot(page),port='lamp:'+test.id+':'+test.pin;
    if(test.source){
      const expected=initial.wires.map(w=>w.to===port?{...w,from:'box:neutral'}:w.from===port?{...w,to:'box:neutral'}:w);
      assert.deepEqual(after.wires,expected,'只改實際錯誤的支線並保留 ID、路徑與所有其他導線');
    }else{
      const added=after.wires.filter(w=>[w.from,w.to].includes(port));
      assert.equal(added.length,1);
      assert.ok([added[0].from,added[0].to].includes('box:neutral'));
      assert.deepEqual(after.wires.filter(w=>w.id!==added[0].id),initial.wires);
    }
    const entry=await page.evaluate(()=>{const h=LightingProjectHost.getHistory();return h.entries[h.cursor-1]});
    assert.match(entry.label,new RegExp(pin+' 端.*N'));
    assert.equal(after.history,initial.history+1);
    await shot('fixed');
    assert.equal(await list.locator('[data-locate-issue]').count(),0);
    await act(f.locator('[data-history-undo]'));assert.deepEqual(await snapshot(page),initial);
    await shot('undo');
    await act(f.locator('[data-history-redo]'));assert.deepEqual(await snapshot(page),after);
  } finally {await ctx.close();}
}
async function run(input,out,selected){
  const file=resolve(input),models=loadProjectModels(file),checks=[];
  try{verifyModel(models);console.log('PASS 8.13 A8 四頁共用三段燈況與確定電位差');checks.push(true);}
  catch(e){console.error('FAIL 8.13 A8 四頁共用三段燈況與確定電位差',e.stack);checks.push(false);}
  if(out==='--model')return reportChecks(checks);
  const browser=await chromium.launch();
  try {
    const cases=selected?scenarios.filter(test=>test.key.startsWith(selected)):scenarios;
    if(!cases.length)throw Error('未知的錯接案例 '+selected);
    for(const mobile of [true,false])for(const test of cases){
      const label='8.13 A8 '+(mobile?'手機 ':'桌面 ')+test.key;
      try {await verify(browser,file,models,mobile,test,out);console.log('PASS',label);checks.push(true);}
      catch(e){console.error('FAIL',label,e.stack);checks.push(false);}
    }
  } finally {await browser.close();}
  return reportChecks(checks);
}
if(require.main===module)run(process.argv[2],process.argv[3],process.argv[4]).then(code=>{process.exitCode=code}).catch(e=>{console.error(e);process.exitCode=1;});
