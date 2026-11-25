const assert = require('node:assert/strict');
const path = require('node:path');
const { loadProjectModels } = require('./review-model');
const { reportChecks } = require('./suite-result');

// Open real v4.29 and current project stores against the same origin. Storage
// events are deliberately delayed: a user can confirm before another tab's
// event is delivered, so the commit must re-read the actual stored values.
const legacyModels = loadProjectModels(path.join(__dirname, '../app/lighting-layout-v4.29-construction.html'));
const currentModels = loadProjectModels(process.argv[2]);
const legacy = legacyModels.LightingProject;
const current = currentModels.LightingProject;
let clock;
class TestDate extends Date {
  static now() { return clock; }
}
legacyModels.Date = currentModels.Date = TestDate;

class SharedStorage {
  data = new Map();
  reject = null;
  denied = [];
  get length() { return this.data.size; }
  key(index) { return [...this.data.keys()][index] ?? null; }
  getItem(key) { return this.data.get(key) ?? null; }
  setItem(key, value) {
    if (this.reject?.(key)) {
      this.denied.push(key);
      const error = new Error('test storage is full');
      error.name = 'QuotaExceededError';
      throw error;
    }
    this.data.set(key, String(value));
  }
  removeItem(key) { this.data.delete(key); }
}

function edit(model, store, name) {
  clock += 1000;
  return store.update(project => model.renameRoom(project, project.activeRoomId, name));
}
function room(project) { return project.rooms.find(item => item.id === project.activeRoomId).name; }
function fixture() {
  clock = 1700000000000;
  const storage = new SharedStorage();
  const stores = [];
  function open(model, initialProject) {
    const store = model.open({ storage, initialProject, isHost: true });
    stores.push(store);
    return store;
  }
  const oldTab = open(legacy);
  const original = edit(legacy, oldTab, '共同起點');
  const newTab = open(current);
  assert.equal(newTab.get().id, original.id, '第一遍應真實遷移同一個舊專案');
  const v7 = edit(current, newTab, '新版初稿');
  const v6 = edit(legacy, oldTab, '舊版後來修改');
  const keys = model => [model.STORAGE, model.STORAGE + ':project:' + original.id];
  const raw = model => keys(model).map(key => storage.getItem(key));
  for (const [model, source] of [[current, v7], [legacy, v6]]) {
    for (const text of raw(model)) {
      const saved = JSON.parse(text);
      assert.equal(saved.id, original.id);
      assert.equal(room(saved), room(source));
      assert.equal(saved.updatedAt, source.updatedAt);
    }
  }
  assert.ok(v6.updatedAt > v7.updatedAt);
  return { storage, open, keys, raw, v6, v7, close: () => stores.forEach(store => store.destroy()) };
}
function prompt(store, f, newestLegacy = f.v6) {
  assert.equal(typeof store.saveConflict, 'function', '兩份實際存檔都存在，但新版沒有可確認的版本分歧');
  const value = store.saveConflict();
  assert.ok(value?.token, '應顯示可確認的新版／舊版選項');
  assert.equal(value.current.version, f.v7.schemaVersion);
  assert.equal(value.legacy.version, newestLegacy.schemaVersion);
  assert.equal(value.legacy.revision, newestLegacy.revision);
  assert.equal(value.legacy.updatedAt, newestLegacy.updatedAt);
  return value;
}

const results = [];
function check(text, run) {
  let f;
  try {
    f = fixture();
    run(f);
    results.push(true);
    console.log('PASS', text);
  } catch (error) {
    results.push(false);
    console.error('FAIL', text, error.message);
  } finally { f?.close(); }
}

check('8.7r0 兩個真實版本在公用與專案位置分別保存不同房名，新版初次開啟不改寫舊稿', f => {
  const before = f.raw(legacy);
  const tab = f.open(current);
  assert.equal(room(tab.get()), '新版初稿');
  assert.deepEqual(f.raw(legacy), before);
});
for (const scoped of [false, true]) {
  const scope = scoped ? '專案' : '公用';
  check('8.7r1 ' + scope + '：對話開啟後另一分頁改了新版，不可用過期選項採用舊稿', f => {
    const tab = f.open(current, scoped ? f.v7 : undefined);
    const shown = prompt(tab, f);
    const peer = f.open(current, scoped ? undefined : f.v7);
    const edited = edit(current, peer, '另一頁的新版進度');
    const before = f.raw(current), old = f.raw(legacy);
    assert.throws(() => tab.resolveSaveConflict(shown.token, 'legacy'));
    assert.deepEqual(f.raw(current), before);
    assert.deepEqual(f.raw(legacy), old);
    assert.equal(room(f.open(current).get()), room(edited));
  });
  check('8.7r2 ' + scope + '：對話開啟後舊版再次編輯，過期的保留選項不可確認新一輪分歧', f => {
    const tab = f.open(current, scoped ? f.v7 : undefined);
    const shown = prompt(tab, f);
    const peer = f.open(legacy, scoped ? undefined : f.v6);
    const edited = edit(legacy, peer, '另一頁的舊版進度');
    const before = f.raw(current), old = f.raw(legacy);
    assert.throws(() => tab.resolveSaveConflict(shown.token, 'current'));
    assert.deepEqual(f.raw(current), before);
    assert.deepEqual(f.raw(legacy), old);
    assert.notEqual(prompt(f.open(current), f, edited).token, shown.token);
  });
  check('8.7r3 ' + scope + '：保留新版後重開記得選擇，舊版另有新進度才重新詢問', f => {
    const tab = f.open(current, scoped ? f.v7 : undefined);
    const old = f.raw(legacy);
    tab.resolveSaveConflict(prompt(tab, f).token, 'current');
    const reopened = f.open(current, scoped ? f.v7 : undefined);
    assert.equal(room(reopened.get()), room(f.v7));
    assert.equal(reopened.saveConflict(), null);
    assert.deepEqual(f.raw(legacy), old);
    const peer = f.open(legacy, scoped ? undefined : f.v6);
    const edited = edit(legacy, peer, '保留新版後的舊版編輯');
    const again = f.open(current, scoped ? f.v7 : undefined);
    assert.equal(room(again.get()), room(f.v7));
    prompt(again, f, edited);
  });
}

check('8.7r5 已開著選擇時，另一分頁將公用工作區切換到別案，不能覆寫任何一案', f => {
  const tab = f.open(current);
  const shown = prompt(tab, f);
  const peer = f.open(current);
  const other = current.fromLayout(currentModels.LayoutModel.defaultState());
  clock += 1000;
  const switched = peer.replace(current.renameRoom(other, other.activeRoomId, '另一案的房間'));
  assert.notEqual(switched.id, f.v7.id);
  const before = f.raw(current), old = f.raw(legacy);
  assert.throws(() => tab.resolveSaveConflict(shown.token, 'legacy'));
  assert.deepEqual(f.raw(current), before);
  assert.deepEqual(f.raw(legacy), old);
  assert.equal(f.open(current).get().id, switched.id);
  const original = f.open(current, f.v7);
  assert.equal(room(original.get()), room(f.v7));
  prompt(original, f);
});
check('8.7r6 兩個分頁同時看到選擇，第一個保留新版後第二個不得依舊提示覆寫', f => {
  const first = f.open(current), second = f.open(current, f.v7);
  const approved = prompt(first, f), stale = prompt(second, f);
  first.resolveSaveConflict(approved.token, 'current');
  const before = f.raw(current), old = f.raw(legacy);
  assert.throws(() => second.resolveSaveConflict(stale.token, 'legacy'));
  assert.deepEqual(f.raw(current), before);
  assert.deepEqual(f.raw(legacy), old);
  assert.equal(f.open(current).saveConflict(), null);
});
check('8.7r7 原先顯示 v6，比它更晚的真實 v5 舊版編輯也會讓過期選擇失效', f => {
  const v5Models = loadProjectModels(path.join(__dirname, '../app/lighting-layout-v4.27-rcd.html'));
  v5Models.Date = TestDate;
  const edition = v5Models.LightingProject;
  const tab = f.open(current);
  const shown = prompt(tab, f);
  const snapshot = edition.fromLayout(v5Models.LayoutModel.demoState());
  snapshot.id = f.v7.id;
  const oldTab = f.open(edition, snapshot);
  clock += 1000;
  const newest = oldTab.update(project => { project.layout.lamps[0].name = '在 v5 最後修改的燈具'; });
  const before = f.raw(current), v6 = f.raw(legacy), v5 = f.raw(edition);
  assert.throws(() => tab.resolveSaveConflict(shown.token, 'current'));
  assert.deepEqual(f.raw(current), before);
  const reopened = f.open(current);
  const revised = prompt(reopened, f, newest);
  assert.notEqual(revised.token, shown.token);
  clock += 1000;
  reopened.resolveSaveConflict(revised.token, 'legacy');
  assert.equal(f.open(current).get().layout.lamps[0].name, newest.layout.lamps[0].name);
  assert.deepEqual(f.raw(legacy), v6);
  assert.deepEqual(f.raw(edition), v5);
});

for (const [name, choice, reject] of [
  ['保留選擇的紀錄無法寫入', 'current', () => true],
  ['採用前的新版備份無法寫入', 'legacy', () => true],
  ['公用新版位置無法寫入', 'legacy', (key, f) => key === f.keys(current)[0]],
  ['新版專案封存位置無法寫入', 'legacy', (key, f) => key === f.keys(current)[1]],
]) {
  check('8.7r4 ' + name + '：保留兩份原稿，重開後可重試', f => {
    const tab = f.open(current);
    const shown = prompt(tab, f);
    const before = f.raw(current), old = f.raw(legacy);
    f.storage.reject = key => reject(key, f);
    assert.throws(() => tab.resolveSaveConflict(shown.token, choice));
    assert.ok(f.storage.denied.length > 0, '必須實際碰到模擬的容量錯誤');
    assert.deepEqual(f.raw(current), before);
    assert.deepEqual(f.raw(legacy), old);
    assert.equal(room(tab.get()), room(f.v7));
    f.storage.reject = null;
    const reopened = f.open(current);
    const retry = prompt(reopened, f);
    clock += 1000;
    reopened.resolveSaveConflict(retry.token, choice);
    const finalTab = f.open(current);
    assert.equal(finalTab.saveConflict(), null);
    assert.equal(room(finalTab.get()), room(choice === 'legacy' ? f.v6 : f.v7));
    assert.deepEqual(f.raw(legacy), old);
    if (choice === 'legacy') {
      const backup = finalTab.storageRecovery().entries.find(entry => entry.kind === 'before-legacy');
      assert.ok(backup?.raw, '再次開啟仍能取回採用舊版前的新版內容');
      assert.deepEqual(JSON.parse(backup.raw), JSON.parse(before[0]));
      assert.ok(finalTab.get().revision > Math.max(f.v6.revision, f.v7.revision));
    }
  });
}
check('8.7r8 寫入途中儲存空間持續拒寫，恢復後重新開啟不能把半次選擇當作成功', f => {
  const tab = f.open(current), shown = prompt(tab, f);
  const old = f.raw(legacy), before = f.raw(current);
  let unavailable = false;
  f.storage.reject = key => {
    if (key === current.STORAGE) unavailable = true;
    return unavailable;
  };
  assert.throws(() => tab.resolveSaveConflict(shown.token, 'legacy'));
  assert.ok(f.storage.denied.includes(current.STORAGE));
  f.storage.reject = null;
  const reopened = f.open(current);
  assert.equal(room(reopened.get()), room(f.v7), '曾經回報失敗的採用，不可在重開時無聲生效');
  assert.deepEqual(f.raw(legacy), old);
  const retry = prompt(reopened, f);
  clock += 1000;
  reopened.resolveSaveConflict(retry.token, 'legacy');
  const recovered = f.open(current).storageRecovery().entries.find(row => row.kind === 'before-legacy');
  assert.deepEqual(JSON.parse(recovered.raw), JSON.parse(before[0]));
});
process.exitCode = reportChecks(results);
