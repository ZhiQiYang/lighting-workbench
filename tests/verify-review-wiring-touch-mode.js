const assert = require('node:assert/strict');
const {resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {seedLegacyWorkbench} = require('./existing-workbench');
const {contextOptions} = require('./verify-header');
const {navigate} = require('./verify-review-unassigned');
const {reportChecks} = require('./suite-result');

function fixture({count,wrong,junctions=false}) {
  const P=LightingProject,L=LayoutModel;
  let layout=L.setLampCount(L.defaultState(),count);
  layout.wires=[];
  layout.box.hasLive=true;
  const wire=(a,b)=>{layout=L.connect(layout,a,b)};
  wire('box:control','ic:red');
  wire('box:neutral','ic:neutral');
  for(let i=1;i<=count;i++) {
    wire('ic:'+['white','blue','yellow'][(i-1)%3],'lamp:g'+i+':a');
    wire(wrong&&i===5?'box:live':'box:neutral','lamp:g'+i+':b');
  }
  if(junctions) {
    layout=L.addJunction(layout,{x:1,y:1},'接點甲');
    layout=L.addJunction(layout,{x:2,y:2},'接點乙');
  }
  const project=P.fromLayout(layout);
  LightingProjectHost.replace(P.assignRoomBranch(project,project.activeRoomId,'d2'));
}
const snapshot=page=>page.evaluate(()=>({wires:LightingProjectHost.get().layout.wires, cursor:LightingProjectHost.getHistory().cursor}));
const joins=(wire,a,b)=>wire.from===a&&wire.to===b||wire.from===b&&wire.to===a;
const terminal=(frame,id,side)=>frame.locator('#board .terminal[data-group="'+id+'"][data-terminal="'+side+'"]');
const port=(frame,id)=>frame.locator('#board .port[data-source="'+id+'"]').first();
async function point(node) {
  return node.evaluate(el=>{
    const marker=el.querySelector('[data-port-hit],circle.hit-area,rect[fill="transparent"],circle,rect')||el;
    const r=marker.getBoundingClientRect(), win=el.ownerDocument.defaultView;
    const x=r.x+r.width/2,y=r.y+r.height/2;
    if(!el.contains(el.ownerDocument.elementFromPoint(x,y))) {
      throw Error('接腳中心未命中 '+el.getAttribute('aria-label')+' '+[x,y]+' / '+el.ownerDocument.elementFromPoint(x,y)?.outerHTML.slice(0,110));
    }
    const offset=win.frameElement?.getBoundingClientRect();
    return {x:x+(offset?.left||0),y:y+(offset?.top||0)};
  });
}
async function moveScroller(node,other) {
  await node.evaluate((el,otherSelector)=>{
    const pane=el.closest('.phone-circuit-scroll');
    if(!pane) {el.scrollIntoView({block:'nearest',inline:'nearest'});return;}
    const top=pane.getBoundingClientRect().top, h=pane.clientHeight;
    const center=n=>{const b=n.getBoundingClientRect();return b.y+b.height/2};
    const a=center(el), b=otherSelector?center(el.ownerDocument.querySelector(otherSelector)):a;
    // Keep both terminals in view for a continuous drag. For a swipe leave
    // space above the finger and below the scroller's current position.
    pane.scrollTop+=otherSelector?(a+b)/2-top-h/2:a-top-h+42;
  },other||null);
}
async function gesture(client,from,to,hold=0,moveDelay=0) {
  const send=(type,p)=>client.send('Input.dispatchTouchEvent',{type,touchPoints:p?[{...p,id:0,radiusX:3,radiusY:3}]:[]});
  await send('touchStart',from);
  if(hold) await new Promise(resolve=>setTimeout(resolve,hold));
  if(to) for(let i=1;i<=8;i++) {
    await send('touchMove',{x:from.x+(to.x-from.x)*i/8,y:from.y+(to.y-from.y)*i/8});
    if(moveDelay) await new Promise(resolve=>setTimeout(resolve,moveDelay));
  }
  await send('touchEnd');
}
async function setup(page,file,mobile,config) {
  await seedLegacyWorkbench(page);
  await page.goto(pathToFileURL(resolve(file)).href,{waitUntil:'domcontentloaded'});
  await page.frameLocator('#layout-frame').locator('#plan').waitFor();
  await page.evaluate(fixture,config);
  await page.reload({waitUntil:'domcontentloaded'});
  return navigate(page,'simulator',mobile?el=>el.tap():el=>el.click());
}
async function checkScroll(page,s,client,count) {
  const before=await snapshot(page), pane=s.locator('.phone-circuit-scroll');
  for(let i=1;i<=count;i++) for(const side of ['a','b']) {
    const node=terminal(s,'g'+i,side);
    await moveScroller(node);
    const from=await point(node),scroll=await pane.evaluate(el=>el.scrollTop);
    await gesture(client,from,{x:from.x,y:from.y-200},0,12);
    await pane.evaluate(el=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const after=await pane.evaluate(el=>({offset:el.scrollTop,maximum:el.scrollHeight-el.clientHeight}));
    assert.ok(after.offset>scroll,'從燈 '+i+side+' 上滑 200px 應捲動畫布，實際 '+scroll+' → '+after.offset+' / '+after.maximum);
    assert.deepEqual(await snapshot(page),before,'瀏覽時從端點上滑不得改線或建立歷程');
  }
}
async function swipeSurface(page,s,client,kind) {
  const pane=s.locator('.phone-circuit-scroll'), before=await snapshot(page);
  const from=await pane.evaluate((el,kind)=>{
    el.scrollTop=0;
    const r=el.getBoundingClientRect(), offset=el.ownerDocument.defaultView.frameElement.getBoundingClientRect();
    for(let y=r.bottom-32;y>r.top+115;y-=8) for(let x=r.left+8;x<r.right-8;x+=8) {
      const node=el.ownerDocument.elementFromPoint(x,y);
      if(!node?.closest('#board')||node.closest('.port,.terminal'))continue;
      const lamp=node.closest('[data-edit-lamp]'), wire=node.closest('[data-wire],[data-rail],[data-inspect-net],[data-input-wire],[data-direct-wire]');
      const blank=node.id==='board'||node.matches('#board > rect:not([role])');
      if(kind==='lamp'?lamp:kind==='wire'?wire:blank)return {x:x+offset.left,y:y+offset.top};
    }
    throw Error('找不到可見的捲動起點 '+kind);
  },kind);
  await gesture(client,from,{x:from.x,y:from.y-105},0,14);
  await pane.evaluate(el=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.ok(await pane.evaluate(el=>el.scrollTop>0),kind+' 應保留原生捲動');
  assert.deepEqual(await snapshot(page),before,kind+' 捲動不可改接');
}
async function mobileWiring(page,s,client) {
  const mode=s.locator('#touch-wiring-mode'), notice=s.locator('#touch-wire-notice');
  const g4=terminal(s,'g4','a'), blue=port(s,'blue'), undo=s.locator('[data-history-notice] [data-history-action="undo"]');
  const before=await snapshot(page);
  for(const kind of ['lamp','wire','blank'])await swipeSurface(page,s,client,kind);
  await moveScroller(g4);
  let origin=await point(g4);
  await gesture(client,origin,{x:origin.x,y:origin.y-100},275,40);
  assert.equal(await mode.getAttribute('aria-pressed'),'false','短按後移動大於10px應繼續捲圖');
  await moveScroller(g4);
  await gesture(client,await point(g4),null,600);
  assert.equal(await mode.getAttribute('aria-pressed'),'true','長按 500ms 開啟接線模式');
  assert.match(await notice.innerText(),/燈具\s*4\s*A\s*端/);
  assert.ok(await blue.evaluate(el=>el.classList.contains('wire-target-available')),'原本接白輸出的燈可選藍端');
  const inactive=await terminal(s,'g4','b').evaluate(el=>{
    function opacity(node) {
      let result=1;
      for(;node && node.id!=='board';node=node.parentElement)result*=Number(getComputedStyle(node).opacity);
      return result;
    }
    return {ring:opacity(el.querySelector('[data-port-hit]')),name:opacity(el.querySelector('.pin-name'))};
  });
  assert.equal(inactive.ring,.25,'不可接到同燈的另一腳，提示圈淡化至 25%');
  assert.equal(inactive.name,1,'原有端子文字維持清楚');
  await page.keyboard.press('Escape');
  assert.equal(await mode.getAttribute('aria-pressed'),'true');
  assert.doesNotMatch(await notice.innerText(),/已選/);
  await s.locator('#touch-wire-done').tap();
  assert.equal(await mode.getAttribute('aria-pressed'),'false');
  assert.deepEqual(await snapshot(page),before);
  await mode.tap();
  await swipeSurface(page,s,client,'blank');
  await moveScroller(g4,'#controller .port[data-source="blue"]');
  await gesture(client,await point(g4),await point(blue));
  await undo.waitFor();
  const changed=await snapshot(page);
  assert.equal(changed.cursor,before.cursor+1);
  assert.ok(changed.wires.some(w=>joins(w,'lamp:g4:a','ic:blue')));
  assert.deepEqual(changed.wires.filter(w=>![w.from,w.to].includes('lamp:g4:a')),before.wires.filter(w=>![w.from,w.to].includes('lamp:g4:a')));
  assert.equal(changed.wires.length,before.wires.length);
  await undo.tap();
  assert.deepEqual(await snapshot(page),before);
  const receipt=s.locator('[data-history-notice]');
  await receipt.getByRole('button',{name:'關閉操作提示'}).tap();
  const jumpStart=terminal(s,'g1','a'),jumpEnd=terminal(s,'g2','a');
  async function tapPort(node) { await moveScroller(node); await gesture(client,await point(node)); }
  await tapPort(jumpStart);await tapPort(jumpEnd);
  const jumped=await snapshot(page);
  assert.ok(jumped.wires.some(w=>joins(w,'lamp:g1:a','lamp:g2:a')));
  assert.deepEqual(jumped.wires.filter(w=>!joins(w,'lamp:g1:a','lamp:g2:a')),before.wires);
  await undo.tap();assert.deepEqual(await snapshot(page),before);
  await receipt.getByRole('button',{name:'關閉操作提示'}).tap();
  const ids=await page.evaluate(()=>LightingProjectHost.get().layout.junctions.map(j=>j.id));
  await tapPort(port(s,ids[0]));await tapPort(port(s,ids[1]));
  const withLink=await snapshot(page);
  assert.equal(withLink.wires.length,before.wires.length+1);
  assert.ok(withLink.wires.some(w=>[w.from,w.to].every(p=>ids.some(id=>p==='junction:'+id))));
  await undo.tap();assert.deepEqual(await snapshot(page),before);
  await mode.tap();assert.equal(await mode.getAttribute('aria-pressed'),'false');
  for(const width of [400,430]) {
    await page.setViewportSize({width,height:844});
    await mode.tap();await tapPort(g4);
    assert.match(await notice.innerText(),/已選.*4.*A/);
    await page.setViewportSize({width:431,height:844});
    await mode.waitFor({state:'hidden'});
    await page.setViewportSize({width,height:844});
    await mode.waitFor();
    assert.equal(await mode.getAttribute('aria-pressed'),'false','旋轉後從瀏覽模式開始');
    await tapPort(g4);
    await s.locator('#lamp-inline-tools').waitFor();
    await s.locator('#lamp-inline-dismiss').tap();
    assert.deepEqual(await snapshot(page),before,'恢復手機介面不能保留舊起點或誤改接線');
  }
  for(const source of ['white','live','neutral']) {
    await tapPort(port(s,source));
    assert.equal(await mode.getAttribute('aria-pressed'),'false');
    assert.equal(await s.locator('#continuous-wire').isVisible(),false);
    assert.doesNotMatch(await s.locator('#wire-action-label').textContent(),/正在接線|連續分接/);
    await tapPort(g4);
    await s.locator('#lamp-inline-tools').waitFor();
    await s.locator('#lamp-inline-dismiss').tap();
    assert.deepEqual(await snapshot(page),before,'瀏覽電位後點燈不能連線');
  }
}
async function desktopWiring(page,s) {
  const a=terminal(s,'g1','a'),b=terminal(s,'g2','a');
  await a.scrollIntoViewIfNeeded();
  const from=await point(a),to=await point(b),orig=await snapshot(page);
  await page.mouse.move(from.x,from.y);await page.mouse.down();await page.mouse.move(to.x,to.y,{steps:12});await page.mouse.up();
  const modified=await snapshot(page);
  assert.ok(modified.wires.some(w=>joins(w,'lamp:g1:a','lamp:g2:a')));
  assert.equal(modified.cursor,orig.cursor+1);
  await s.locator('#undo').click();assert.deepEqual(await snapshot(page),orig);
}
async function run(file) {
  const browser=await chromium.launch(),checks=[];
  try {
    for(const [label,mobile,count,wrong,exercise] of [['手機瀏覽6盞',true,6,false,checkScroll],['手機瀏覽錯接',true,6,true,checkScroll],['手機瀏覽24盞',true,24,false,checkScroll],['手機長按、拖接、跳線、共接點與復原',true,6,false,mobileWiring],['桌面直接拖接與復原',false,6,false,desktopWiring]]) {
      const context=await browser.newContext(contextOptions(mobile));
      try {
        const page=await context.newPage();page.setDefaultTimeout(5000);
        const frame=await setup(page,file,mobile,{count,wrong,junctions:exercise===mobileWiring});
        const client=mobile?await context.newCDPSession(page):null;
        await exercise(page,frame,client,count);
        checks.push(true);console.log('PASS 8.12t',label);
      }catch(error){checks.push(false);console.error('FAIL 8.12t',label,error.stack.split('\n').slice(0,5).join('\n'))}
      finally {await context.close()}
    }
  } finally {await browser.close()}
  return reportChecks(checks);
}
module.exports={fixture,gesture,point,moveScroller,setup,mobileWiring};
if(require.main===module)run(process.argv[2]).then(code=>process.exitCode=code).catch(e=>{console.error(e);process.exitCode=1});
