const assert = require('node:assert/strict');
const {mkdirSync, writeFileSync, readFileSync} = require('node:fs');
const {createHash} = require('node:crypto');
const {resolve, join} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {loadProjectModels} = require('./review-model');
const {contextOptions} = require('./verify-header');
const {seedExisting} = require('./verify-review-room-journey');
const {manager} = require('./verify-review-unassigned');
const {selectRoom} = require('./existing-workbench');
const {reportChecks} = require('./suite-result');

function measure(receipt) {
  const doc = receipt.ownerDocument;
  const board = doc.querySelector('#board');
  const rect = el => {
    const {left, top, right, bottom} = el.getBoundingClientRect();
    return {left, top, right, bottom};
  };
  const inside = (p,b) => p.x >= b.left && p.x < b.right && p.y >= b.top && p.y < b.bottom;
  const viewport = rect(board.closest('.phone-circuit-scroll') || board);
  const notice = rect(receipt);
  const counts = {}, blocked = {}, controls = {};
  function sample(el, point, name) {
    const p = new DOMPoint(point.x,point.y).matrixTransform(el.getScreenCTM());
    if (!inside(p,viewport) || p.x < 0 || p.x >= innerWidth || p.y < 0 || p.y >= innerHeight) return;
    counts[name] = (counts[name] || 0) + 1;
    const top = doc.elementsFromPoint(p.x,p.y)[0];
    const hitReceipt = !!top && receipt.contains(top);
    if ((inside(p,notice) || hitReceipt) && !blocked[name]) {
      blocked[name] = {x:Math.round(p.x),y:Math.round(p.y),hitReceipt};
    }
  }
  const parts = '[data-equipment-art="wall-switch"],[data-source] circle:not([data-port-hit]),[data-controller-red-terminal],'
    + '.terminal[data-group] > rect:not(.hit-area),#controller > circle:has(+ path[data-wire-role="ic-black"]),'
    + '#controller > circle:has(+ path[data-wire-role="ic-common"])';
  for (const el of board.querySelectorAll(parts)) {
    const terminal=el.closest('.terminal[data-group]');
    const name=terminal ? terminal.dataset.group+'-'+terminal.dataset.terminal :
      el.dataset.equipmentArt || el.closest('[data-source]')?.dataset.source || el.nextElementSibling?.dataset.wireRole || 'ic-red';
    const box = el.getBBox();
    for(const x of [.12,.5,.88]) for(const y of [.12,.5,.88]) {
      const p=new DOMPoint(box.x+x*box.width,box.y+y*box.height);
      if (!el.isPointInFill || el.isPointInFill(p)) sample(el,p,name);
    }
  }
  for(const el of board.querySelectorAll('[data-input="upstreamLive"] path.wire-core,[data-input="switchedLive"] path.wire-core')) {
    const length=el.getTotalLength(), name='wire-'+el.closest('[data-input]').dataset.input;
    const ctm=el.getScreenCTM(), intervals=Math.max(1,Math.ceil(length*Math.max(Math.hypot(ctm.a,ctm.b),Math.hypot(ctm.c,ctm.d))/3));
    for(let i=0;i<=intervals;i++)sample(el,el.getPointAtLength(length*i/intervals),name);
  }
  for (const el of doc.querySelectorAll('#power-toggle,#stage-buttons [data-stage],#wiring-tools,#add-junction,#touch-wiring-mode,#fill-neutral,#organize-wires')) {
    const b=rect(el);
    if(b.right<=b.left || b.bottom<=b.top)continue;
    const x=(b.left+b.right)/2,y=(b.top+b.bottom)/2, top=doc.elementsFromPoint(x,y)[0];
    controls[el.id || 'stage-'+el.dataset.stage] = !!top && el.contains(top);
  }
  return {notice,viewport,counts,blocked,controls,text:receipt.innerText};
}

async function scenario(browser,file,project,bed,mobile,kind,out) {
  const ctx=await browser.newContext(contextOptions(mobile));
  try {
    await seedExisting(ctx,project);
    const page=await ctx.newPage(),act=control=>mobile?control.tap():control.click();
    page.setDefaultTimeout(6500);
    await page.goto(pathToFileURL(file).href+'?view=simulator',{waitUntil:'domcontentloaded'});
    const frame=page.frameLocator('#simulator-frame');
    await frame.locator('#board [data-wall-switch]').waitFor();
    const notes=frame.locator('[data-history-notice]');
    let note;
    const surface=frame.locator(mobile?'.phone-circuit-scroll':'#board');
    const original=await surface.boundingBox();
    if(kind!=='edit') {
      await selectRoom(await manager(page,act),bed,act);
      note=notes.filter({hasText:/已切換到\s*[「『]?臥室/});
      assert.equal(await page.evaluate(()=>LightingProjectHost.get().activeRoomId),bed);
    } else {
      await act(frame.locator('#fill-neutral'));
      await act(frame.locator('#neutral-apply'));
      assert.ok(await page.evaluate(()=>LightingProjectHost.get().layout.wires.some(w=>
        [w.from,w.to].includes('lamp:g2:b') && [w.from,w.to].includes('box:neutral'))));
      note=notes.filter({hasText:/補接/});
      await note.locator('[data-history-action=undo]').waitFor();
    }
    await note.waitFor();
    await note.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
    const data=await note.evaluate(measure);
    data.originalSurface=original;
    if(!mobile && kind==='room') {
      const face=frame.locator('#board [data-equipment-art="wall-switch"]');
      const scale=()=>face.evaluate(el=>Math.hypot(el.getScreenCTM().a,el.getScreenCTM().b));
      const originalScale=await scale();
      await act(frame.locator('#circuit-zoom-in'));
      assert.equal(await frame.locator('#circuit-zoom-value').innerText(),'110%');
      const zoomScale=await scale();
      assert.ok(Math.abs(zoomScale/originalScale-1.1)<.01,'真的放大圖面');
      data.zoom110=await note.evaluate(measure);
      data.zoom110.scaleRatio=zoomScale/originalScale;
      assert.deepEqual(data.zoom110.blocked,{},'放大後收據覆蓋圖面 '+JSON.stringify(data.zoom110.blocked));
      await act(frame.locator('#circuit-fit-view'));
      assert.equal(await frame.locator('#circuit-zoom-value').innerText(),'100%');
      assert.ok(Math.abs((await scale())/originalScale-1)<.01);
      assert.deepEqual((await note.evaluate(measure)).blocked,{});
    }
    const name=(mobile?'mobile-':'desktop-')+kind;
    if(out)await page.screenshot({path:join(out,name+'.png')});
    // Exercise the real controls while the same receipt is present.
    if(kind==='edit') {
      await act(note.locator('[data-history-action=undo]'));
      assert.equal(await page.evaluate(()=>LightingProjectHost.get().layout.wires.some(w=>[w.from,w.to].includes('lamp:g2:b'))),false);
    } else if (kind==='issue') {
      const banner=frame.locator('#wiring-issues'),list=frame.locator('#wiring-issues-dialog');
      assert.match(await banner.innerText(),/檢查|問題|缺 B 端/);
      await act(banner);
      await act(list.locator('li:has([data-repair-issue="g2"])').getByRole('button',{name:'定位'}));
      data.locatedLamp=await frame.locator('#lamp-inline-tools').getAttribute('data-lamp-id');
      assert.equal(data.locatedLamp,'g2');
    } else {
      const before=await page.evaluate(()=>LightingProjectHost.get().layout.powerOn);
      await act(frame.locator('#power-toggle'));
      assert.equal(await page.evaluate(()=>LightingProjectHost.get().layout.powerOn),!before);
      await act(note.getByRole('button',{name:'關閉操作提示'}));
      await note.waitFor({state:'hidden'});
      await surface.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
      const restored=await surface.boundingBox();
      data.restoredSurface=restored;
      for(const key of ['y','height'])assert.ok(Math.abs(restored[key]-original[key])<=1,'關閉後圖面未回復 '+JSON.stringify({original,restored}));
    }
    if(out)writeFileSync(join(out,name+'.json'),JSON.stringify(data,null,2));
    for(const key of ['wall-switch','live','switchedLive','wire-upstreamLive','wire-switchedLive']) {
      assert.ok(data.counts[key]>0,key+' 必須在圖中可見 '+JSON.stringify(data));
    }
    assert.ok(data.controls['power-toggle'] && Object.keys(data.controls).some(id=>id.startsWith('stage-')),'段位操作缺失');
    assert.ok(Object.values(data.controls).every(Boolean),'工具或段位被遮住 '+JSON.stringify(data.controls));
    assert.deepEqual(data.blocked,{},'提示擋住實際開關、端子或電源輸入線 '+JSON.stringify(data.blocked));
  } finally {await ctx.close();}
}

async function run(file,out) {
  const {LightingProject:P,LayoutModel:L}=loadProjectModels(file),p=P.createDemoProject();
  const bed=p.rooms.find(room=>room.name==='臥室').id;
  let fault=P.switchRoom(p,bed);
  const wire=fault.layout.wires.find(w=>[w.from,w.to].includes('lamp:g2:b'));
  fault=P.replaceLayout(fault,L.disconnect(fault.layout,wire.id));
  const cases={room:P.toStoredProject(p),edit:P.toStoredProject(fault),issue:P.toStoredProject(P.switchRoom(fault,p.activeRoomId))},results=[];
  if(out) {
    mkdirSync(out,{recursive:true});
    writeFileSync(join(out,'source.json'),JSON.stringify({file,appSha256:createHash('sha256').update(readFileSync(file)).digest('hex')}));
  }
  const browser=await chromium.launch();
  try {
    for(const mobile of [true,false])for(const [kind,data] of Object.entries(cases)) {
      const name=(mobile?'390觸控':'1440桌面')+' '+({room:'切房後牆壁開關、端子與關閉還原',edit:'補接 N 與復原',issue:'切房後仍可定位缺線的第二盞'}[kind]);
      try {await scenario(browser,file,data,bed,mobile,kind,out);results.push(true);console.log('PASS 8.16r',name);}
      catch(error){results.push(false);console.error('FAIL 8.16r',name,error.message);}
    }
  } finally {await browser.close();}
  return reportChecks(results);
}
if(require.main===module)run(resolve(process.argv[2]),process.argv[3]).then(code=>{process.exitCode=code;})
  .catch(error=>{console.error(error);process.exitCode=1;});
