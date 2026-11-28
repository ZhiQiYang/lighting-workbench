const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {embeddedModule, loadProjectModels} = require('./review-model');

const views = ['layout', 'simulator', 'space', 'panel'];

// The navigation remains pending until a test delivers a load event. This makes
// an old document finishing after a second switch reproducible without timers.
function editorFrame(view) {
  const pending = [], receives = [], activations = [];
  const listeners = [];
  const frame = {
    id: view+'-frame', hidden:true, pending, receives, activations,
    contentDocument: null, contentWindow: null,
    addEventListener(type, listener) { if (type === 'load') listeners.push(listener); },
    set srcdoc(source) { pending.push(source); },
    removeAttribute(name) { assert.equal(name,'srcdoc'); this.complete(''); },
    complete(source) {
      const id = /data-workbench-generation="(\d+)"/.exec(source)?.[1];
      const doc = {documentElement:{dataset:{workbenchGeneration:id},style:{}}};
      this.contentDocument = doc;
      this.contentWindow = {
        dispatchEvent: event => receives.push({doc,type:event.type}),
        LightingProjectActivate: intent => activations.push({doc,intent})
      };
      listeners.forEach(listener=>listener.call(this));
      return doc;
    }
  };
  frame.complete('');
  return frame;
}

function loadShell(file) {
  const ctx = loadProjectModels(file);
  const {LightingProject:P} = ctx;
  const project = P.createDemoProject();
  const frames = Object.fromEntries(views.map(view=>[view,editorFrame(view)]));
  const sources = {
    'project-initial-state':project, 'project-modules':{},
    ...Object.fromEntries(views.map(v=>[v+'-document','<!doctype html><html lang="zh-Hant"><body>'+v+'</body></html>']))
  };
  const framesById = Object.fromEntries(views.map(v=>[frames[v].id,frames[v]]));
  const errors = {};
  const document = {
    documentElement:{dataset:{initialView:'layout',initialSource:'embedded'}},
    querySelectorAll:()=>[], querySelector:()=>null,
    getElementById(id) {
      if(id==='host-error') return errors;
      if(id==='host-fallback') return {};
      return framesById[id] || {textContent:JSON.stringify(sources[id])};
    }
  };
  const scheduled=[];
  const attached=new Set();
  Object.assign(ctx,{
    window:ctx,document,URLSearchParams,Event,location:{search:''},
    VisibleViewport:{attach(){}},createWorkbenchSelection:()=>({}),
    installWorkbenchHistory:()=>({attach:doc=>attached.add(doc),render(){},dismiss(){},guard:fn=>fn()}),
    installWorkbenchBack:()=>({attach(){},refresh(){}}),
    installSaveConflict:()=>({}),installBranchMigration:()=>({}),installWorkbenchWelcome:()=>({}),
    requestAnimationFrame:fn=>scheduled.push(fn)
  });
  const host = embeddedModule(fs.readFileSync(file,'utf8'),'shared/host.js');
  const start = host.lastIndexOf('\n(function(){');
  assert.notEqual(start,-1,'找不到工作台啟動入口');
  vm.runInContext(host.slice(start),ctx,{filename:'shared/host.js'});
  assert.ok(!errors.textContent,errors.textContent);
  function flush() { while(scheduled.length) scheduled.shift()(); }
  function show(view, intent) { ctx.LightingProjectShow(view,intent); flush(); }
  const store=ctx.LightingProjectHost;
  function switchRoom() {
    const previous=store.get();
    const room=previous.rooms.find(r=>r.id!==previous.activeRoomId);
    store.update(p=>P.switchRoom(p,room.id));
    flush();
  }
  for(const view of views) { show(view);frames[view].complete(frames[view].pending.at(-1));flush(); }
  return {ctx,frames,store,attached,show,switchRoom,flush};
}

async function run(file) {
  let passed=0,failed=0;
  function check(label,fn) {
    try {fn();passed++;console.log('PASS 8.19-W3 '+label);}
    catch(error) {failed++;console.error('FAIL 8.19-W3 '+label+' — '+error.message);}
  }
  check('換房只重建可見頁，再開其餘頁時才載入當前房間',()=>{
    const {frames,switchRoom,show} = loadShell(file);
    switchRoom();
    assert.deepEqual(views.map(v=>frames[v].pending.length),[1,1,1,2]);
    show('space','layout');
    assert.equal(frames.space.pending.length,2);
    assert.equal(frames.simulator.pending.length,1);
    show('space','layout');
    assert.equal(frames.space.pending.length,2,'同一載入過程不能重複灌入頁面');
  });
  check('舊房及空白頁的 load 不會收到新房定位，最新文件只收到一次',()=>{
    const {frames,switchRoom,show,flush,attached} = loadShell(file);
    const space=frames.space;
    const outgoing=space.contentDocument;
    switchRoom();
    assert.equal(outgoing.documentElement.inert,true,'卸載中的舊頁仍可操作');
    show('space','layout');
    assert.equal(space.receives.filter(e=>e.doc===outgoing && e.type==='linked-view-active').length,0);
    const delayed=space.pending.at(-1);
    switchRoom();
    show('space','layout');
    const current=space.pending.at(-1);
    for(const obsolete of ['',delayed]) {
      const doc=space.complete(obsolete);flush();
      assert.equal(attached.has(doc),false,'過期或空白文件收到了工作台操作');
      assert.equal(space.activations.length,0,'過期的文件收到了定位');
    }
    const latest=space.complete(current);flush();
    assert.equal(attached.has(latest),true);
    assert.equal(space.activations.length,1);
    assert.equal(space.activations[0].doc,latest);
    assert.equal(space.activations[0].intent,'layout');
  });
  check('正在卸載的舊房編輯器不重畫新房，也不能寫入另一間房',()=>{
    const {ctx,store,switchRoom} = loadShell(file);
    const environment={parent:{LightingProjectHost:store},addEventListener(){}};
    const old=ctx.LightingProject.open({environment});
    const seen=[];
    old.subscribe(p=>seen.push(p.activeRoomId));
    store.update(p=>{p.nColor='black';return p;});
    assert.deepEqual(seen,[old.roomAtOpen]);
    switchRoom();
    assert.deepEqual(seen,[old.roomAtOpen]);
    assert.throws(()=>old.update(p=>{p.nColor='white';return p;}),/房間已切換/);
    const active=ctx.LightingProject.open({environment});
    active.subscribe(p=>seen.push(p.activeRoomId));
    store.update(p=>{p.nColor='white';return p;});
    assert.deepEqual(seen,[old.roomAtOpen,active.roomAtOpen]);
    switchRoom();
    assert.equal(store.get().activeRoomId,old.roomAtOpen);
    assert.throws(()=>old.update(p=>{p.nColor='black';return p;}),/房間已切換/,'即使切回原房，也不能接受已退場編輯器的延遲修改');
  });
  return {passed,failed};
}

if(require.main===module)run(process.argv[2]).then(({passed,failed})=>{
  console.log(passed+' 項通過，'+failed+' 項未通過');
  process.exitCode=failed?1:0;
}).catch(error=>{console.error(error);process.exitCode=1;});
module.exports={run};

