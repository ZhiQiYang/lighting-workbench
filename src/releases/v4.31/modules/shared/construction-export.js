
function downloadConstructionDocument(model) {
  const doc = document.implementation.createHTMLDocument('照明施工圖');
  doc.documentElement.lang = 'zh-Hant';
  const charset = doc.createElement('meta');
  charset.setAttribute('charset', 'utf-8');
  const viewport = doc.createElement('meta');
  viewport.name = 'viewport';
  viewport.content = 'width=device-width, initial-scale=1';
  const theme = document.getElementById('construction-viewer-theme');
  if (!theme) throw new Error('施工圖樣式未載入，請重新整理再下載。');
  const style = doc.createElement('style');
  style.textContent = theme.textContent;
  doc.head.prepend(charset, viewport);
  doc.head.append(style);

  const root = doc.createElement('main');
  root.id = 'construction-viewer';
  const data = doc.createElement('script');
  data.type = 'application/json';
  data.id = 'construction-data';
  const downloadedAt = model.exportedAt || new Date().toISOString();
  data.textContent = JSON.stringify({model, downloadedAt}).replace(/</g, '\\u003c');
  doc.body.append(root, data);

  const neutral = document.querySelector('script[data-project-module="shared/neutral-wire.js"]');
  if (!neutral) throw new Error('施工圖線色元件未載入，請重新整理再下載。');
  const wireStyle = doc.createElement('script');
  wireStyle.textContent = neutral.textContent;
  const viewer = doc.createElement('script');
  viewer.textContent = [
    "(function () { 'use strict';",
    constructionPlan.toString(),
    mountConstruction.toString(),
    "const {model, downloadedAt} = JSON.parse(document.getElementById('construction-data').textContent);",
    "mountConstruction(document.getElementById('construction-viewer'), model, {standalone: true, downloadedAt});",
    '})();'
  ].join('\n');
  doc.body.append(wireStyle, viewer);
  const file = new Blob(['<!doctype html>\n', doc.documentElement.outerHTML], {type: 'text/html;charset=utf-8'});
  window.ProjectIO.downloadBlob(file, '照明施工圖.html');
}
