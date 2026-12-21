using System;
using System.IO;
using System.Text;
using System.Collections.Generic;
using System.Linq;
using System.Web.Script.Serialization;
using Tomlyn;
using Tomlyn.Model;
using Map = System.Collections.Generic.Dictionary<string,object>;

internal sealed class Profile {
    static readonly UTF8Encoding Utf8 = new UTF8Encoding(false,true);
    static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
    public Uri Url;
    public Map Official, Offline;

    public static Profile Read(string exe) {
        using (var f = File.OpenRead(exe))
        using (var reader = new BinaryReader(f)) {
            f.Seek(-12,SeekOrigin.End);
            int n = reader.ReadInt32();
            if (Encoding.ASCII.GetString(reader.ReadBytes(8)) != "CDXCFG01" || n < 2 || n > 1048576 || n > f.Length-12)
                throw new InvalidDataException("这是轻量安装器母版，请先在本地追加配置。");
            f.Seek(-12-n,SeekOrigin.End);
            var data = (Map)Json.DeserializeObject(Utf8.GetString(reader.ReadBytes(n)));
            var url = new Uri((string)((Map)data["package"])["url"],UriKind.Absolute);
            if (!Object.Equals(data["version"],1) || url.Scheme!="https" || url.UserInfo.Length>0)
                throw new InvalidDataException("配置版本或下载地址无效。");
            var p = new Profile {Url=url,Official=(Map)data["officialConfig"],Offline=(Map)data["offlineConfig"]};
            // Validate both payloads before any download or write.
            p.Render(false,"");
            p.Render(true,"");
            return p;
        }
    }

    static object ConvertValue(object value) {
        if (value is Map) return Merge(new TomlTable(),(Map)value);
        if (value is object[]) {
            var arr = new TomlArray();
            foreach (var child in (object[])value) arr.Add(ConvertValue(child));
            return arr;
        }
        if (value is int) return (long)(int)value;
        if (value is decimal) return (double)(decimal)value;
        if (value is string || value is bool || value is long || value is double) return value;
        throw new InvalidDataException("配置值无法转换为 TOML。");
    }

    static TomlTable Merge(TomlTable table,Map data) {
        foreach (var entry in data) {
            object old;
            table[entry.Key] = entry.Value is Map && table.TryGetValue(entry.Key,out old) && old is TomlTable
                ? Merge((TomlTable)old,(Map)entry.Value) : ConvertValue(entry.Value);
        }
        return table;
    }

    static TomlTable OrderTables(TomlTable table) {
        // Tomlyn inlines tables that precede scalar keys in insertion order.
        var ordered = new TomlTable();
        foreach (var entry in table.OrderBy(x => x.Value is TomlTable || x.Value is TomlTableArray)) {
            var child = entry.Value as TomlTable;
            ordered.Add(entry.Key, child == null ? entry.Value : OrderTables(child));
        }
        return ordered;
    }

    string Render(bool offline,string previous) {
        var data = offline ? Offline : Official;
        var table = Toml.ToModel(previous);
        if (data.Count == 0) return previous;
        string result = Toml.FromModel(OrderTables(Merge(table,data)));
        // Only separate actual TOML tables. Bracketed lines in strings and arrays are data.
        var document = Toml.Parse(result);
        var output = new StringBuilder(result);
        foreach (var section in document.Tables.Reverse()) {
            int start = section.Span.Start.Offset;
            while (start>0 && result[start-1]!='\n') start--;
            if (start==0) continue;
            int prior = start-1;
            while (prior>0 && result[prior-1]!='\n') prior--;
            if (!String.IsNullOrWhiteSpace(result.Substring(prior,start-prior)))
                output.Insert(start,Environment.NewLine);
        }
        result = output.ToString();
        Toml.ToModel(result);
        return result;
    }

    public static string Target(string home,bool offline) {
        return Path.Combine(home,"config.toml");
    }
    public void Write(string home,bool offline) {
        string dest = Target(home,offline);
        Directory.CreateDirectory(home);
        bool existed = File.Exists(dest);
        string old = existed ? File.ReadAllText(dest,Utf8) : "";
        string next = Render(offline,old);
        if (existed && old==next) return;
        string tmp = dest+"."+Guid.NewGuid().ToString("N")+".tmp";
        try {
            File.WriteAllText(tmp,next,Utf8);
            if (existed) {
                if (File.ReadAllText(dest,Utf8)!=old) throw new IOException("配置已被其他程序修改，请重试。");
                File.Replace(tmp,dest,null);
            } else File.Move(tmp,dest);
        } finally { if (File.Exists(tmp)) File.Delete(tmp); }
    }
}
