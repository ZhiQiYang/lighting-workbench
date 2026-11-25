const assert = require('node:assert/strict');
const {readFile} = require('node:fs/promises');

// Exercise the failure route on the same two real files used by the version
// chooser tests. Reload restores the write method and the original choice.
async function verifySaveChoiceRecovery({page,activate,current}, {onError} = {}) {
  const dialog = page.locator('dialog[data-save-conflict][open]');
  const allSaves = () => page.evaluate(() => Object.fromEntries(Object.entries(localStorage)));
  const before = await allSaves();
  await dialog.waitFor();
  assert.equal(await dialog.locator('[data-conflict-rescue]').isVisible(), false);
  try {
    await page.evaluate(() => {
      const setItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key,value) {
        if (key.endsWith(':legacy-choices')) throw new DOMException('空間不足', 'QuotaExceededError');
        return setItem.call(this,key,value);
      };
    });
    await activate(dialog.locator('[data-conflict-choice="legacy"]'));
    const rescue = dialog.locator('[data-conflict-rescue]');
    await rescue.waitFor();
    assert.match(await dialog.locator('[role=alert]').innerText(), /儲存|空間/);
    assert.match(await rescue.innerText(), /下次開啟仍會詢問/);
    if (onError) await onError(page);
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      activate(rescue.locator('[data-conflict-download]'))
    ]);
    assert.equal(download.suggestedFilename(),'lighting-project.json');
    assert.deepEqual(JSON.parse(await readFile(await download.path(),'utf8')),JSON.parse(current));
    await activate(rescue.locator('[data-conflict-defer]'));
    await dialog.waitFor({state:'hidden'});
    const saved = await page.evaluate(() => LightingProjectHost.get());
    assert.equal(saved.rooms.find(room => room.id === saved.activeRoomId).name,
      JSON.parse(current).rooms.find(room => room.id === saved.activeRoomId).name);
    assert.deepEqual(await allSaves(),before,'暫用或下載不可改寫任何存檔或裁決紀錄');
  } finally {
    await page.reload({waitUntil:'domcontentloaded'});
  }
  await dialog.waitFor();
  assert.equal(await dialog.locator('[data-conflict-rescue]').isVisible(), false);
  assert.deepEqual(await allSaves(), before,'重新打開應再次詢問而不更動原檔');
}

module.exports = {verifySaveChoiceRecovery};
