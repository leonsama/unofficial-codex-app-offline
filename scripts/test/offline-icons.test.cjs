'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {targets,layers,gold,recolor}=require('../offline-icons.cjs');
test('threefold mask and continuous gold elbow',()=>{
  for(let y=-128;y<128;y+=1.25)for(let x=-128;x<128;x+=1.25) {
    const s=Math.sqrt(3)/2;
    assert.equal(gold(x,y),gold(-x/2-y*s,x*s-y/2));
  }
  for(let y=-62;y<0;y++)assert.ok(gold(-74,y));
  for(let x=-74;x< -9;x++)assert.ok(gold(x,(x+74)/Math.sqrt(3)));
});
test('all original ICO layers keep alpha, background and shadow',t=>{
  const root=path.resolve(__dirname,'../../../artifacts/voice/msix/app/resources');
  if(!fs.existsSync(root))return t.skip('Store source is not available');
  for(const name of targets){
    const raw=fs.readFileSync(path.join(root,name+'.ico'));
    const before=layers(raw),after=layers(recolor(raw,name));
    assert.equal(before.length,after.length);
    before.forEach(({pixels:a,n},k)=>{
      const b=after[k].pixels;
      let diff=0;
      for(let i=0;i<a.length;i+=4){
        assert.equal(a[i+3],b[i+3]);
        if(!a[i+3] || (name==='icon-chatgpt' && a[i]>205))assert.equal(a.readUInt32LE(i),b.readUInt32LE(i));
        if(a.readUInt32LE(i)!==b.readUInt32LE(i))diff++;
      }
      assert.ok(diff>0,name+' '+n);
    });
  }
});
