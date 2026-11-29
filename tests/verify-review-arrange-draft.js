const assert=require('node:assert/strict');
const {resolve,join}=require('node:path');
const {mkdirSync}=require('node:fs');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');
const {seedLegacyWorkbench}=require('./existing-workbench');
const {reportChecks}=require('./suite-result');

async function exercise(page,mobile) {
  const use=el=>mobile?el.tap():el.click(), frame=page.frameLocator('#layout-frame');
  await seedLegacyWorkbench(page);
  await page.goto(pathToFileURL(resolve(process.argv[2])).href,{waitUntil:'commit',timeout:60000});
  await frame.locator('#geometry-open').waitFor({timeout:90000});
  await page.evaluate(()=>LightingProjectHost.update(p=>{
    p.layout=LayoutModel.moveIC(p.layout,{x:5.8,y:.8});return p;
  }));
  const project=()=>page.evaluate(()=>LightingProjectHost.get());
  const cursor=()=>page.evaluate(()=>LightingProjectHost.getHistory().cursor);
  const before=await project(), initial=await cursor();
  const dialog=frame.locator('#geometry-editor'), action=name=>dialog.locator('[data-ge-action="'+name+'"]').last();
  async function screenshot(label) {
    if (!process.argv[3]) return;
    mkdirSync(process.argv[3],{recursive:true});
    await page.screenshot({path:join(process.argv[3],(mobile?'手機':'桌面')+'-'+label+'.png')});
  }
  async function resize() {
    await use(frame.locator('#geometry-open'));
    if(await dialog.locator('[data-ge-tab=room]').getAttribute('aria-selected')!=='true')await use(dialog.locator('[data-ge-tab=room]'));
    await dialog.locator('[data-ge-field=width]').fill('5');
    await use(dialog.locator('[data-ge-tab=layout]'));
    assert.equal(await action('apply').innerText(),'套用尺寸＋排燈');
    assert.match(await dialog.locator('[data-ge-draft-notice]').innerText(),/寬.*6.*5/);
    assert.equal(await dialog.locator('[data-ge-tab=room]').getAttribute('data-dirty'),'true');
    assert.equal(await dialog.locator('[data-ge-new-lamp]').count(),6);
    assert.equal(await dialog.locator('[data-ge-old-lamp]').count(),6);
    assert.equal(await dialog.locator('[data-ge-current-outline]').count(),1);
    assert.equal(await cursor(),initial);
  }
  await resize();await screenshot('尺寸加排燈');await use(action('discard-size'));
  assert.equal(await dialog.locator('[data-ge-chip=size]').count(),0);
  assert.equal(await dialog.locator('[data-ge-current-outline]').count(),0);
  assert.equal(await action('apply').innerText(),'套用排燈');
  assert.match(await dialog.locator('[data-ge-preview-status]').innerText(),/6 × 4/);
  await screenshot('不改尺寸');
  await use(action('apply'));await dialog.waitFor({state:'hidden'});
  assert.equal((await project()).layout.room.width,6);assert.equal(await cursor(),initial+1);
  const undo=async()=>{await use(frame.locator('[data-history-notice] [data-history-action=undo]'));assert.equal(await cursor(),initial);};
  await undo();await resize();
  await use(action('apply'));await dialog.waitFor({state:'hidden'});
  const both=await project();assert.equal(both.layout.room.width,5);assert.equal(await cursor(),initial+1);
  const appliedStep=await page.evaluate(()=>LightingProjectHost.getHistory().entries.at(-1));
  assert.match(appliedStep.label,/IC/);assert.doesNotMatch(appliedStep.label,/接線盒/);
  assert.ok(both.layout.ic.x<=4.900001);
  assert.deepEqual(both.layout.lamps.map(l=>l.id),before.layout.lamps.map(l=>l.id));
  assert.ok(both.layout.lamps.every(l=>l.x<=5));
  await undo();const restored=await project();
  assert.equal(restored.layout.room.width,6);assert.deepEqual(restored.layout.ic,before.layout.ic);
  await use(frame.locator('#geometry-open'));await use(dialog.locator('[data-ge-tab=room]'));
  await dialog.locator('[data-ge-field=width]').fill('7');
  assert.equal(await action('apply').innerText(),'套用房間');
  await use(action('apply'));await dialog.waitFor({state:'hidden'});
  const roomOnly=await project();
  assert.equal(roomOnly.layout.room.width,7);assert.equal(await cursor(),initial+1);
  assert.deepEqual(roomOnly.layout.lamps,before.layout.lamps);
}
async function main() {
  const browser=await chromium.launch();const results=[];
  try { for (const mobile of [true,false]) {
    const ctx=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:900},isMobile:mobile,hasTouch:mobile});
    try {const page=await ctx.newPage();page.setDefaultTimeout(30000);await exercise(page,mobile);
      console.log('PASS H12',mobile?'手機':'桌面','取消尺寸、排燈、共同套用與僅改房間皆可單步復原');results.push(true);}
    catch(error){console.error('FAIL H12',mobile?'手機':'桌面',error.message);results.push(false);}
    finally{await ctx.close();}
  }}finally{await browser.close();}
  process.exitCode=reportChecks(results);
}
main().catch(error=>{console.error(error);process.exitCode=1;});
