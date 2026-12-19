'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const {promisify} = require('node:util');
const exec = promisify(require('node:child_process').execFile);
const root = fs.mkdtempSync(path.join(os.tmpdir(),'lite-download-'));
const payload=Buffer.alloc(1024*1024+133);
for(let i=0;i<payload.length;i++) payload[i]=i%251;
let parallel=0, peak=0, retried=false;
const server=http.createServer((req,res)=>{
  const m=/^bytes=(\d+)-(\d+)$/.exec(req.headers.range);
  if(!m || req.url==='/single'){
    res.writeHead(200,{'Content-Length':payload.length});
    return res.end(payload);
  }
  const start=Number(m[1]),end=Number(m[2]);
  if(req.url==='/range' && end && !retried){
    retried=true;
    res.writeHead(503);
    return res.end();
  }
  peak=Math.max(peak,++parallel);
  res.writeHead(206,{
    'Content-Length':end-start+1,
    'Content-Range':'bytes '+start+'-'+end+'/'+payload.length,
    'ETag':req.url==='/changed' && end ? '"changed"' : '"source"'
  });
  setTimeout(()=>{parallel--;res.end(payload.subarray(start,end+1))},75);
});
server.listen(0,'127.0.0.1',async()=>{
  try {
    const ps = path.join(root,'probe.ps1');
    fs.writeFileSync(ps,[
      "$ErrorActionPreference='Stop'",
      "$a=[Reflection.Assembly]::LoadFile($args[0])",
      "$type=$a.GetType('Download')",
      "$d=[Activator]::CreateInstance($type,$true)",
      "$d.Run([uri]$args[1],$args[2],[Threading.CancellationToken]::None).GetAwaiter().GetResult()"
    ].join('\r\n'));
    for(const scenario of ['range','single','changed']){
      const out=path.join(root,scenario);
      await exec('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',ps,
        path.resolve(process.argv[2]),'http://127.0.0.1:'+server.address().port+'/'+scenario,out],{timeout:30000});
      assert.ok(fs.readFileSync(out).equals(payload),scenario);
    }
    assert.ok(peak>1 && retried);
    console.log('Parallel ranges, retry, single-stream fallback and changed ETag passed. Peak requests: '+peak);
  } finally {
    server.close();
    fs.rmSync(root,{recursive:true,force:true});
  }
});
