using System;
using System.IO;
using System.Text;
using System.Collections;
using System.Collections.Generic;
using System.Linq;
using System.Globalization;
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
            Flatten(Toml.ToModel(p.Render(true,"")),"").ToArray();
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

    string Render(bool offline,string previous) {
        var t = offline ? new TomlTable() : Toml.ToModel(previous);
        string result = Toml.FromModel(Merge(t,offline ? Offline : Official));
        Toml.ToModel(result);
        return result;
    }

    public static string Target(string home,bool offline) {
        return Path.Combine(home,offline ? "custom.config.toml" : "config.toml");
    }
    public void Write(string home,bool offline) {
        string dest = Target(home,offline);
        Directory.CreateDirectory(home);
        bool existed = File.Exists(dest);
        string old = !offline && existed ? File.ReadAllText(dest,Utf8) : "";
        string next = Render(offline,old);
        if (offline) {
            string basePath = Target(home,false);
            if (!File.Exists(basePath))
                File.Open(basePath,FileMode.OpenOrCreate,FileAccess.Write,FileShare.ReadWrite).Dispose();
        }
        string tmp = dest+"."+Guid.NewGuid().ToString("N")+".tmp";
        try {
            File.WriteAllText(tmp,next,Utf8);
            if (existed) {
                if (!offline && File.ReadAllText(dest,Utf8)!=old) throw new IOException("配置已被其他程序修改，请重试。");
                File.Replace(tmp,dest,null);
            } else File.Move(tmp,dest);
        } finally { if (File.Exists(tmp)) File.Delete(tmp); }
    }

    // -c values are parsed as TOML literals by the bundled Codex app-server.
    static string Literal(object v) {
        if (v is string) return Json.Serialize(v).Replace("\\/","/");
        if (v is bool) return (bool)v ? "true" : "false";
        if (v is TomlTable) return "{"+string.Join(", ",((TomlTable)v).Select(e=>Literal(e.Key)+" = "+Literal(e.Value)))+"}";
        if (v is IEnumerable) return "["+string.Join(", ",((IEnumerable)v).Cast<object>().Select(Literal))+"]";
        if (v is long || v is double) return Convert.ToString(v,CultureInfo.InvariantCulture);
        throw new InvalidDataException("专用配置包含不支持的类型。");
    }
    static IEnumerable<string> Flatten(TomlTable table,string prefix) {
        foreach (var kv in table) {
            if (kv.Key.Length==0 || kv.Key.IndexOfAny(new[]{'.','=','\r','\n','\0'})>=0)
                throw new InvalidDataException("专用配置包含无法传递的键。");
            string key = prefix+kv.Key;
            if (kv.Value is TomlTable) {
                foreach (var x in Flatten((TomlTable)kv.Value,key+".")) yield return x;
            } else yield return key+"="+Literal(kv.Value);
        }
    }
    public static string Overrides(string file) {
        return Json.Serialize(Flatten(Toml.ToModel(File.ReadAllText(file,Utf8)),"").ToArray());
    }
}
