const assert = require('node:assert/strict');

module.exports = async function rccbModelChecks({openView,check}) {
  const {page,context} = await openView('panel');
  try {
    await check('R1','漏電斷路器固定在導軌、保留拉扣空間，移軌後接點隨元件移動',async () => {
      const geometry = await page.evaluate(() => {
        const m = PanelModel;
        const empty = m.createEmpty();
        let p = m.addRail(empty,30,100,300);
        p = m.add(p,'rcd',50,62);
        const rail = p.rails[0], device = p.devices[0];
        const moving = m.moveRail(p,rail.id,40,125);
        const moved = moving.devices[0];
        let refusedRailRemoval = false, refusedBadFile = false;
        try { m.removeRail(p,rail.id); } catch {refusedRailRemoval=true;}
        try { m.normalize({...p,rails:[]}); } catch {refusedBadFile=true;}
        const latch = m.addRail(empty,30,120,300);
        const body = m.add(latch,'rcd',50,80);
        // Top of the bus at 165 mm: 3.5 mm below the housing and clear of its latch.
        const clear = m.previewPlacement(body,'neutral',50,165);
        // Move the rail 2 mm down to put the 165 mm bus inside the latch envelope.
        const closer = m.moveRail(body,latch.rails[0].id,30,122);
        return {
          size:m.size(device),
          center:device.y + m.size(device).height / 2,
          clear:clear.ok, collision:!m.previewPlacement(closer,'neutral',50,165).ok,
          freeBoard:m.findSpace(empty,'rcd'), misplaced:m.previewPlacement(p,'rcd',130,220).ok,
          refusedRailRemoval,refusedBadFile,offset:[moved.x-device.x,moved.y-device.y],
          terminals:m.ports(moving).filter(pt=>pt.deviceId===moved.id)
            .map(pt=>[pt.id.split(':')[1],pt.x-moved.x,pt.y-moved.y]).sort(),
          preserved:JSON.stringify(m.normalize(moving))===JSON.stringify(moving),
        };
      });
      assert.deepEqual(geometry,{
        size:{width:36,height:83},center:100,clear:true,collision:true,freeBoard:null,misplaced:false,
        refusedRailRemoval:true,refusedBadFile:true,offset:[10,25], preserved:true,
        terminals:[['l-in',27,8],['l-out',27,75],['n-in',9,8],['n-out',9,75]],
      });
    });
    await check('R2','手柄同時操作兩組獨立接點，既有 BH 保護與照明分路各自維持作用',async () => {
      const circuit = await page.evaluate(() => {
        const m = PanelModel;
        const before=m.createDefault(['g1','g2']);
        let p=m.add(before,'rcd');
        const d=p.devices.at(-1);
        function insert(from,to,input,output) {
          const w=p.wires.find(w=>w.from===from && w.to===to);
          p=m.disconnect(p,w.id);
          p=m.connect(p,from,d.id+':'+input);
          p=m.connect(p,d.id+':'+output,to);
        }
        insert('supply:L','d1:in','l-in','l-out');
        insert('supply:N','d4:1','n-in','n-out');
        function state(p) {
          const e=m.evaluate(p);
          return [e.fault,e.livePorts.has(d.id+':l-out'),e.neutralPorts.has(d.id+':n-out'),
            e.livePorts.has(d.id+':n-out'),e.neutralPorts.has(d.id+':l-out'),
            m.lampPowered(p,'g1',e),m.lampPowered(p,'g2',e)];
        }
        const opened=m.toggle(p,d.id);
        const advanced=m.advance(m.setLoad(p,'d2',4400),300);
        let refusedAsBranch=false,refusedLoad=false;
        try {m.assign(p,'g1',d.id);} catch {refusedAsBranch=true;}
        try {m.setLoad(p,d.id,4400);} catch {refusedLoad=true;}
        return {
          closed:state(p),opened:state(opened),reclosed:state(m.toggle(opened,d.id)),
          bhTripped:advanced.devices.find(part=>part.id==='d2').tripped,
          rccbUntouched:JSON.stringify(advanced.devices.find(part=>part.id===d.id))===JSON.stringify(d),
          refusedAsBranch,refusedLoad,
          oldFile:JSON.stringify(m.normalize(before))===JSON.stringify(before),
          newFile:JSON.stringify(m.normalize(opened))===JSON.stringify(opened),
        };
      });
      const on=[false,true,true,false,false,true,true];
      assert.deepEqual(circuit,{closed:on,opened:[false,false,false,false,false,false,false],reclosed:on,
        bhTripped:true,rccbUntouched:true,refusedAsBranch:true,refusedLoad:true,oldFile:true,newFile:true});
    });
    await check('R3','儲存與復原保留盤內元件、接線與分路指派',async () => {
      const result=await page.evaluate(() => {
        const m=PanelModel, projectModel=LightingProject;
        let p=projectModel.fromLayout(LayoutModel.defaultState());
        p.panel=m.createDefault(p.layout.lamps);
        const firstRoom=p.activeRoomId;
        if (firstRoom) {
          p=projectModel.assignRoomBranch(p,firstRoom,'d2');
          p=projectModel.addRoom(p,'餐廳');
          p=projectModel.assignRoomBranch(p,p.activeRoomId,'d3');
        }
        const initial=structuredClone(p);
        const bank=new Map();
        const storage={getItem:key=>bank.get(key)??null,setItem:(key,value)=>bank.set(key,value)};
        const store=projectModel.open({initialProject:p,storage});
        try {
          const before=store.get();
          const on=store.update(draft=>{
            draft.panel=m.add(draft.panel,'rcd');
            const rcd=draft.panel.devices.at(-1);
            draft.panel=m.connect(draft.panel,'supply:L',rcd.id+':l-in');
          });
          const rcd=on.panel.devices.at(-1);
          const off=store.update(draft=>{draft.panel=m.toggle(draft.panel,rcd.id);});
          const undo=projectModel.historyEntry(on,off);
          const restored=store.update(latest=>projectModel.replayHistory(latest,undo));
          const revived=projectModel.open({initialProject:initial,storage});
          try {
            const saved=revived.get();
            const kept=JSON.stringify(saved.panel)===JSON.stringify(on.panel);
            const back=store.update(latest=>projectModel.replayHistory(latest,projectModel.historyEntry(before,on)));
            let both=true;
            if (firstRoom) {
              const other=projectModel.switchRoom(saved,firstRoom);
              both=other.panel.assignments.g1==='d2' && saved.panel.assignments.g1==='d3'
                && other.panel.devices.some(d=>d.id===rcd.id && d.on)
                && other.panel.wires.some(w=>w.to===rcd.id+':l-in');
            }
            return {kept,both,undoSwitch:restored.panel.devices.at(-1).on,
              undoAdd:JSON.stringify(back.panel)===JSON.stringify(initial.panel)};
          } finally {revived.destroy();}
        } finally {store.destroy();}
      });
      assert.deepEqual(result,{kept:true,both:true,undoSwitch:true,undoAdd:true});
    });
  } finally {
    await context.close();
  }
};
