(function () {
  'use strict';
  function currentView() {
    const view = document.documentElement.dataset.initialView;
    if (['layout', 'simulator', 'space', 'panel'].includes(view)) return view;
    if (document.getElementById('panel-board')) return 'panel';
    return document.getElementById('space-viewport') ? 'space' : document.getElementById('board') ? 'simulator' : 'layout';
  }
  function staticSvg(body, size, layout, label) {
    const prefix = 'saved-preview-' + size.name + '-';
    const markup = body.replace(/\srole="button"|\stabindex="[^"]*"|\saria-pressed="[^"]*"/g, '')
      .replace(/\sid="([^"]+)"/g, (_, id) => ' id="' + prefix + id + '"')
      .replace(/url\(#([^)]+)\)/g, (_, id) => 'url(#' + prefix + id + ')');
    return '<svg xmlns="http://www.w3.org/2000/svg" class="preview-' + size.name + '" role="img" aria-label="' + label +
      '" viewBox="0 0 ' + layout.width + ' ' + layout.height + '">' + markup + '</svg>';
  }
  function downloadDocument(doc, project, view, organized) {
    const data = doc.querySelector('#project-initial-state');
    if (!data) throw new Error('共用檔案未完整載入，請重新整理後再下載。');
    project = window.LightingProject.sanitize(project);
    data.textContent = JSON.stringify(window.LightingProject.toStoredProject(project)).replace(/</g, '\\u003c');
    doc.documentElement.dataset.initialSource = 'embedded';
    // Open editable copies on the layout. The saved source view remains available
    // as a static drawing if the recipient's browser cannot run the workbench.
    doc.documentElement.dataset.initialView = 'layout';
    doc.documentElement.dataset.circuitOrganized = String(organized);
    const ownIds = ['host-error','host-fallback','layout-frame','simulator-frame','space-frame','panel-frame','project-initial-state','layout-document','simulator-document','space-document','panel-document'];
    // Repeated downloads reset the non-script preview as well as live frames.
    doc.querySelectorAll('iframe').forEach(frame => { frame.removeAttribute('srcdoc');frame.hidden=true;if(!ownIds.includes(frame.id))frame.remove(); });
    doc.querySelectorAll('script').forEach(script => {if(script.hasAttribute('src') || !script.hasAttribute('data-project-bundle') && !ownIds.includes(script.id))script.remove();});
    [...doc.body.children].forEach(el=>{if(!ownIds.includes(el.id) && !el.hasAttribute('data-project-bundle'))el.remove();});
    [...doc.documentElement.children].forEach(el=>{if(!['HEAD','BODY'].includes(el.tagName))el.remove();});
    const fallback=doc.querySelector('#host-fallback'), preview=doc.querySelector('#project-preview'), state=project.layout;
    fallback.hidden=false;doc.querySelector('#host-error').hidden=true;
    if(preview && window.LayoutView && window.LayoutModel){
      const result=window.LightingProject.evaluateLayout(project), layoutView=window.LayoutView;
      let graph, diagram, electrical;
      if (view === 'simulator') {
        graph = window.LightingProject.toGraph(project);
        diagram = window.CircuitView.diagramWires(graph, state, { organized });
        electrical = window.LightingProject.graphResults(project);
      }
      const panel = view === 'panel' ? project.panel || window.PanelModel.createDefault([]) : null;
      const drawings=panel ? window.PanelGraphics.preview(panel,window.LightingProject.panelRoomLoads(project),project.nColor) : [{name:'mobile',width:360},{name:'desktop',width:1000}].map(size=>{
        if (view === 'simulator') {
          const circuit = window.CircuitView;
          const layout = circuit.measure(size.width, diagram.groups, diagram.junctions, diagram.links, { organized });
          const body = circuit.render({ layout, organized, nColor: project.nColor, inputWires: state.wires, state: graph, diagramWires: diagram, result: electrical.current, stageResults: electrical.stages });
          return staticSvg(body, size, layout, '目前專案的接線圖');
        }
        if(view==='space' && window.SpaceView){
          return window.SpaceView.render(state.room, project.roomModel, {
            width: size.width, height: size.name === 'mobile' ? 370 : 650,
            nColor: project.nColor, previewVariant: size.name, ceiling: 'cutaway', showLamps: true, showLightCones: true, lamps: result.lamps
          });
        }
        const layout=layoutView.measure(size.width,state);
        const body=layoutView.render({state,result,layout,nColor:project.nColor,showPotential:true,wireColors:window.LayoutPlanning?window.LayoutPlanning.wireColors(state,project.nColor):undefined});
        return staticSvg(body, size, layout, '目前專案的天花平面布局');
      }).join('');
      // The hosted file shares static schematic colours with the simulator's fallback.
      preview.innerHTML = view === 'simulator'
        ? '<section id="preview-circuit" aria-label="接線圖預覽">' + drawings + '</section>' : drawings;
      const summary=doc.querySelector('#preview-summary');
      if (summary && panel) {
        summary.textContent = '配電盤 · ' + panel.width + ' × ' + panel.height + ' mm · ' + panel.devices.length + ' 個元件 · ' + panel.wires.length + ' 條盤內導線';
      } else if (summary) summary.textContent=state.lamps.length+' 組燈具 · '+state.wires.length+' 條線 · 房高 '+project.roomModel.height+' m · '+project.roomModel.openings.length+' 個門窗 · 第 '+(state.stageIndex+1)+' 段 · 開關'+(state.powerOn?'開':'關')+' · '+result.litCount+' 組亮'+(project.planningDraft?' · 包含未套用的目標草稿':'');
    }
    const blob = new Blob(['<!doctype html>\n' + doc.documentElement.outerHTML], {type: 'text/html;charset=utf-8'});
    const url = URL.createObjectURL(blob), link = document.createElement('a');
    link.href = url; link.download = 'lighting-layout.html'; document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  window.LightingProjectDownload = async function (project, view = currentView(), store) {
    if (!['layout', 'simulator', 'space', 'panel'].includes(view)) view = currentView();
    if (window.parent !== window) {
      try { if (window.parent.LightingProjectHost && window.parent.LightingProjectDownload) return window.parent.LightingProjectDownload(project, view); } catch (_) { /* A separate origin cannot host a shared project. */ }
    }
    const organized = document.documentElement.dataset.circuitOrganized === 'true';
    if (window.LightingProjectHost) {
      const host = window.LightingProjectHost, snapshot = project || host.update(value => value);
      const copy = document.implementation.createHTMLDocument('');
      copy.replaceChild(document.documentElement.cloneNode(true), copy.documentElement);
      const exported = host.forExport(snapshot);
      downloadDocument(copy, exported, view, organized);
      host.markExported(snapshot, exported);
      return;
    }
    const response = await fetch('./lighting-layout.html', {credentials:'same-origin'});
    if (!response.ok) throw new Error('無法取得共用 HTML，請開啟完整的 lighting-layout.html 後下載。');
    const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
    // Only bundled inline scripts belong in the portable file.
    doc.querySelectorAll('script[src]').forEach(script => script.remove());
    const exported = store ? store.forExport(project) : project;
    downloadDocument(doc, exported, view, organized);
    if (store) store.markExported(project, exported);
  };
})();
