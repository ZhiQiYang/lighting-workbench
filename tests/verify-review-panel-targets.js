// 02 §7.2–3. SVG breaker labels and terminals have their own geometry tests.
const assert = require('node:assert/strict');
const { resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const { contextOptions } = require('./verify-header');
const { loadProjectModels } = require('./review-model');
const { seedExisting } = require('./verify-review-room-journey');
const { reportChecks } = require('./suite-result');

function measureMobileState(expectedSelector) {
  const controls = new Set(), texts = new Set(), failures = new Set();
  const modal = document.querySelector('dialog:modal');
  function hit(el, box) {
    if (el.closest('[hidden],[inert],[aria-hidden="true"]') || (modal && !modal.contains(el)) ||
        !el.checkVisibility({opacityProperty:true,visibilityProperty:true})) return false;
    const left = Math.max(0,box.left), right = Math.min(innerWidth,box.right);
    const top = Math.max(0,box.top), bottom = Math.min(innerHeight,box.bottom);
    if (left >= right || top >= bottom) return false;
    for (const u of [.5,.15,.85]) for (const v of [.5,.15,.85]) {
      const surface = document.elementFromPoint(left + (right-left)*u,top + (bottom-top)*v);
      if (el.contains(surface)) return true;
    }
    return false;
  }
  function sample() {
    for (const el of document.querySelectorAll('button,a[href],[role="button"],summary,label')) {
      if (!(el instanceof HTMLElement) || el.matches(':disabled')) continue;
      const box = el.getBoundingClientRect();
      if (!hit(el,box)) continue;
      controls.add(el);
      if (box.width < 44 || box.height < 44) {
        const name = el.id || el.getAttribute('aria-label') || el.textContent.trim().slice(0,35);
        failures.add(name + ' ' + box.width.toFixed(2) + '×' + box.height.toFixed(2));
      }
    }
    const walker = document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
    for (let node=walker.nextNode();node;node=walker.nextNode()) {
      const el = node.parentElement;
      if (!(el instanceof HTMLElement) || !node.textContent.trim() || el.closest('script,style,template')) continue;
      const range = new Range(); range.selectNodeContents(node);
      if (![...range.getClientRects()].some(box=>hit(el,box))) continue;
      texts.add(node);
      const size = parseFloat(getComputedStyle(el).fontSize);
      if (size < 12) failures.add(node.textContent.trim().slice(0,35) + ' ' + size + 'px');
    }
    for (const field of document.querySelectorAll('input:not([type="checkbox"]):not([type="radio"]), select, textarea')) {
      if (!(field.value || field.placeholder) || !hit(field,field.getBoundingClientRect())) continue;
      texts.add(field);
      const size = parseFloat(getComputedStyle(field).fontSize);
      if (size < 12) failures.add((field.id || field.name || field.localName) + ' ' + size + 'px');
    }
  }
  sample();
  // Inspect overlapping viewportfuls, including controls below the fold.
  // Restore scroll positions before the next user action.
  for (const scroller of document.querySelectorAll('.panel-page-scroll,#panel-drawer,#panel-inspector,#panel-board-wrap')) {
    const max = scroller.scrollHeight - scroller.clientHeight;
    if (!scroller.clientHeight || max <= 1 || !/auto|scroll/.test(getComputedStyle(scroller).overflowY)) continue;
    const original = scroller.scrollTop, step = Math.max(1,Math.floor(scroller.clientHeight/2));
    try {
      for (let y=0;y<max+step;y+=step) {
        scroller.scrollTo({top:Math.min(y,max),behavior:'instant'}); sample();
      }
    } finally { scroller.scrollTo({top:original,behavior:'instant'}); }
  }
  return {width:innerWidth, touch:navigator.maxTouchPoints, controls:controls.size, texts:texts.size,
    expectedHit:[...controls].some(el=>el.matches(expectedSelector)), failures:[...failures]};
}

async function run(file) {
  const url=pathToFileURL(resolve(file)); url.searchParams.set('view','panel');
  const {LightingProject:P, LayoutModel:L, PanelModel:M}=loadProjectModels(resolve(file));
  let p=P.fromLayout(L.demoState());
  const first=p.activeRoomId;
  p=P.assignRoomBranch(p,first,'d3');
  p=P.addRoom(p,'臥室'); p=P.replaceLayout(p,L.demoState()); p=P.switchRoom(p,first);
  p.panel=M.add(p.panel,'rcd');
  const browser=await chromium.launch(), checks=[];
  try {
    const context=await browser.newContext(contextOptions(true));
    await seedExisting(context,P.toStoredProject(p));
    const page=await context.newPage(); page.setDefaultTimeout(4500);
    await page.goto(url.href,{waitUntil:'domcontentloaded'});
    const panel=page.frameLocator('#panel-frame'), branch=panel.locator('[data-mobile-device="d3"]');
    await branch.waitFor();
    const summary=key=>panel.locator('details[data-b2-disclosure="'+key+'"] > summary');
    async function check(name,expected) {
      await panel.locator(expected).first().waitFor();
      const data=await page.frame({name:'panel-frame'}).evaluate(measureMobileState,expected);
      try {
        assert.equal(data.width,390); assert.ok(data.touch>0);
        assert.ok(data.controls>0 && data.texts>0 && data.expectedHit,'沒有命中此狀態的控制 '+expected);
        assert.deepEqual(data.failures,[]);
        console.log('PASS 8.14t',name,'實際命中',data.controls,'個控制、',data.texts,'段文字'); checks.push(true);
      } catch(error) { console.error('FAIL 8.14t',name,error.message); checks.push(false); }
    }
    await check('首頁','#panel-mobile-zoom');
    await branch.tap(); await check('分路詳情','#panel-toggle-selected');
    await summary('assign').tap(); await check('展開指派','details[data-b2-disclosure="assign"][open] label');
    await summary('assign').tap(); await summary('more').tap();
    await check('更多工具','[data-b2-disclosure-button="ports"]');
    for (const key of ['rename','ports','position']) await summary(key).tap();
    await check('更多的端子與表單','#panel-position-form button[type="submit"]');
    await panel.locator('#panel-mobile-zoom').tap(); await check('放大盤面','#panel-mobile-done');
  } finally { await browser.close(); }
  return reportChecks(checks);
}
if (require.main===module) run(process.argv[2]).then(code=>{process.exitCode=code;}).catch(e=>{console.error('FAIL RUN',e);process.exitCode=1;});
