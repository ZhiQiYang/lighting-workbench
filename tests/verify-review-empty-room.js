const assert = require('node:assert/strict');
const {loadProjectModels} = require('./review-model');
const {reportChecks} = require('./suite-result');
const {LayoutModel, GraphModel} = loadProjectModels(process.argv[2]);
const results = [];
for (const [label, model, field, count, remove, nextId] of [
  ['布局', LayoutModel, 'lamps', LayoutModel.setLampCount, LayoutModel.removeLamp, 'nextLampId'],
  ['接線圖', GraphModel, 'groups', GraphModel.setGroupCount, GraphModel.removeGroup, 'nextId'],
]) {
  try {
    const empty = count(model.defaultState(), 0);
    assert.equal(model.evaluate(model.sanitize(empty))[field].length, 0);
    empty[nextId] = 1;
    empty.nextLampNumber = 1;
    const first = count(empty, 1);
    assert.equal(first[field][0].id, 'g1');
    assert.equal(first[field][0].number, 1);
    const lastRemoved = remove(first, first[field][0].id);
    assert.equal(model.evaluate(lastRemoved)[field].length, 0);
    assert.equal(count(lastRemoved, 1)[field][0].number, 2);
    assert.throws(() => count(empty, -1));
    assert.throws(() => count(empty, 49));
    console.log('PASS 8.10z',label,'空房可儲存、評估、加入第一盞及刪回空房，保留燈號');
    results.push(true);
  } catch (error) {
    console.error('FAIL 8.10z', label, error.message);
    results.push(false);
  }
}
process.exitCode = reportChecks(results);
