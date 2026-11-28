const assert = require('node:assert/strict');
const {basename} = require('node:path');
const {loadProjectModels} = require('./review-model');
const {legacyFixture,openMore,closeMore} = require('./verify-review-neutral-ui');
const {navigate} = require('./verify-review-unassigned');
const {constructionPage} = require('./construction-page');

function sheetProject(file, color) {
  const {LayoutModel:M, LightingProject:P} = loadProjectModels(file);
  let layout = M.setLampCount(M.defaultState(), 2);
  layout = M.sanitize({...layout, room:{width:6,depth:4}, box:{x:1,y:.55}, ic:{x:4.7,y:.7},
    lamps:layout.lamps.map((lamp,i)=>({...lamp,x:i?1.15:3.2,y:i?1.95:2.9}))});
  const supply = ['box:neutral','ic:neutral'], common = ['ic:common','lamp:g1:b'];
  if (color === 'black') { supply.reverse(); common.reverse(); }
  const bend = color==='white' ? [{x:1.6,y:1.7},{x:4.1,y:1.7}] : [{x:4.1,y:1.7},{x:1.6,y:1.7}];
  layout = M.connect(layout, ...supply, bend);
  layout = M.connect(layout, ...common);
  layout = M.connect(layout, 'box:control','ic:red');
  layout = M.connect(layout, 'ic:white','lamp:g1:a');
  layout = M.connect(layout, 'box:neutral','lamp:g2:b');
  const project = P.assignRoomBranch(P.fromLayout(layout),'r1','d2');
  return {project:structuredClone(P.toStoredProject({...project,nColor:color})),
    inputId:layout.wires.find(w=>w.from===supply[0]&&w.to===supply[1]).id,
    commonId:layout.wires.find(w=>w.from===common[0]&&w.to===common[1]).id,
    neutralId:layout.wires.find(w=>w.to==='lamp:g2:b').id};
}

function readSheet(section,{inputId,commonId,neutralId}) {
  function read(id) {
    const path = section.querySelector('path[data-plan-wire="'+id+'"]');
    const group = path?.closest('[data-neutral-wire]');
    const outline = group?.querySelector('[data-neutral-outline]'), core = group?.querySelector('[data-neutral-core]');
    return {
      width: Number(outline?.getAttribute('stroke-width')), coreWidth:Number(core?.getAttribute('stroke-width')),
      dual:!!core && outline===path && !!core.getAttribute('d') && core.getAttribute('d')===path.getAttribute('d'),
      length:path?.getTotalLength(), stroke:path && getComputedStyle(path).stroke, core:core && getComputedStyle(core).stroke,
      dash:path && getComputedStyle(path).strokeDasharray, kind:group?.dataset.neutralWire,
      marker:section.querySelector('.sheet-plan [data-sheet-marker-for="'+id+'"] text')?.textContent
    };
  }
  const lamp=section.querySelector('[data-plan-lamp="g1"]');
  const commonLabel=lamp.querySelector('[data-port-label="b"]'), commonText=commonLabel.getBoundingClientRect();
  const number=lamp.querySelector('[data-lamp-number]').getBoundingClientRect();
  const terminal=lamp.querySelector('[data-sheet-pin="b"]').getBoundingClientRect();
  return {input:read(inputId), common:read(commonId),neutral:read(neutralId),
    commonLabel:commonLabel.textContent, commonFits:commonText.left>number.right && commonText.right<terminal.x+terminal.width/2};
}

async function inputAndCommon({file,open,act,shot}) {
  const readings=[];
  for (const color of ['white','black']) {
    const {project,inputId,commonId,neutralId}=sheetProject(file,color);
    const page=await open(project,'layout');
    const layout=page.frameLocator('#layout-frame');
    await act(layout.locator('[data-workbench-header] [data-open-construction]'));
    const sh=constructionPage(page,act), roomId=project.activeRoomId;
    await sh.choose('room',roomId);
    const section=sh.plan(roomId);
    await sh.tab('plan');
    await shot(page,color+'-plan');
    const drawing=await section.evaluate(readSheet,{inputId,commonId,neutralId});
    await sh.tab('wires');
    const rows=sh.rows(roomId,'wire');
    const table=await rows.evaluateAll(elements=>Object.fromEntries(elements.map(row=>{
      const chip=row.querySelector('[data-c-color] .chip');
      const nIcon=chip.querySelector('.nmark');
      const mark=nIcon?.getBoundingClientRect(), style=nIcon && getComputedStyle(nIcon);
      return [row.dataset.wireRow,{
        endpoints:[...row.querySelectorAll('[data-c-from],[data-c-to]')].map(c=>c.innerText.trim()),
        rowLabel:[...chip.childNodes].filter(n=>n.nodeType===Node.TEXT_NODE).map(n=>n.textContent).join('').trim(),
        rowBadge:nIcon?.textContent, roundBadge:Boolean(mark && Math.abs(mark.width-mark.height)<1 && mark.width>=12 && parseFloat(style.borderRadius)>0),
        swatch:getComputedStyle(row.querySelector('.stripe')).backgroundColor,note:row.querySelector('.wnote')?.innerText
      }];
    })));
    await rows.and(sh.root.locator('[data-wire-row="'+inputId+'"]')).scrollIntoViewIfNeeded();
    await shot(page,color+'-table');
    readings.push({color,...drawing,input:{...drawing.input,...table[inputId]},common:{...drawing.common,...table[commonId]},
      neutral:{...drawing.neutral,...table[neutralId]}});
  }
  for (const {input,common,neutral,commonLabel,commonFits,color} of readings) {
    const white=color==='white';
    assert.deepEqual(input.endpoints.sort(),['接線盒 · N','IC 黑線（COM）'].sort());
    assert.ok(common.endpoints.includes('IC 黑線（COM）'),'兩個舊鍵所連的實體導線均應保留');
    assert.ok(common.endpoints.some(text=>/B 端/.test(text)),'應保留真正的 COM 接線對象');
    assert.equal(neutral.rowLabel,white?'N 線（白）':'N 線（黑）');
    assert.equal(neutral.rowBadge,'N','接線表應能以圓 N 標記辨識這條線');
    assert.equal(neutral.roundBadge,true,'表內 N 標應是實際畫出的圓形');
    assert.equal(neutral.marker,'N','平面圖實際 N 導線應有圓形 N 標記');
    assert.ok(neutral.dual && neutral.length>0 && neutral.kind===color && neutral.dash==='none','N 線須在同一路徑畫兩道實線');
    assert.deepEqual([neutral.width,neutral.coreWidth],[6.5,2.5]);
    assert.deepEqual([neutral.stroke,neutral.core],white?['rgb(248, 250, 252)','rgb(7, 17, 30)']:['rgb(168, 181, 196)','rgb(5, 8, 13)']);
    for(const wire of [input,common]){
      assert.equal(wire.rowLabel,'IC 黑線（COM）');assert.match(wire.note,/已接 N/);
      assert.ok(wire.length>0 && !wire.kind && !wire.rowBadge && wire.dash==='none','實際接到原廠黑線的線段應能獨立追溯');
      assert.equal(wire.stroke,'rgb(100, 116, 139)');
      assert.equal(wire.swatch,wire.stroke,'接線表與平面圖的 COM 應同色');
    }
    assert.equal(commonLabel,'B COM','真 COM 與燈端名稱要能分開辨識');
    assert.ok(commonFits,'COM 文字須位於燈號和接點之間，保持可讀');
  }
}

async function visibleVersion({file,open,act,shot}) {
  const match = /^lighting-layout-(v\d+\.\d+)(?:-|\.html$)/.exec(basename(file));
  assert.ok(match, '受測檔名應含工作台版號');
  const release = new RegExp('\\b'+match[1].replace('.', '\\.')+'\\b');
  const project=legacyFixture(false);
  assert.equal(project.schemaVersion,6,'使用歷史 v4.29 的真實資料格式');
  const page=await open();
  const chooser=page.waitForEvent('filechooser');
  await act(page.locator('dialog[open] [data-welcome-import]'));
  await (await chooser).setFiles({name:'v4.29.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(project))});
  await act(page.locator('dialog.project-import-dialog[open] [data-import-action="confirm"]'));
  await page.waitForFunction(id=>LightingProjectHost.get().id===id,project.id);
  const imported=await page.evaluate(()=>LightingProjectHost.get());
  assert.equal(imported.schemaVersion,7);
  assert.deepEqual(imported.layout.wires.map(w=>[w.from,w.to]), project.layout.wires.map(w=>[w.from,w.to]));
  const more=await openMore(page,act);
  await act(more.locator('#circuit-extra-tools'));
  const productFooter=more.locator('.app-footer').getByText(/v4\.\d+/);
  await productFooter.scrollIntoViewIfNeeded();
  const footerText=await productFooter.innerText();
  await shot(page,'footer');
  await closeMore(page,more,act);
  for(const id of ['layout','simulator','space','panel']) {
    const frame=await navigate(page,id,act);
    const files=frame.locator('[data-workbench-file]');
    await act(files.locator('summary'));
    if(id==='layout'){
      await shot(page,'version');
      assert.match(footerText,release,'頁尾應顯示受測工作台的版號');
      assert.match(await page.locator('#host-fallback h1').textContent(),release,'工作台啟動前的靜態預覽也應顯示受測工作台的版號');
    }
    assert.match(await files.innerText(),release,id+' 的檔案選單可讀到工作台版本');
    const version=files.getByText(release).last(), box=await version.boundingBox();
    assert.ok(box && box.height>=12 && box.y>=0 && box.y+box.height<=page.viewportSize().height,id+' 的版號應在螢幕內');
    assert.ok(await version.evaluate(el=>!el.closest('button,summary,a,[role="button"]')),'版號是純文字');
    await page.keyboard.press('Escape');
    if(id!=='panel'){
      const footer=frame.locator('.page-footer,.app-footer,.space-footer').first();
      assert.match(await footer.textContent(),release,id+' 的工作台頁尾版號也應更新');
    }
  }
}

module.exports = {cases:[
  {id:'R8',title:'施工圖以同一個 IC 黑線（COM）名稱保留兩根既有線，並區分現場 N 支線',run:inputAndCommon},
  {id:'R13',title:'檔案選單與頁尾可辨識受測工作台的版號，仍能讀取 v4.29 專案',run:visibleVersion}
]};
