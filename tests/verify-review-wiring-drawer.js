const assert = require('node:assert/strict');
const {resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {mkdirSync} = require('node:fs');
const {chromium} = require('playwright');
const {contextOptions} = require('./verify-header');
const {seedExisting} = require('./verify-review-room-journey');
const {loadProjectModels} = require('./review-model');
const {reportChecks} = require('./suite-result');

async function scrollToLastLamp(page,frame){
  const cards=frame.locator('#board [data-edit-lamp]');
  const id=await cards.evaluateAll(nodes=>nodes.reduce((a,b)=>
    a.getBoundingClientRect().bottom>b.getBoundingClientRect().bottom?a:b).dataset.editLamp);
  const target=frame.locator('#board [data-edit-lamp="'+id+'"]');
  const scroller=frame.locator('.phone-circuit-scroll'),clip=await scroller.boundingBox();
  const finger=await page.context().newCDPSession(page);
  try{
    for(let attempt=0;attempt<25;attempt++){
      const box=await target.boundingBox();
      if(box.y>=clip.y && box.y+box.height<=clip.y+clip.height+1)return target;
      const x=Math.round(clip.x+clip.width*.4),from=Math.round(clip.y+clip.height*.84),travel=Math.round(clip.height*.65);
      await finger.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y:from}]});
      for(let step=1;step<=5;step++){
        await finger.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:from-travel*step/5}]});
      }
      await finger.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      await scroller.evaluate(node=>new Promise(resolve=>node.ownerDocument.defaultView.requestAnimationFrame(resolve)));
    }
    throw Error('手機實際滑動後，最下面的燈仍未完整進入圖面');
  }finally{await finger.detach();}
}

// The SVG may exceed the visible workspace. Measure the card against its clip in CSS pixels.
function desktopLampGeometry(lamp) {
  const svg=lamp.ownerSVGElement, doc=lamp.ownerDocument;
  const shell=doc.getElementById('board-shell'), outer=shell.getBoundingClientRect();
  const drawing=svg.getBoundingClientRect();
  let left=Math.max(0,outer.left,drawing.left),right=Math.min(innerWidth,outer.right,drawing.right);
  let top=Math.max(0,outer.top,drawing.top),bottom=Math.min(innerHeight,outer.bottom,drawing.bottom);
  for(let n=svg.parentElement;n && n!==shell;n=n.parentElement) {
    const r=n.getBoundingClientRect(),style=getComputedStyle(n);
    if(style.overflowX!=='visible'){left=Math.max(left,r.left);right=Math.min(right,r.right);}
    if(style.overflowY!=='visible'){top=Math.max(top,r.top);bottom=Math.min(bottom,r.bottom);}
  }
  const card=lamp.querySelector('.lamp-card').getBoundingClientRect();
  const centerY=card.top+card.height/2;
  const surface=doc.elementFromPoint(card.left+card.width/2,centerY);
  const frame=window.frameElement.getBoundingClientRect();
  return {
    complete:card.width>0 && card.height>0 && card.left>=left-1 && card.right<=right+1 &&
      card.top>=top-1 && card.bottom<=bottom+1 && lamp.contains(surface),
    below:card.top>=bottom-1, width:card.width, scale:svg.getScreenCTM().a,
    viewBoxScale:svg.getBoundingClientRect().width/svg.viewBox.baseVal.width,
    wheelX:frame.left+(left+right)/2,wheelY:frame.top+(top+bottom)/2,
    delta:centerY-(top+bottom)/2
  };
}
async function wheelToDesktopLamp(page,lamp) {
  const start=await lamp.evaluate(desktopLampGeometry);
  await page.mouse.move(start.wheelX,start.wheelY);
  await page.mouse.wheel(0,Math.round(start.delta));
  const deadline=Date.now()+2500;
  let geometry;
  do {
    geometry=await lamp.evaluate(desktopLampGeometry);
    if(geometry.complete)return geometry;
    await lamp.evaluate(el=>new Promise(done=>el.ownerDocument.defaultView.requestAnimationFrame(done)));
  } while(Date.now()<deadline);
  throw Error('圖內滾輪未能讓指定燈卡完整可見並可點 '+JSON.stringify(geometry));
}

async function run(file) {
  file=resolve(file);
  const {LightingProject:P,LayoutModel:L}=loadProjectModels(file);
  const browser=await chromium.launch(),checks=[];
  try {
    for(const mobile of [true,false])for(const count of [6,24]){
      const context=await browser.newContext(contextOptions(mobile));
      let page;
      const capture=async state=>{
        if(!process.env.WIRING_DRAWER_SHOTS || !page)return;
        const directory=resolve(process.env.WIRING_DRAWER_SHOTS);mkdirSync(directory,{recursive:true});
        await page.screenshot({path:resolve(directory,(mobile?'mobile':'desktop')+'-'+count+'-'+state+'.png')});
      };
      try{
        const state=L.setLampCount(L.demoState(),count);
        const original=P.fromLayout(state);
        const p=count===24?original:P.assignRoomBranch(original,original.activeRoomId,'d2');
        if(count===24) assert.equal(p.panel==null,true,'舊案尚未設定配電盤');
        await seedExisting(context,structuredClone(P.toStoredProject(p)));
        page=await context.newPage();const fileUrl=pathToFileURL(file),pageErrors=[];
        page.on('pageerror',error=>{pageErrors.push(error.message);console.error('接線圖頁面錯誤',error.message);});
        fileUrl.searchParams.set('view','simulator');
        await page.goto(fileUrl.href,{waitUntil:'domcontentloaded'});
        const frame=page.frameLocator('#simulator-frame'),drawer=frame.locator('#lamp-inline-tools');
        const act=n=>mobile?n.tap():n.click();
        const snap=()=>page.evaluate(()=>{
          const p=LightingProjectHost.get();
          return {wires:p.layout.wires,graph:LightingProject.toGraph(p),cursor:LightingProjectHost.getHistory().cursor};
        });
        const rail=frame.locator('#switch-dock');
        const railRect=async()=>{const b=await rail.boundingBox();return [b.x,b.y,b.width,b.height].map(Math.round)};
        await frame.locator('#board [data-edit-lamp="g4"]').waitFor();
        const initial=await snap(),initialRail=await railRect();
        const lamp=frame.locator('#board [data-edit-lamp="g4"]').first();
        const selected=count===6?lamp:mobile?await scrollToLastLamp(page,frame):frame.locator('#board [data-edit-lamp]').last();
        if(!mobile && count===24) {
          const before=await selected.evaluate(desktopLampGeometry);
          assert.ok(before.below,'24 盞的末燈應在首屏下方，以實際捲動進入');
          const reached=await wheelToDesktopLamp(page,selected);
          assert.ok(Math.abs(reached.scale-1)<=.01,'開啟末燈前應保留實際大小');
        }
        await act(selected);
        await drawer.waitFor();
        await drawer.evaluate(node=>Promise.all(node.getAnimations().map(animation=>animation.finished)));
        assert.equal(await drawer.getAttribute('data-mode'),'view','點燈只查看');
        assert.equal(await drawer.locator('[data-inline-output],[data-inline-return]').count(),0);
        assert.equal(await drawer.locator('#lamp-drawer-terminals dt').count(),2);
        assert.equal(await drawer.locator('#lamp-drawer-stages li').count(),3);
        assert.match(await drawer.innerText(),/配電盤分路/);
        if(count===24) {
          assert.match(await drawer.locator('#lamp-drawer-branch').innerText(),/尚未配置配電盤（這顆 IC 的 6 盞燈）/);
          assert.equal(await frame.locator('html').getAttribute('data-app-state'),'ready','開舊案抽屜後工具列仍可使用');
          assert.equal(await page.evaluate(()=>LightingProjectHost.get().panel==null),true,'查看不替舊案配置分路');
        }
        if(count===6){
          const terminals=drawer.locator('#lamp-drawer-terminals');
          assert.equal(await terminals.locator('.lamp-output-dot').count(),1);
          assert.match(await terminals.innerText(),/中性線 N（現場白線）/);
          const neutral=await terminals.locator('.lamp-peer-neutral').evaluate(n=>{
            const s=getComputedStyle(n),height=n.getBoundingClientRect().height;
            return {height,edge:parseFloat(s.borderTopWidth)+parseFloat(s.borderBottomWidth),ink:s.backgroundColor,outline:s.borderColor};
          });
          assert.ok(neutral.height>neutral.edge && neutral.ink!==neutral.outline,'N 示意的內芯與外框都能看見');
        }
        if(mobile) assert.ok(await frame.locator('#linked-selection').isHidden(),'手機本頁選燈由查看抽屜呈現');
        await capture('view');
        if(mobile){
          const box=await drawer.boundingBox(),height=page.viewportSize().height;
          assert.ok(box.height<=height*.54+1&&Math.abs(box.y+box.height-height)<=1);
          assert.deepEqual(await railRect(),initialRail,'段位不移位');
          await selected.evaluate(node=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
          await page.waitForFunction(()=>{
            const doc=document.querySelector('#simulator-frame').contentDocument;
            const drawer=doc.querySelector('#lamp-inline-tools'),clip=doc.querySelector('.phone-circuit-scroll').getBoundingClientRect();
            const selected=doc.querySelector('#board [data-edit-lamp="'+drawer.dataset.lampId+'"]').getBoundingClientRect();
            const top=Math.max(clip.top,doc.querySelector('#linked-selection:not([hidden])')?.getBoundingClientRect().bottom||0);
            const bottom=Math.min(clip.bottom,drawer.getBoundingClientRect().top);
            return selected.top>=top-1&&selected.bottom<=bottom+1&&Math.abs((selected.top+selected.bottom-top-bottom)/2)<25;
          },undefined,{timeout:5500});
          const sizes=await drawer.locator('button:visible').evaluateAll(nodes=>nodes.map(n=>[n.offsetWidth,n.offsetHeight]));
          assert.ok(sizes.every(([w,h])=>w>=44&&h>=44));
        }else{
          const box=await drawer.boundingBox(),viewport=page.viewportSize();
          const header=await frame.locator('.studio-header').boundingBox();
          assert.equal(Math.round(box.width),320);
          assert.equal(Math.round(box.y-header.y-header.height),66);
          assert.equal(Math.round(viewport.height-box.y-box.height),96);
        }
        if(count===24){
          await act(drawer.locator('#lamp-inline-dismiss'));
          assert.deepEqual(await snap(),initial);
          assert.ok(await selected.evaluate(node=>node.ownerDocument.activeElement===node),'關閉後焦點回到最後所看的燈具');
        }else{
          const id='g4',old=initial.graph.groups.find(g=>g.id===id).connections;
          const color=old.a==='yellow'?'white':'yellow';
          const edit=drawer.locator('#lamp-start-rewire'),cancel=drawer.locator('#lamp-cancel-rewire');
          await act(drawer.locator('#lamp-inline-details'));
          const details=frame.locator('#lamp-dialog[open]');await details.waitFor();
          await act(details.locator('#lamp-close'));await details.waitFor({state:'hidden'});
          assert.deepEqual(await snap(),initial,'查看設定不改接線');
          await act(edit);
          await act(drawer.locator('#lamp-apply-rewire'));
          assert.deepEqual(await snap(),initial,'原接法直接完成不建立新歷程');
          for(const viaEscape of [false,true]){
            await act(edit);
            assert.equal(await drawer.getAttribute('data-mode'),'edit');
            assert.equal(await drawer.locator('[data-inline-output]').count(),3);
            assert.equal(await drawer.locator('[data-inline-return]').count(),2);
            if(!viaEscape)await capture('edit');
            await act(drawer.locator('[data-inline-output="blue"]'));
            await act(drawer.locator('[data-inline-output="'+color+'"]'));
            await act(drawer.locator('[data-inline-return="open"]'));
            assert.deepEqual(await snap(),initial,'草稿尚未套用');
            if(viaEscape)await page.keyboard.press('Escape');else await act(cancel);
            assert.equal(await drawer.getAttribute('data-mode'),'view');
            assert.ok(await edit.evaluate(n=>n===n.ownerDocument.activeElement));
            assert.deepEqual(await snap(),initial);
          }
          await act(edit);
          await act(drawer.locator('[data-inline-output="'+color+'"]'));
          await act(drawer.locator('[data-inline-return="open"]'));
          await act(drawer.locator('#lamp-apply-rewire'));
          assert.equal(await drawer.getAttribute('data-mode'),'view');
          const after=await snap();
          assert.equal(after.cursor,initial.cursor+1);
          assert.deepEqual(after.graph.groups.find(g=>g.id===id).connections,{a:color,b:null});
          assert.deepEqual(after.graph.groups.filter(g=>g.id!==id),initial.graph.groups.filter(g=>g.id!==id),'其他燈的兩端與設定維持原樣');
          const notice=frame.locator('[data-history-notice]:visible');await notice.waitFor();
          await act(notice.locator('[data-history-action="undo"]'));
          assert.deepEqual((await snap()).wires,initial.wires,'一筆復原還原實體線與路徑');
        }
        assert.deepEqual(pageErrors,[]);
        console.log('PASS 8.12d',mobile?'手機':'桌面',count+'組燈具的查看與改接');checks.push(true);
      }catch(e){console.error('FAIL 8.12d',mobile?'手機':'桌面',count,e.stack);checks.push(false);await capture('error').catch(()=>{})}
      finally{await context.close();}
    }
  }finally{await browser.close();}
  return reportChecks(checks);
}
module.exports={scrollToLastLamp,desktopLampGeometry,wheelToDesktopLamp};
if(require.main===module)run(process.argv[2]).then(code=>{process.exitCode=code}).catch(e=>{console.error(e);process.exitCode=1});
