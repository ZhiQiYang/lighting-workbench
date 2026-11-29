
(function (root, factory) {
  'use strict';
  const commonJS = typeof module === 'object' && module.exports;
  const api = factory(commonJS ? require('./project.js') : root.LightingProject,
    commonJS ? require('../layout/layout-model.js') : root.LayoutModel,
    commonJS ? require('../layout/layout-view.js') : root.LayoutView,
    commonJS ? require('../space/model.js') : root.SpaceModel,
    commonJS ? require('../space/view.js') : root.SpaceView,
    commonJS ? require('./lamp-numbers.js') : root.LampNumbers, root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.ProjectIO = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (P, L, V, Space, SpaceView, LampNumbers, environment) {
  'use strict';
  const MAX_FILE_BYTES = 4000000;
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const escape = value => String(value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
  let previewSequence = 0;
  async function readFile(file) {
    if (!file) return null;
    if (!Number.isFinite(file.size) || file.size < 0 || file.size > MAX_FILE_BYTES) throw new Error('設定檔過大，請選工具匯出的 JSON（最多 4 MB）。');
    const text = await file.text();
    try { return JSON.parse(text); }
    catch (_) { throw new Error('設定檔不是有效的 JSON，請選工具匯出的專案檔。'); }
  }
  async function importFile(file, store) {
    const prepared = await prepareImport(file, store);
    return prepared ? applyImport(prepared, store) : null;
  }
  function snapshot(value) {
    // A no-op update reads a newer cross-tab save without making a revision.
    return P.sanitize(value && typeof value.update === 'function' && typeof value.get === 'function'
      ? value.update(project => project) : value);
  }
  function navigate(store, view, { href, intent, onUnavailable, environment: env = environment } = {}) {
    if (!['layout', 'simulator', 'space', 'panel'].includes(view)) throw new TypeError('請選擇有效的工作頁面。');
    let parent = null, show = null;
    try {
      parent = env.parent;
      const candidate = parent && parent.LightingProjectShow;
      if (typeof candidate === 'function') show = candidate;
    } catch (_) { /* A separate-origin parent cannot provide shared navigation. */ }
    // Only access to the parent is optional. A confirmed host navigation
    // failure must reach the caller, never fall through to a different file.
    if (show) { show.call(parent, view, intent); return true; }
    snapshot(store);
    if (!store.status.persistent) {
      onUnavailable?.('目前是獨立頁面且無法保存；請先匯出專案 JSON，再於完整 HTML 匯入。');
      return false;
    }
    env.location.href = href;
    return true;
  }
  function exportJSON(value) {
    const project = snapshot(value);
    return serializeProject(value?.forExport ? value.forExport(project) : project);
  }
  function fitsFile(text) {
    if (text.length<=MAX_FILE_BYTES/3) return true;
    if (text.length>MAX_FILE_BYTES) return false;
    let bytes=0;
    for (const char of text) {
      const n=char.codePointAt(0);
      bytes+=n<128?1:n<2048?2:n<=65535?3:4;
      if (bytes>MAX_FILE_BYTES) return false;
    }
    return true;
  }
  function serializeProject(project) {
    const data=P.toStoredProject(project);
    const pretty=JSON.stringify(data,null,2);
    if (fitsFile(pretty)) return pretty;
    const compact=JSON.stringify(data);
    if (fitsFile(compact) || !data.history) return compact;
    const {entries,cursor}=data.history;
    // A contiguous interval around the cursor preserves both directions.
    // Remove the oldest completed actions first, then the most distant redos.
    function omit(count) {
      const left=Math.min(count,cursor), end=entries.length-(count-left);
      if (left<end) data.history={entries:entries.slice(left,end),cursor:cursor-left};
      else delete data.history;
      return JSON.stringify(data);
    }
    let low=1, high=entries.length;
    while (low<high) {
      const middle=Math.floor((low+high)/2);
      if (fitsFile(omit(middle))) high=middle;
      else low=middle+1;
    }
    return omit(low);
  }
  function summary(project) {
    const p = P.sanitize(project), room = p.layout.room;
    return { lamps: p.layout.lamps.length, wires: p.layout.wires.length, width: room.width, depth: room.depth,
      obstacles: (room.obstacles || []).length, endAllowanceM: p.materials.endAllowanceM, lampDropM: p.materials.lampDropM,
      height: p.roomModel.height, openings: p.roomModel.openings.length, roomIssues: Space.issues(p.roomModel, room).length,
      hasPlanningDraft: Boolean(p.planningDraft), goalTargets: Object.keys(p.planningDraft?.draft?.targets || {}).length };
  }
  function differences(before, after) {
    const a = P.sanitize(before), b = P.sanitize(after), changes = [];
    const add = (kind, text) => changes.push({ kind, text });
    if (a.nColor !== b.nColor) {
      const name = color => color === 'black' ? '黑' : '白';
      add('neutral-color', '現場 N 線顏色由' + name(a.nColor) + '改為' + name(b.nColor) + '。');
    }
    if (!same(a.panel, b.panel)) add('panel', b.panel
      ? '配電盤將更新為 ' + b.panel.devices.length + ' 個元件、' + b.panel.wires.length + ' 條盤內導線，並載入其分路開關與燈具分配。'
      : '此專案未設定配電盤，匯入將移除現有盤內配置及燈具分路。');
    const position = item => '(' + item.x + ', ' + item.y + ') m';
    const ar = a.layout.room, br = b.layout.room;
    if (ar.width !== br.width || ar.depth !== br.depth) add('room', '房間尺寸：' + ar.width + ' × ' + ar.depth + ' → ' + br.width + ' × ' + br.depth + ' m');
    if (!same(ar.outline, br.outline)) add('outline', '房間輪廓已變更；請比對下方的牆面與凹角。');
    if (!same(ar.obstacles || [], br.obstacles || [])) add('obstacles', '柱／梁／避開區域的位置、大小或內容已變更。');
    const am = a.roomModel, bm = b.roomModel;
    if (am.height !== bm.height) add('room-model', '房間淨高：' + am.height + ' → ' + bm.height + ' m');
    if (am.wallThickness !== bm.wallThickness) add('room-model', '牆壁厚度：' + am.wallThickness + ' → ' + bm.wallThickness + ' m');
    if (!same(am.ceiling, bm.ceiling)) add('ceiling', '天花板的厚度或顏色已變更。');
    if (am.wallColor !== bm.wallColor || am.floorColor !== bm.floorColor) add('room-model', '牆壁或地板顏色已變更。');
    const previousOpenings = new Map(am.openings.map(item => [item.id, item])), nextOpenings = new Map(bm.openings.map(item => [item.id, item]));
    for (const item of am.openings) if (!nextOpenings.has(item.id)) add('opening-removed', '移除門窗：' + item.name);
    for (const item of bm.openings) {
      const old = previousOpenings.get(item.id);
      const wall = item.wallIndex === null ? '待指定牆面' : '牆面 ' + (item.wallIndex + 1);
      const detail = item.name + '（' + wall + '，' + item.width + ' × ' + item.height + ' m，距起點 ' + item.offset + ' m，離地 ' + item.sill + ' m）';
      if (!old) add('opening-added', '新增' + (item.type === 'door' ? '門' : '窗') + '：' + detail);
      else if (!same(old, item)) add('opening-changed', '門窗設定變更：' + detail);
    }
    if (Space.issues(bm, br).length) add('room-repair', '匯入後有門窗需要調整；資料會保留，請在「房間建模」檢查標示項目。');
    for (const [key, label] of [['box', '固定接線盒'], ['ic', 'IC']]) {
      if (a.layout[key].x !== b.layout[key].x || a.layout[key].y !== b.layout[key].y) add('position', label + '位置：' + position(a.layout[key]) + ' → ' + position(b.layout[key]));
    }
    for (const [key, label, displayName] of [['lamps', '燈具', LampNumbers.label], ['junctions', '分線點', item => item.name]]) {
      const previous = new Map(a.layout[key].map(item => [item.id, item])), upcoming = new Map(b.layout[key].map(item => [item.id, item]));
      for (const item of a.layout[key]) if (!upcoming.has(item.id)) add('removed', '移除' + label + '：' + displayName(item));
      for (const item of b.layout[key]) {
        const old = previous.get(item.id), name = displayName(item);
        if (!old) { add('added', '新增' + label + '：' + name + ' ' + position(item)); continue; }
        if (old.x !== item.x || old.y !== item.y) add('position', name + '位置：' + position(old) + ' → ' + position(item));
        if (old.number !== item.number) {
          const change = old.name === item.name ? '燈號變更' : '燈號與名稱變更';
          add('lamp-number', change + '：' + displayName(old) + ' → ' + name);
        } else if (old.name !== item.name) add('name', label + '改名：' + displayName(old) + ' → ' + name);
        if (old.quantity !== item.quantity || old.watts !== item.watts) add('load', name + '的數量或功率已變更。');
      }
    }
    const aPorts = L.endpoints(a.layout), bPorts = L.endpoints(b.layout);
    const pair = wire => [wire.from, wire.to].sort().join('|');
    const wireLabel = (wire, ports) => (ports[wire.from]?.label || wire.from) + ' ↔ ' + (ports[wire.to]?.label || wire.to);
    const remaining = new Set(b.layout.wires);
    const unmatched = [];
    for (const wire of a.layout.wires) {
      const match = [...remaining].find(candidate => pair(candidate) === pair(wire));
      if (!match) { unmatched.push(wire); continue; }
      remaining.delete(match);
      const nextBends = wire.from === match.from ? match.bends : [...match.bends].reverse();
      if (!same(wire.bends, nextBends) || wire.color !== match.color) add('route', '線路路徑／顏色：' + wireLabel(match, bPorts));
      const keptBefore = wire.routeOrigin === 'manual' && wire.bends.length > 0;
      const keptAfter = match.routeOrigin === 'manual' && match.bends.length > 0;
      if (keptBefore !== keptAfter) add('route-protection', wireLabel(match, bPorts) +
        (keptAfter ? '：使用建議走線時會保留手動轉折。' : '：使用建議走線時可重新規劃路徑。'));
    }
    for (const wire of unmatched) {
      const changed = [...remaining].find(candidate => candidate.id === wire.id);
      if (changed) { remaining.delete(changed); add('rewired', '改接：' + wireLabel(wire, aPorts) + ' → ' + wireLabel(changed, bPorts)); }
      else add('wire-removed', '移除導線：' + wireLabel(wire, aPorts));
    }
    for (const wire of remaining) add('wire-added', '新增導線：' + wireLabel(wire, bPorts));
    if (a.layout.profileId !== b.layout.profileId) add('profile', 'IC 型號：' + a.layout.profileId + ' → ' + b.layout.profileId);
    if (Boolean(a.layout.box.hasLive) !== Boolean(b.layout.box.hasLive)) add('supply', '固定接線盒的常電火線設定已變更。');
    if (a.layout.stageIndex !== b.layout.stageIndex || a.layout.powerOn !== b.layout.powerOn) add('preview', '目前測試的段位或牆壁開關狀態已變更。');
    if (!same(a.powerCycle, b.powerCycle)) {
      const change = b.powerCycle ? '將載入第 ' + (b.powerCycle.stageIndex + 1) + ' 段的斷電紀錄，下次開啟會依該次斷電時間判斷段位。'
        : b.layout.powerOn ? '將清除先前的斷電換段紀錄。' : '將清除斷電紀錄，下次開啟會維持目前段位。';
      add('power-cycle', change);
    }
    if (!same(a.switching, b.switching)) add('switching', '關開換段的時間或超時規則已變更。');
    if (!same(a.materials, b.materials)) add('materials', '備料的預留／落差設定已變更。');
    if (a.layout.layoutType !== b.layout.layoutType || !same(a.layout.placement, b.layout.placement)) add('placement', '排燈方式或距牆／燈距設定已變更。');
    if (!same(a.planningDraft, b.planningDraft)) add('draft', b.planningDraft ? '將載入未套用的亮滅目標草稿；實際接線不會自動套用。' : '即將載入的專案沒有未套用目標草稿。');
    return changes;
  }
  function renderPreview(project, namespace) {
    const clean = P.sanitize(project), state = clean.layout, layout = V.measure(520, state), result = P.evaluateLayout(clean);
    const prefix = String(namespace).replace(/[^a-z0-9_-]/gi, '') + '-';
    const body = V.render({ state, result, layout, nColor: clean.nColor, showPotential: true })
      .replace(/\srole="button"|\stabindex="[^"]*"/g, '')
      .replace(/\bid="([^"]+)"/g, (_, id) => 'id="' + prefix + id + '"')
      .replace(/url\(#([^)]+)\)/g, (_, id) => 'url(#' + prefix + id + ')');
    const model = SpaceView.render(state.room, clean.roomModel, { width: 520, height: 350, nColor: clean.nColor, ceiling: 'cutaway', showDimensions: true, showLamps: true, lamps: result.lamps })
      .replace(/\srole="button"|\stabindex="[^"]*"|\sdata-space-(?:wall|opening)="[^"]*"/g, '');
    return '<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="實際房間、燈位與接線預覽" viewBox="0 0 ' + layout.width + ' ' + layout.height + '">' + body + '</svg>' +
      '<details class="project-import-model"><summary>查看房間高度與門窗模型</summary>' + model + '</details>';
  }
  function prepareRawImport(raw, store) {
    const before = snapshot(store);
    const project = raw && raw.format === P.FORMAT ? P.sanitize(raw)
      : raw && Array.isArray(raw.lamps) ? P.fromLayout(raw) : P.fromGraph(raw, before);
    P.checkImportRevision(project.revision);
    return { project, before, summary: summary(project), expectedCurrent: P.revisionKey(before),
      legacyWiring: !(raw && (raw.format === P.FORMAT || Array.isArray(raw.lamps))) };
  }
  async function prepareImport(file, store) {
    if (!file) return null;
    return { ...prepareRawImport(await readFile(file), store), fileName: file.name || '未命名 JSON' };
  }
  function applyImport(prepared, store) {
    if (!prepared) return null;
    return store.importProject(prepared.project, prepared.expectedCurrent);
  }
  function importUndoStatus(store) { return store.importUndoStatus(); }
  function importUndo(store) { return store.importUndo(); }
  function restoreImport(store, expectedCurrent) { return store.restoreImport(expectedCurrent); }

  // Both views use one review flow. The store owns the full-project checkpoint;
  // this dialog owns only a temporary review and never writes before Confirm.
  function createImportUI({ getStore, onApplied, onError = () => {}, beforeReview = proceed => proceed(), beforeApply = proceed => proceed(), document = environment.document }) {
    const dialog = document.createElement('dialog');
    dialog.className = 'project-import-dialog';
    dialog.setAttribute('aria-labelledby', 'project-import-title');
    dialog.innerHTML = '<div class="project-import-heading"><h2 id="project-import-title"></h2><button type="button" data-import-action="close" aria-label="關閉匯入預覽">關閉</button></div>' +
      '<p class="project-import-source" data-import-source></p>' +
      '<div class="project-import-summaries"><section class="project-import-summary"><h3>目前專案</h3><p data-import-current></p><div class="project-import-preview" data-import-current-preview></div></section>' +
      '<section class="project-import-summary"><h3 data-import-target-title></h3><p data-import-target></p><div class="project-import-preview" data-import-target-preview></div></section></div>' +
      '<section class="project-import-differences" aria-labelledby="project-import-differences-title"><h3 id="project-import-differences-title">將變更的內容</h3><div data-import-differences></div></section>' +
      '<p class="project-import-impact" data-import-impact></p><p class="project-import-error" data-import-error role="alert" hidden></p>' +
      '<div class="project-import-actions"><button type="button" data-import-action="close">取消</button><button type="button" data-import-action="refresh" hidden>重新預覽</button>' +
      '<button type="button" class="primary" data-import-action="confirm"></button></div>';
    document.body.appendChild(dialog);
    const find = selector => dialog.querySelector(selector), action = name => find('[data-import-action="' + name + '"]');
    let review = null, opener = null, request = 0;
    const previewId = 'project-import-' + (++previewSequence);
    function describe(project) {
      const s = summary(project);
      return s.width + ' × ' + s.depth + ' m · 淨高 ' + s.height + ' m · ' + s.openings + ' 個門窗 · ' + s.lamps + ' 組燈具 · ' + s.wires + ' 條導線 · ' + s.obstacles + ' 個避開區域。端點預留 ' + s.endAllowanceM + ' m，燈具預設落差 ' + s.lampDropM + ' m。' + (s.roomIssues ? '有門窗需要調整。' : '') + (s.hasPlanningDraft ? '包含未套用的目標草稿。' : '');
    }
    function refresh() {
      const store = getStore();
      if (review.kind === 'import') review.prepared = prepareRawImport(review.raw, store);
      else {
        snapshot(store);
        review.prepared = importUndo(store);
        if (!review.prepared.available) throw new Error('目前沒有可撤回的匯入；專案可能已在其他頁面替換。');
      }
      const p = review.prepared, restoring = review.kind === 'restore';
      const current = restoring ? p.current : p.before, target = restoring ? p.before : p.project;
      find('#project-import-title').textContent = restoring ? '撤回上次匯入' : '匯入整份共用專案';
      find('[data-import-source]').textContent = '來源：' + (restoring ? '匯入前的共用專案快照' : review.fileName);
      find('[data-import-target-title]').textContent = restoring ? '將還原的專案' : '即將匯入的專案';
      find('[data-import-current]').textContent = describe(restoring ? p.current : p.before);
      find('[data-import-target]').textContent = describe(restoring ? p.before : p.project);
      find('[data-import-current-preview]').innerHTML = renderPreview(current, previewId + '-current');
      find('[data-import-target-preview]').innerHTML = renderPreview(target, previewId + '-target');
      const changes = differences(current, target);
      find('[data-import-differences]').innerHTML = changes.length
        ? '<ul>' + changes.map(change => '<li data-difference="' + change.kind + '">' + escape(change.text) + '</li>').join('') + '</ul>'
        : '<p>房間、燈位、接線與使用設定相同。' + (restoring
          ? '確認撤回後會清除這個匯入還原點。' : '確認後仍會載入這份專案，並建立匯入還原點。') + '</p>';
      find('[data-import-impact]').textContent = restoring
        ? '將還原匯入前的房間、門窗、天花板、燈位、接線、配電盤、備料與開關設定，四頁一起更新。' + (p.changed ? '匯入後已有修改；確認還原會一併放棄這些修改。需要保留時請先取消並下載目前專案。' : '') + '還原後會清除這個匯入還原點。'
        : (p.legacyWiring ? '這是舊版接線檔；將保留目前房間、相符燈位與備料設定，匯入接線。現場 N 線色沿用目前專案。' : '將替換目前房間、門窗、天花板、燈位、接線、配電盤、備料與開關設定。') + '四頁一起更新，原本的復原紀錄會清除。這次開啟期間可用「撤回上次匯入」還原；重新開啟後不保留還原點。';
      if (store.status?.embeddedProjectId && store.status.embeddedProjectId !== target.id) {
        find('[data-import-impact]').textContent += ' 這份 HTML 綁定原專案。要在下次繼續目前載入的專案，請在確認後從「檔案」下載完整 HTML，之後開啟新下載的檔案。';
      }
      action('confirm').textContent = restoring ? (p.changed ? '放棄後續修改並還原' : '還原匯入前專案') : '替換目前共用專案';
      action('confirm').disabled = false; action('refresh').hidden = true; find('[data-import-error]').hidden = true;
    }
    function close() { request++; if (dialog.open) dialog.close(); }
    function show() {
      refresh(); opener = document.activeElement;
      if (!dialog.open) dialog.showModal();
      action('close').focus();
    }
    function confirm(expectedReview) {
      if (review !== expectedReview) return;
      try {
        const kind = review.kind, p = review.prepared, store = getStore();
        const next = kind === 'import' ? applyImport(p, store) : restoreImport(store, p.expectedCurrent);
        close(); onApplied(next, { kind });
      } catch (error) {
        action('confirm').disabled = true; action('refresh').hidden = false;
        find('[data-import-error]').textContent = error.message; find('[data-import-error]').hidden = false;
      }
    }
    dialog.addEventListener('close', () => { review = null; if (opener?.isConnected) opener.focus({ preventScroll: true }); });
    dialog.addEventListener('click', event => {
      const button = event.target.closest('[data-import-action]');
      if (!button || !review) return;
      const name = button.dataset.importAction;
      if (name === 'close') { close(); return; }
      try {
        if (name === 'refresh') { refresh(); return; }
        if (name !== 'confirm') return;
        const expectedReview = review;
        beforeApply(() => confirm(expectedReview));
      } catch (error) {
        action('confirm').disabled = true; action('refresh').hidden = false;
        find('[data-import-error]').textContent = error.message; find('[data-import-error]').hidden = false;
      }
    });
    return {
      async review(file) {
        if (!file) return;
        const sequence = ++request;
        try {
          const raw = await readFile(file);
          if (sequence !== request) return;
          // Reading can take time. The owning page rechecks any drafts made
          // while the file was loading before it opens a replacement preview.
          beforeReview(() => {
            if (sequence !== request) return;
            try { review = { kind: 'import', raw, fileName: file.name || '未命名 JSON' }; show(); }
            catch (error) { review = null; onError(error); }
          });
        } catch (error) { if (sequence === request) onError(error); }
      },
      restore() {
        try { request++; review = { kind: 'restore' }; show(); }
        catch (error) { review = null; onError(error); }
      }, close
    };
  }
  function downloadBlob(blob, filename, env = environment) {
    const url = env.URL.createObjectURL(blob), link = env.document.createElement('a');
    try {
      link.href = url; link.download = filename;
      env.document.body.appendChild(link); link.click();
    } finally {
      link.remove();
      env.setTimeout(() => env.URL.revokeObjectURL(url), 2000);
    }
  }
  function downloadJSON(value, env = environment) {
    const current = snapshot(value), exported = value?.forExport ? value.forExport(current) : current;
    downloadBlob(new env.Blob([serializeProject(exported)], { type: 'application/json;charset=utf-8' }), 'lighting-project.json', env);
    if (value && typeof value.markExported === 'function') value.markExported(current, exported);
    return exported;
  }
  function downloadStorageRecovery(store, env = environment) {
    const report = store.storageRecovery();
    const [entry] = report.entries;
    if (report.entries.length === 1 && entry.kind === 'before-legacy') {
      downloadBlob(new env.Blob([entry.raw], { type: 'application/json;charset=utf-8' }), 'lighting-project-before-choice.json', env);
      return;
    }
    downloadBlob(new env.Blob([JSON.stringify(report, null, 2)], { type: 'application/json;charset=utf-8' }), 'lighting-storage-recovery.json', env);
  }
  return Object.freeze({ MAX_FILE_BYTES, readFile, importFile, snapshot, navigate, exportJSON, downloadBlob, downloadJSON, downloadStorageRecovery,
    summary, differences, renderPreview, prepareImport, applyImport, importUndoStatus, importUndo, restoreImport, createImportUI });
});
