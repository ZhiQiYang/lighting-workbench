const {swipeToRest}=require('./touch-scroll');
const {activateVisible}=require('./visible-control-input');
const assert = require('node:assert/strict');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {loadProjectModels} = require('./review-model');
const {contextOptions} = require('./verify-header');
const {seedExisting} = require('./verify-review-room-journey');
const {reportChecks} = require('./suite-result');

function measureShell() {
  const bounds = selector => document.querySelector(selector)?.getBoundingClientRect().toJSON();
  const rail = document.querySelector('.circuit-tool-rail');
  const scroller=document.querySelector('.phone-circuit-scroll') || document.getElementById('board-shell');
  return {
    header: bounds('[data-workbench-header]'), settings: bounds('.circuit-floating-config'),
    rail: bounds('.circuit-tool-rail'), stages: bounds('#switch-dock'),
    tools: [...rail.querySelectorAll('button')].filter(el=>el.checkVisibility() && el.getBoundingClientRect().width)
      .map(el=>({id:el.id,w:el.getBoundingClientRect().width,h:el.getBoundingClientRect().height})),
    tabs: [...document.querySelectorAll('[data-workbench-header] .studio-nav :is(a,[aria-current])')]
      .filter(el=>el.checkVisibility()).map(el=>el.textContent.trim()),
    overflow: document.documentElement.scrollWidth - innerWidth,
    canvasOverflow: scroller.scrollWidth-scroller.clientWidth,
  };
}

// Include the display transform of each SVG text node. A CSS font of 12px
// inside a drawing scaled to 60% paints only 7.2px on the screen.
function measureTextAndControls() {
  const modal=document.querySelector('dialog:modal');
  const root=modal || document.body;
  const text=[],controls=[];let textCount=0;
  for (const el of root.querySelectorAll('*')) {
    if(el.closest('defs,.sr-only,[hidden],.visually-hidden') ||
        !el.checkVisibility({opacityProperty:true,visibilityProperty:true})) continue;
    const r=el.getBoundingClientRect();
    if(r.width<=1 || r.height<=1 || r.bottom<=0 || r.top>=innerHeight || r.right<=0 || r.left>=innerWidth) continue;
    const style=getComputedStyle(el);
    if(style.clipPath==='inset(50%)') continue;
    const value=[...el.childNodes].filter(n=>{
      if(n.nodeType!==Node.TEXT_NODE || !n.textContent.trim())return false;
      if(el.ownerSVGElement)return true;
      const range=document.createRange();range.selectNodeContents(n);
      return [...range.getClientRects()].some(rect=>rect.width>0 && rect.height>0);
    }).map(n=>n.textContent.trim()).join('');
    if(value && (!el.ownerSVGElement || el.matches('text,tspan'))) {
      const matrix = el.ownerSVGElement ? el.getScreenCTM() : null;
      const size=parseFloat(style.fontSize)*(matrix ? Math.hypot(matrix.c,matrix.d) : 1);
      textCount++;
      if(size+0.01<12) text.push(value.slice(0,22)+' '+size.toFixed(2)+'px');
    }
    if(el.matches('button,summary,a[href],[role="button"]') && !(el instanceof SVGElement) &&
        el.closest('dialog:modal,[data-workbench-header],.circuit-floating-config,.circuit-tool-rail,#switch-dock,.circuit-inspector,#lamp-inline-tools,#touch-wire-notice') &&
        (r.width+.01<44 || r.height+.01<44)) {
      controls.push((el.id||el.getAttribute('aria-label')||el.textContent.trim()).slice(0,32)+' '+r.width.toFixed(1)+'×'+r.height.toFixed(1));
    }
  }
  return {text,controls,textCount};
}

function fixtures(file) {
  const {LightingProject:P,LayoutModel:L}=loadProjectModels(file);
  const demo=P.createDemoProject(), circuit=demo.layout;
  let wrong=circuit;
  for(const wire of wrong.wires.filter(w=>[w.from,w.to].includes('lamp:g5:b'))) wrong=L.disconnect(wrong,wire.id);
  wrong=L.connect({...wrong,box:{...wrong.box,hasLive:true}},'box:live','lamp:g5:b');
  return [
    ['六盞示範',demo],['燈5錯接',P.replaceLayout(demo,wrong)],
    ['二十四盞',P.replaceLayout(demo,L.resizeLampCount(circuit,24).state)],
  ].map(([name,project])=>[name,P.toStoredProject(project)]);
}

async function verifyScrollHint(page,f) {
  const area=f.locator('.phone-circuit-scroll'),hint=f.locator('#phone-scroll-hint');
  const faults=[];
  assert.equal(await hint.count(),1,'二十四盞的真實接線圖缺少底緣剩餘燈數提示');
  const stats=()=>area.evaluate(scroller=>{
    const clip=scroller.getBoundingClientRect(), labels=new Map();
    for(const card of scroller.querySelectorAll('#board [data-edit-lamp]'))labels.set(card.dataset.editLamp,card.getBoundingClientRect().top);
    return {remaining:[...labels.values()].filter(top=>top>=clip.bottom-.1).length,total:labels.size,
      room:scroller.scrollHeight-scroller.clientHeight-scroller.scrollTop,clip:clip.toJSON()};
  });
  const start=await stats();assert.equal(start.total,24);
  assert.ok(start.remaining>0 && start.remaining<24 && start.room>0,JSON.stringify(start));
  assert.equal(await hint.isVisible(),true);
  const text=await hint.innerText(), match=text.match(/還有\s*(\d+)\s*盞/);
  assert.equal(Number(match?.[1]),start.remaining,'底緣顯示「'+text+'」，實際尚未出現 '+start.remaining+' 盞');
  const r=await hint.evaluate(el=>el.getBoundingClientRect().toJSON());
  if(Math.abs(r.bottom-start.clip.bottom)>3)
    faults.push('提示底緣 '+r.bottom+'，圖面底緣 '+start.clip.bottom+'，提示高度 '+r.height);
  assert.equal(await hint.evaluate(el=>getComputedStyle(el).pointerEvents),'none');
  const lamp=f.locator('#board [data-edit-lamp="g4"]').first();
  await lamp.tap();
  const drawer=f.locator('#lamp-inline-tools:visible');await drawer.waitFor();
  if(await hint.isVisible()){
    const h=await hint.boundingBox(),d=await drawer.boundingBox(),l=await lamp.boundingBox();
    const touches=box=>Math.min(h.x+h.width,box.x+box.width)>Math.max(h.x,box.x) &&
      Math.min(h.y+h.height,box.y+box.height)>Math.max(h.y,box.y);
    if(touches(d) || touches(l))faults.push('提示蓋住查看抽屜或選取的燈');
  }
  await drawer.locator('#lamp-inline-dismiss').tap();
  const session=await page.context().newCDPSession(page);
  try {
    const {clip}=await stats(),x=clip.left+20,bottom=clip.bottom-36,top=clip.top+32;
    for(let swipe=0;swipe<15 && (await stats()).room>1;swipe++){
      await swipeToRest(area,session,{x,from:bottom,to:top,steps:8});
    }
  } finally {await session.detach();}
  const end=await stats();assert.ok(end.room<=1 && end.remaining===0,'原生觸控應能捲到底，'+JSON.stringify(end));
  await hint.waitFor({state:'hidden'});
  console.log('24盞首屏尚有 '+start.remaining+' 盞，提示底緣 '+r.bottom.toFixed(1)+
    ' px／圖面底緣 '+start.clip.bottom.toFixed(1)+' px，觸控到底後 '+end.remaining+' 盞且提示已隱藏');
  assert.deepEqual(faults,[]);
}

async function verifyProjectScrollReset(page, frame, project) {
  const scroller = frame.locator('.phone-circuit-scroll');
  assert.ok(await scroller.evaluate(el => el.scrollTop > el.clientHeight), '切換專案前須在長圖下方');
  const tap = control => activateVisible(control,true);
  const layout = page.locator('#layout-frame:visible').contentFrame();
  // The layout is created on this first visit. Its file controls are usable
  // once the interactive editor has booted; a lamp in the static preview
  // can be painted before the import listeners exist.
  const menu = layout.locator('html[data-ready="live"] #file-menu');
  const file = menu.locator('#import-json');
  const tab = frame.locator('#open-layout');
  // Observe the real gesture and route without providing either of them.
  const input=await tab.evaluateHandle(link=>{
    const touches=[],routes=[],host=window.parent,show=host.LightingProjectShow;
    function observe(event) {
      if(event.isTrusted && event.pointerType==='touch')touches.push(event.type);
    }
    link.addEventListener('pointerdown',observe);link.addEventListener('pointerup',observe);
    host.LightingProjectShow=function(view,...args) {routes.push(view);return show.call(this,view,...args);};
    return {touches,routes,dispose(){
      host.LightingProjectShow=show;
      link.removeEventListener('pointerdown',observe);link.removeEventListener('pointerup',observe);
    }};
  });
  let open;
  try {
    await tap(tab);
    open=await menu.evaluate(el=>el.open);
    assert.deepEqual(await input.evaluate(({touches,routes})=>({touches,routes})),
      {touches:['pointerdown','pointerup'],routes:['layout']},'一次實體觸控應恰好導覽一次');
  } finally {
    await input.evaluate(observer=>observer.dispose());
    await input.dispose();
  }
  if (!open) await tap(menu.locator(':scope > summary'));
  const replacement = structuredClone(project);
  replacement.id = 'mobile-scroll-imported-project';
  replacement.layout.lamps[0].name = '新案第一盞';
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), tap(file)]);
  await chooser.setFiles({name:'另一個案場.json', mimeType:'application/json', buffer:Buffer.from(JSON.stringify(replacement))});
  const review = layout.locator('.project-import-dialog[open]');
  await tap(review.locator('[data-import-action="confirm"]'));
  await review.waitFor({state:'hidden'});
  await page.waitForFunction(id => window.LightingProjectHost.get().id === id, replacement.id);
  await tap(layout.locator('#circuit-link'));
  const returned = page.locator('#simulator-frame:visible').contentFrame();
  const first = returned.locator('#board [data-edit-lamp="g1"][aria-label*="新案第一盞"]').first();
  await first.waitFor({state:'visible'});
  await page.waitForFunction(() => {
    const area = document.getElementById('simulator-frame').contentDocument.querySelector('.phone-circuit-scroll');
    return area?.clientHeight > 0 && area.scrollHeight > area.clientHeight && area.scrollTop < 1;
  }, null, {timeout:5000});
}

async function run(file,onlyScroll=false) {
  const browser=await chromium.launch(), checks=[];
  async function check(name,fn) {
    try { await fn();checks.push(true);console.log('PASS 8.12 shell '+name); }
    catch(e) { checks.push(false);console.error('FAIL 8.12 shell '+name+' → '+e.message); }
  }
  try {
    for(const [name,project] of fixtures(file)) {
      if(onlyScroll && name!=='二十四盞')continue;
      const context=await browser.newContext(contextOptions(true));
      context.setDefaultTimeout(6000);
      context.setDefaultNavigationTimeout(30000);
      try {
        await seedExisting(context,project);
        const page=await context.newPage();
        const url=pathToFileURL(path.resolve(file));url.searchParams.set('view','simulator');
        await page.goto(url.href,{waitUntil:'domcontentloaded'});
        const f=page.frameLocator('#simulator-frame');
        const board=f.locator('#board');
        await board.locator('[data-edit-lamp]').first().waitFor();
        const body=f.locator('body'), model=f.locator('.circuit-floating-config');
        const longPlanHint=async()=>{
          await check('24盞實際剩餘提示、抽屜避讓與手指捲到底',()=>verifyScrollHint(page,f));
          await check('在布局匯入另一個專案，返回時從新案圖面頂端開始',()=>verifyProjectScrollReset(page,f,project));
        };
        if(onlyScroll){await longPlanHint();continue;}
        const geometry=await body.evaluate(measureShell);
        const sw=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth}));
        await check(name+' 390×844 無頁面／圖面橫捲',()=>{
          assert.equal(sw.width,390);assert.ok(sw.scroll<=390);
          assert.ok(geometry.overflow<=0 && geometry.canvasOverflow<=0,JSON.stringify(geometry));
        });
        const typography=async scope=>{
          const metrics=await body.evaluate(measureTextAndControls);
          await check(name+' '+scope+' 真實字級最少12px',()=>{
            assert.ok(metrics.textCount>0,'當前狀態沒有量到可見文字');assert.deepEqual(metrics.text,[]);
          });
          await check(name+' '+scope+' 觸控尺寸最少44×44',()=>assert.deepEqual(metrics.controls,[]));
        };
        await typography('首屏');
        if(name==='燈5錯接')await check('問題橫幅在設定列和工具列之間，查看後可定位到真燈',async()=>{
          const issue=f.locator('#wiring-issues:visible');
          assert.equal(await issue.count(),1,'錯接案首屏應提供查看問題入口');
          const copy=await issue.innerText();
          assert.match(copy,/燈/);assert.match(copy,/查看/);
          const bounds=await issue.boundingBox();
          assert.ok(bounds.height>=50 && bounds.height<=56 && bounds.width>=370 &&
            bounds.y>=geometry.settings.bottom-1 && bounds.y+bounds.height<=geometry.rail.y+1,
            JSON.stringify({issue:bounds,settings:geometry.settings,tools:geometry.rail}));
          await issue.tap();
          const list=f.locator('#wiring-issues-dialog[open]');
          const locate=list.locator('[data-locate-issue]').first();
          await locate.waitFor();
          const id=await locate.getAttribute('data-locate-issue');
          const lamp=await page.evaluate(id=>LightingProjectHost.get().layout.lamps.find(lamp=>lamp.id===id)?.name,id);
          assert.ok(lamp,'問題清單須指向該專案現有燈');
          await locate.tap();
          const drawer=f.locator('#lamp-inline-tools:visible');await drawer.waitFor();
          try {
            assert.ok((await drawer.innerText()).includes(lamp),'定位後顯示燈名 '+lamp);
            assert.equal(await issue.count(),0,'查看問題燈時橫幅應收起');
          }
          finally {await drawer.locator('#lamp-inline-dismiss').tap();}
          await issue.waitFor();
          await f.locator('#touch-wiring-mode').tap();
          try {assert.equal(await issue.count(),0,'接線模式應將空間留給接腳');}
          finally {await f.locator('#touch-wire-done').tap();}
          await issue.waitFor();
        });
        await check(name+' 點燈查看時段位列留在原位',async()=>{
          const drawer=f.locator('#lamp-inline-tools');
          await board.locator('[data-edit-lamp="g4"]').first().tap();
          try {
            await drawer.waitFor();
            await typography('查看抽屜');
            const stages=await f.locator('#switch-dock').boundingBox();
            assert.ok(stages,'打開抽屜後原段位列失去尺寸或被移除');
            assert.ok(Math.abs(stages.x-geometry.stages.x)<=1 && Math.abs(stages.width-geometry.stages.width)<=1 &&
              Math.abs(stages.y-geometry.stages.y)<=1,JSON.stringify({before:geometry.stages,after:stages}));
          } finally {if(await drawer.isVisible())await drawer.locator('#lamp-inline-dismiss').tap();}
        });
        if(name==='二十四盞') {
          await page.reload({waitUntil:'domcontentloaded'});
          await board.locator('[data-edit-lamp]').first().waitFor();
          await longPlanHint();
        }
        if(name!=='六盞示範') continue;
        await check('兩列共用頁首、設定列52、工具列56、底部段位列約116',async()=>{
          const {header,settings,rail,stages}=geometry;
          assert.ok(Math.abs(header.height-112)<=3 && Math.abs(settings.height-52)<=6 &&
            Math.abs(rail.height-56)<=4 && Math.abs(stages.height-116)<=8,JSON.stringify({header,settings,rail,stages}));
          assert.ok(settings.x<=10 && settings.right>=380 && rail.x<=10 && rail.right>=380,'設定列及工具列須橫跨手機');
          assert.ok(settings.y>=header.bottom-1 && rail.y>=settings.bottom-1 && Math.abs(stages.bottom-844)<=2);
          assert.deepEqual(geometry.tabs,['燈具布局','接線圖','房間建模','配電盤']);
          const summary=model.locator(':scope > summary');
          assert.match(await summary.innerText(),/WS-5003\s*C\s*型/);
          assert.match(await model.innerText(),/6\s*組/);
          assert.equal(await model.locator('[data-open-rooms]:visible,#fewer-groups:visible,#more-groups:visible').count(),0);
        });
        await check('五顆可觸控主工具按目標稿排列',()=>{
          assert.deepEqual(geometry.tools.map(t=>t.id),['touch-wiring-mode','add-junction','fill-neutral','organize-wires','wiring-tools']);
          assert.ok(geometry.tools.every(t=>t.w>=44 && t.h>=48),JSON.stringify(geometry.tools));
        });
        const close=async()=>{ await page.keyboard.press('Escape'); };
        const tap=async selector=>{ const el=f.locator(selector+':visible').first();assert.equal(await el.count(),1,'畫面找不到 '+selector);await el.tap(); };
        await check('段位與牆壁開關在首屏能用手指直接操作',async()=>{
          const wires=()=>page.evaluate(()=>JSON.stringify(LightingProjectHost.get().layout.wires));
          const before=await wires();
          await tap('#stage-buttons [data-stage="1"]');
          assert.equal(await f.locator('#stage-buttons [data-stage="1"]').getAttribute('aria-pressed'),'true');
          const power=f.locator('#power-toggle'), wasOn=await power.getAttribute('aria-pressed');
          await power.tap();assert.notEqual(await power.getAttribute('aria-pressed'),wasOn);
          await power.tap();await tap('#stage-buttons [data-stage="0"]');
          assert.equal(await wires(),before);
        });
        await check('型號列展開設定，調組數的控制可見',async()=>{
          try {await tap('.circuit-floating-config > summary');assert.equal(await f.locator('#group-count:visible').count(),1);
            assert.equal(await f.locator('#fewer-groups:visible').count(),1);assert.equal(await f.locator('#more-groups:visible').count(),1);
          } finally {if(await model.getAttribute('open')!==null)await tap('.circuit-floating-config > summary');}
        });
        await check('更多可設定 N 線色及換段時間',async()=>{
          try {await tap('#wiring-tools');await f.locator('#circuit-more-dialog[open]').waitFor();
            await typography('更多');
            await tap('[data-ncolor="black"]');assert.equal(await page.evaluate(()=>LightingProjectHost.get().nColor),'black');
            await tap('[data-ncolor="white"]');await tap('#switch-settings');
            await f.locator('#switch-dialog[open]').waitFor();
          } finally {await close();}
        });
        for(const [label,action,content,pattern] of [
          ['圖例','[data-legend-toggle]','#circuit-legend-popover','中性線'],
          ['三段結果','#open-comparison','#circuit-results-dialog[open]','燈具'],
          ['接線表','#organize-wires','#wiring-overview-dialog[open]','接線'],
          ['補接 N','#fill-neutral','#neutral-dialog[open]','中性線|補接 N'],
        ]) {
          await check(label+' 可直接由手機打開及關閉',async()=>{
            try {await tap(action);const pane=f.locator(content+':visible');await pane.waitFor();assert.match(await pane.innerText(),new RegExp(pattern));await typography(label);}
            finally {if(label==='圖例' && await f.locator(content+':visible').count())await tap(action);else await close();}
          });
        }
        await check('新增共接點後專案真的多一個節點',async()=>{
          const count=()=>page.evaluate(()=>LightingProjectHost.get().layout.junctions.length);
          const before=await count();await tap('#add-junction');assert.equal(await count(),before+1);
        });
      } finally {await context.close();}
    }
  } finally {await browser.close();}
  return reportChecks(checks);
}
if(require.main===module)run(process.argv[2],process.argv[3]==='--scroll-hint').then(code=>process.exitCode=code).catch(e=>{console.error(e);process.exitCode=1;});
module.exports={run,measureTextAndControls};
