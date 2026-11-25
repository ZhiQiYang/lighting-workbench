const assert = require('node:assert/strict');
const {loadProjectModels} = require('./review-model');
const {LayoutModel:L, GraphModel:G, LampNumbers} = loadProjectModels(process.argv[2]);
const models = [
  {name:'布局', model:L, field:'lamps', expand:L.setLampCount, remove:L.removeLamp, counter:'nextLampId'},
  {name:'圖上接線', model:G, field:'groups', expand:G.setGroupCount, remove:G.removeGroup, counter:'nextId'},
];
const numbers = items => Array.from(items,lamp => lamp.number);
let passed=0, failed=0;
function check(id,name,fn) {
  try {fn(); passed++; console.log('PASS',id,name);}
  catch (error) {failed++; console.error('FAIL',id,name,error.message);}
}
for (const {name,model,field,expand,remove,counter} of models) {
  function oldFile() {
    const state=structuredClone(model.defaultState());
    state[field]=state[field].slice(0,3);
    delete state.nextLampNumber;
    for (const [i,lamp] of state[field].entries()) {
      delete lamp.number;
      lamp.id=['g28','entry','g1'][i];
      lamp.name='主燈';
      lamp.quantity=i+1;
    }
    state[counter]=123;
    return state;
  }
  check('8.6m1',name+'舊存檔依現有順序給號，保留原檔、各燈數量與同名燈',()=>{
    const before=oldFile(), text=JSON.stringify(before);
    const state=model.sanitize(before);
    assert.deepEqual(numbers(state[field]),[1,2,3]);
    assert.equal(state.nextLampNumber,4);
    assert.deepEqual(Array.from(state[field],x=>x.quantity),[1,2,3]);
    assert.equal(JSON.stringify(before),text);
    assert.equal(LampNumbers.label(state[field][1]),'2 號 主燈');
    assert.deepEqual(numbers(model.evaluate(state)[field]),[1,2,3]);
    const emptyName=model.defaultState()[field][0];
    assert.equal(LampNumbers.label(emptyName),'燈具 1');
  });
  check('8.6m2',name+'移除中間與最高燈號後重排、存讀、新增及批次增長均不補號',()=>{
    const initial=model.sanitize(oldFile());
    let after=remove(initial,'entry');
    assert.deepEqual(numbers(after[field]),[1,3]);
    after[field].reverse();
    after=model.sanitize(JSON.parse(JSON.stringify(after)));
    assert.deepEqual(numbers(after[field]),[3,1]);
    after=remove(after,'g1');
    const added=expand(after,3);
    assert.deepEqual(numbers(added[field]),[1,4,5]);
    assert.deepEqual(Array.from(added[field].slice(1),item=>item.name),['燈具 4','燈具 5']);
    assert.equal(added.nextLampNumber,6);
    assert.equal(added[field][1].id,'g123');
    const one=expand(added,1), full=expand(one,48);
    assert.equal(full[field][1].number,6);
    assert.equal(full[field].at(-1).number,52);
    assert.equal(full.nextLampNumber,53);
    assert.throws(()=>expand(full,49));
    assert.throws(()=>expand(full,-1));
    const cleared=expand(full,0), lastRemoved=remove(one,one[field][0].id);
    for (const [empty,prior] of [[cleared,full],[lastRemoved,one]]) {
      const reopened=model.sanitize(JSON.parse(JSON.stringify(empty)));
      assert.equal(reopened[field].length,0);
      assert.equal(reopened.nextLampNumber,prior.nextLampNumber);
      assert.equal(reopened[counter],prior[counter]);
      const grown=expand(reopened,2);
      assert.deepEqual(numbers(grown[field]),[prior.nextLampNumber,prior.nextLampNumber+1]);
      assert.equal(grown[field][0].id,'g'+prior[counter]);
      assert.equal(grown.nextLampNumber,prior.nextLampNumber+2);
    }
  });
  check('8.6m3',name+'可保留大燈號並拒絕衝突或無效燈號，耗盡號碼時原資料仍可開啟',()=>{
    const state=model.sanitize(oldFile());
    state[field][0].number=300001;
    state.nextLampNumber=500001;
    const grown=expand(state,4);
    assert.deepEqual(numbers(grown[field]),[300001,2,3,500001]);
    const badNumber=n=>{const bad=structuredClone(state);bad[field][1].number=n;return bad;};
    for(const n of [300001,0,-1,1.5,'3',Number.MAX_SAFE_INTEGER+1]) assert.throws(()=>model.sanitize(badNumber(n)));
    const exhausted=structuredClone(state);
    exhausted[field][0].number=Number.MAX_SAFE_INTEGER-1;
    exhausted.nextLampNumber=Number.MAX_SAFE_INTEGER;
    const saved=JSON.stringify(exhausted);
    assert.equal(model.sanitize(exhausted).nextLampNumber,Number.MAX_SAFE_INTEGER);
    assert.throws(()=>expand(exhausted,4),/燈號/);
    assert.equal(JSON.stringify(exhausted),saved);
  });
}
check('8.6m4','同名的 A、B 端及重疊位置提示用永久號辨識，保留實際端點 ID',()=>{
  let state=L.setLayout(L.setLampCount(L.defaultState(),2),'custom');
  const first=state.lamps[0],second=state.lamps[1];
  state=L.setLamp(L.setLamp(state,first.id,{name:'主燈'}),second.id,{name:'主燈'});
  const ports=L.endpoints(state);
  assert.equal(ports['lamp:'+first.id+':a'].label,'1 號 主燈 A 端');
  assert.equal(ports['lamp:'+second.id+':b'].label,'2 號 主燈 B 端');
  assert.throws(()=>L.moveLamp(state,first.id,{x:second.x,y:second.y}),/2 號 主燈/);
});
console.log(passed+' 項通過，'+failed+' 項未通過');
if (!passed || failed) process.exitCode=1;
