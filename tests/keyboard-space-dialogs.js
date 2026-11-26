const assert=require('node:assert/strict');
const {resolve}=require('node:path');
const {loadProjectModels}=require('./review-model');

async function exercise({page,frame,act,verifyDialog}) {
  const el=id=>frame.locator('#'+id);
  const roomTab=el('space-room-tab'), openings=el('space-openings-tab');
  if(!await openings.isVisible()) await act(el('space-room-inspect'));
  await act(openings);
  const initial=await page.evaluate(()=>LightingProject.toStoredProject(LightingProjectHost.get()));
  const row=frame.locator('[data-space-select]').first();await act(row);
  const name=el('space-opening-name'),initialName=await name.inputValue();
  const state=()=>page.evaluate(()=>LightingProject.toStoredProject(LightingProjectHost.get()));
  await act(el('space-delete-opening'));
  const deletion=el('space-delete-dialog');
  assert.ok((await deletion.innerText()).includes(initialName));
  await verifyDialog(deletion,{name:'刪除門窗',restore:el('space-delete-opening')});
  assert.deepEqual(await state(),initial,'Esc 取消刪除後，房內門窗與紀錄必須保留');

  const unsaved=initialName+'・草稿';await name.fill(unsaved);await act(roomTab);
  await verifyDialog(el('space-dirty-dialog'),{name:'還有未套用的變更',restore:roomTab});
  assert.equal(await name.inputValue(),unsaved,'Esc 後應保留未套用的欄位');
  assert.equal(await el('space-openings-panel').isVisible(),true);
  assert.equal(await el('space-room-panel').isVisible(),false);
  assert.deepEqual(await state(),initial,'取消切頁不得存入草稿');
  await act(el('space-opening-cancel'));

  const settings=el('space-switch-settings');
  const disclosure=settings.locator('xpath=ancestor::details[not(@open)]/summary').first();
  if(await disclosure.count())await act(disclosure);
  await act(settings);
  const change=el('space-switch-dialog'),windowInput=el('space-switch-window');
  const duration=await windowInput.inputValue();await windowInput.fill(duration==='3'?'4':'3');
  await act(change.locator('details > summary'));
  await verifyDialog(change,{name:'IC 與關開換段',restore:settings});
  assert.deepEqual(await state(),initial,'取消換段設定後，原專案與開關設定必須保留');
  await act(settings);assert.equal(await windowInput.inputValue(),duration);
  await page.keyboard.press('Escape');await change.waitFor({state:'hidden'});
}

exercise.fixture=function fixture(file){
  const {LightingProject:P,SpaceModel:S}=loadProjectModels(file);
  const project=P.createDemoProject(),room=project.layout.room;
  const door=S.suggestOpening(project.roomModel,room,'door',0);
  project.roomModel=S.upsertOpening(project.roomModel,room,{...door,name:'玄關門'});
  return P.toStoredProject(project);
};

module.exports=exercise;
if(require.main===module){
  require('./verify-review-keyboard-dialogs').run(resolve(process.argv[2]),process.argv[3],'space',process.argv[4])
    .then(code=>{process.exitCode=code;}).catch(error=>{console.error(error);process.exitCode=1;});
}
