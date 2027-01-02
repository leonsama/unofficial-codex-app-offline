'use strict';
// Build-time ICO transform for the Windows 26.1218 resources. Each entry keeps
// its original RGB outside the three selected strokes and its complete alpha plane.
const fs = require('node:fs');
const path = require('node:path');
const {PNG} = require('../node_modules/playwright-core/lib/utilsBundle.js');
const targets=['icon-chatgpt','chatgpt-tray-light','chatgpt-tray-dark','chatgpt-app-light','chatgpt-app-dark'];

function layers(buffer) {
  if (buffer.readUInt32LE(0)!==65536) throw Error('Unsupported icon directory');
  const result=[];
  for(let i=0;i<buffer.readUInt16LE(4);i++) {
    const entry=buffer.subarray(6+16*i,22+16*i);
    const n=entry[0]||256;
    const offset=entry.readUInt32LE(12);
    const bytes=Buffer.from(buffer.subarray(offset,offset+entry.readUInt32LE(8)));
    const png=bytes.subarray(1,4).toString()==='PNG';
    if(n!==(entry[1]||256)||entry.readUInt16LE(6)!==32) throw Error('Expected square RGBA icon');
    if(png) {
      const img=PNG.sync.read(bytes);
      if(img.width!==n||img.height!==n)throw Error('Invalid PNG icon');
      result.push({n,entry,pixels:img.data,encode:()=>PNG.sync.write(img)});
    } else {
      if(bytes.readInt32LE(0)!==40||bytes.readInt32LE(4)!==n||bytes.readInt32LE(8)!==2*n||
        bytes.readUInt16LE(14)!==32||bytes.readInt32LE(16)!==0)throw Error('Unsupported icon bitmap');
      const pixels=Buffer.alloc(n*n*4);
      function transfer(write) {
        for(let y=0;y<n;y++)for(let x=0;x<n;x++){
          const i=4*(n*y+x), j=40+4*((n-1-y)*n+x);
          for(const c of [0,1,2,3]){
            const k=j+(c===3?3:2-c);
            if(write)bytes[k]=pixels[i+c];else pixels[i+c]=bytes[k];
          }
        }
      }
      transfer(false);
      result.push({n,entry,pixels,encode(){transfer(true);return bytes}});
    }
  }
  return result;
}

// Top-left arm in the original 256-unit artwork. Clip each end at the
// overlapping stroke. Reuse exactly the same boundaries at 120 and 240 degrees.
function arm(x,y) {
  x=Math.round(x*1e7)/1e7;
  y=Math.round(y*1e7)/1e7;
  if(y < -62) {
    return x>=-82.1 && x<24 && (x < -18 || y+x/Math.sqrt(3)<-92) && Math.abs(Math.hypot(x+18.7,y+62)-55.4)<9.1;
  }
  const diagonal=y*Math.sqrt(3)/2-x/2;
  const vertical=x>=-82.1 && x<=-65.5 && diagonal<=45;
  const returnStroke=x>=-82 && Math.abs(diagonal-37.1)<=8.6 && y*Math.sqrt(3)/2+x/2<29.4;
  return vertical || returnStroke;
}
function gold(x,y) {
  const s=Math.sqrt(3)/2;
  return arm(x,y)||arm(-x/2-y*s,x*s-y/2)||arm(-x/2+y*s,-x*s-y/2);
}
function tint(layer, shadowed, darkTheme) {
  const {n,pixels}=layer;
  const scale=(shadowed?256/0.782:256)/n;
  let changed=0;
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const i=(y*n+x)*4;
    const [r,g,b,a]=pixels.subarray(i,i+4);
    if(!a)continue;
    const l=(r*0.30+g*0.59+b*0.11);
    if(shadowed && (l>=193 || a<32))continue;
    let hits=0;
    const samples=n<64?8:4;
    for(let v=0;v<samples;v++)for(let u=0;u<samples;u++){
      if(gold((x+(u+0.5)/samples-n/2)*scale,(y+(v+0.5)/samples-n/2)*scale))hits++;
    }
    if(!hits)continue;
    const mix=Math.min(1,hits/(samples*samples)*(n<=32?1.5:1.07))*(shadowed?Math.min(1,(193-l)/98):1);
    const tone=shadowed?Math.max(0.45,Math.min(1.16,0.63+l/170)):1;
    const rgb=shadowed?[234,183,78]:darkTheme?[251,200,89]:[185,123,15];
    for(let c=0;c<3;c++) pixels[i+c]=Math.round(pixels[i+c]*(1-mix)+Math.min(255,rgb[c]*tone)*mix);
    changed++;
  }
  if(!changed)throw Error('Missing gold region at '+n);
}
function recolor(buffer,name) {
  const rows=layers(buffer);
  let offset=6+rows.length*16;
  const header=Buffer.from(buffer.subarray(0,offset)), parts=[header];
  rows.forEach((layer,i)=>{
    tint(layer,name==='icon-chatgpt',name.endsWith('-dark'));
    const bytes=layer.encode();
    header.writeUInt32LE(bytes.length,14+16*i);
    header.writeUInt32LE(offset,18+16*i);
    parts.push(bytes);
    offset+=bytes.length;
  });
  return Buffer.concat(parts);
}
function patchIcons(appDir) {
  const resources=path.join(appDir,'resources');
  const files=targets.map(name=>{
    const file=path.join(resources,name+'.ico');
    return [file,recolor(fs.readFileSync(file),name)];
  });
  for(const [file,bytes] of files)fs.writeFileSync(file,bytes);
}
module.exports={targets, layers, gold, recolor, patchIcons};
