// A DOM text rectangle can remain intact when a later SVG rectangle paints
// over its bottom strokes. Recover the name-only pixels both with and without
// the terminal row, leaving the camera, zoom and text untouched.
async function nameStrokes(page, drawing) {
  const glyphs=drawing.lamps.flatMap(l=>l.rows.filter(row=>row.role==='name')
    .flatMap(row=>row.glyphs.map(g=>({...g,id:l.id}))));
  const left=Math.max(0,Math.floor(Math.min(...glyphs.map(g=>g.left))+drawing.offset.x)-2);
  const top=Math.max(0,Math.floor(Math.min(...glyphs.map(g=>g.top))+drawing.offset.y)-2);
  const right=Math.ceil(Math.max(...glyphs.map(g=>g.right))+drawing.offset.x)+2;
  const bottom=Math.ceil(Math.max(...glyphs.map(g=>g.bottom))+drawing.offset.y)+2;
  const options={clip:{x:left,y:top,width:right-left,height:bottom-top},scale:'css',animations:'disabled'};
  const hideNames='#plan [data-lamp-name]{visibility:hidden!important}';
  const hidePins='#plan [data-feed-badge],#plan [data-lamp-assignment],#plan [data-lamp-pins],#plan [data-lamp-status]{visibility:hidden!important}';
  const images=[];
  for(const style of ['',hideNames,hidePins,hidePins+hideNames]){
    const png=await page.screenshot({...options,style});images.push(png.toString('base64'));
  }
  return page.evaluate(async ({glyphs,images,ox,oy})=>{
    const pixels=await Promise.all(images.map(async image=>{
      const bytes=Uint8Array.from(atob(image),c=>c.charCodeAt(0));
      const bitmap=await createImageBitmap(new Blob([bytes],{type:'image/png'}));
      const canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=bitmap.height;
      const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);bitmap.close();
      return ctx.getImageData(0,0,canvas.width,canvas.height);
    }));
    const differs=(a,b,i)=>[0,1,2].some(c=>Math.abs(pixels[a].data[i+c]-pixels[b].data[i+c])>22);
    return glyphs.map(g=>{
      let available=0,painted=0;
      for(let y=Math.max(0,Math.floor(g.top+oy));y<Math.min(pixels[0].height,Math.ceil(g.bottom+oy));y++){
        for(let x=Math.max(0,Math.floor(g.left+ox));x<Math.min(pixels[0].width,Math.ceil(g.right+ox));x++){
          const i=(y*pixels[0].width+x)*4;
          if(differs(2,3,i)){available++;if(differs(0,1,i))painted++;}
        }
      }
      return {id:g.id,ch:g.ch,available,painted};
    });
  },{glyphs,images,ox:drawing.offset.x-left,oy:drawing.offset.y-top});
}
module.exports={nameStrokes};
