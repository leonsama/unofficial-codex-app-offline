using System;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;

internal sealed class Download {
    static readonly HttpClient Http = new HttpClient(new HttpClientHandler {AutomaticDecompression=DecompressionMethods.None});
    long completed;
    public long Total {get;private set;}
    public long Bytes {get{return Interlocked.Read(ref completed);}}
    sealed class Restart : Exception {}
    static async Task<HttpResponseMessage> Open(Uri url,long start,long end, string tag,CancellationToken token) {
        using(var request=new HttpRequestMessage(HttpMethod.Get,url)) {
            if(end>=0) request.Headers.Range=new RangeHeaderValue(start,end);
            if(tag!=null) request.Headers.IfRange=new RangeConditionHeaderValue(new EntityTagHeaderValue(tag));
            var response=await Http.SendAsync(request,HttpCompletionOption.ResponseHeadersRead,token).ConfigureAwait(false);
            if(response.RequestMessage.RequestUri.Scheme!=url.Scheme) {
                response.Dispose();
                throw new InvalidDataException("下载重定向改变了协议。");
            }
            return response;
        }
    }
    static string Tag(HttpResponseMessage r) {
        return r.Headers.ETag==null || r.Headers.ETag.IsWeak ? null : r.Headers.ETag.Tag;
    }
    async Task Part(Uri url,string file,long start,long end,string tag,CancellationToken token) {
        for(int attempt=0;;attempt++) {
            long written=0;
            try {
                using(var r=await Open(url,start,end,tag,token).ConfigureAwait(false)) {
                    r.EnsureSuccessStatusCode();
                    var range=r.Content.Headers.ContentRange;
                    if(end>=0) {
                        if(r.StatusCode!=HttpStatusCode.PartialContent || range==null || range.Unit!="bytes" ||
                            range.From!=start || range.To!=end || range.Length!=Total || Tag(r)!=tag) throw new Restart();
                    } else {
                        if(r.StatusCode!=HttpStatusCode.OK) throw new InvalidDataException("完整下载响应异常");
                        Total=r.Content.Headers.ContentLength??0;
                    }
                    using(var stream=await r.Content.ReadAsStreamAsync().ConfigureAwait(false))
                    using(var output=new FileStream(file,FileMode.Open,FileAccess.Write,FileShare.Write,65536,true)) {
                        output.Position=start;
                        if(end<0) output.SetLength(0);
                        var buf=new byte[65536];
                        for(;;) {
                            token.ThrowIfCancellationRequested();
                            var read=stream.ReadAsync(buf,0,buf.Length,token);
                            using(var watchdog=CancellationTokenSource.CreateLinkedTokenSource(token)) {
                                if(await Task.WhenAny(read,Task.Delay(45000,watchdog.Token)).ConfigureAwait(false)!=read) throw new IOException("下载超时");
                                watchdog.Cancel();
                            }
                            int n=await read.ConfigureAwait(false);
                            if(n==0) break;
                            if(end>=0 && written+n>end-start+1) throw new Restart();
                            await output.WriteAsync(buf,0,n,token).ConfigureAwait(false);
                            written+=n;
                            Interlocked.Add(ref completed,n);
                        }
                        if((end>=0 && written!=end-start+1) || (end<0 && (written==0 || (Total>0 && Total!=written))))
                            throw new IOException("下载未完成");
                    }
                }
                return;
            } catch(Exception ex) {
                Interlocked.Add(ref completed,-written);
                token.ThrowIfCancellationRequested();
                if(ex is Restart || attempt>=2) throw;
            }
            await Task.Delay(500*(attempt+1),token).ConfigureAwait(false);
        }
    }
    public async Task Run(Uri url,string file,CancellationToken token) {
        ServicePointManager.DefaultConnectionLimit=Math.Max(8,ServicePointManager.DefaultConnectionLimit);
        File.Create(file).Dispose();
        string tag=null;
        try {
            using(var probe=await Open(url,0,0,null,token).ConfigureAwait(false)) {
                var range=probe.Content.Headers.ContentRange;
                if(probe.StatusCode==HttpStatusCode.PartialContent && range!=null && range.From==0 && range.To==0 && range.Length>0) {
                    Total=range.Length.Value;
                    tag=Tag(probe);
                }
            }
        } catch(HttpRequestException) { Total=0; }
        if(Total>0) {
            long size=(Total+7)/8;
            using(var f=File.OpenWrite(file)) f.SetLength(Total);
            try {
                await Task.WhenAll(Enumerable.Range(0,8).Where(i=>i*size<Total)
                    .Select(i=>Part(url,file,i*size,Math.Min(Total,(i+1)*size)-1,tag,token))).ConfigureAwait(false);
                return;
            } catch(Restart) { Interlocked.Exchange(ref completed,0); }
        }
        await Part(url,file,0,-1,null,token).ConfigureAwait(false);
    }
}
