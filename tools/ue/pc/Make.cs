// 把打包好的 Windows 資料夾切成下載用的分片和清單，給 Setup.cs 用。和 Setup.cs 一起編（/main:Make），不會放進安裝程式。
//   Make.exe <遊戲資料夾> <輸出資料夾（要是空的）> <版本> <Setup.exe>
//   切點看內容、不看位置：前面多了或少了一段，後面的片還是一樣，更新時不用重抓。平均約 5 MB 一片，檔名＝內容的雜湊。
using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

static class Make
{
    const int Min = 1 << 20, Max = 12 << 20; const ulong Mask = ((1UL << 22) - 1) << 42;
    static readonly ulong[] Gear = Table();
    static ulong[] Table() { var t = new ulong[256]; ulong x = 0x415A5231UL; for (int i = 0; i < 256; i++) { x += 0x9E3779B97F4A7C15UL; ulong z = x; z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9UL; z = (z ^ (z >> 27)) * 0x94D049BB133111EBUL; t[i] = z ^ (z >> 31); } return t; }
    /// <summary>這一片到哪裡為止。這個公式和上面的數字改了，舊版的片就全部對不上</summary>
    static int Cut(byte[] b, int n) { if (n <= Min) return n; ulong h = 0; for (int i = Min - 64; i < n; i++) { h = (h << 1) + Gear[b[i]]; if (i >= Min && (h & Mask) == 0) return i + 1; } return n; }

    static Part Save(byte[] raw, string dir)
    {
        var m = new MemoryStream(); using (var z = new GZipStream(m, CompressionLevel.Optimal, true)) z.Write(raw, 0, raw.Length); bool gz = m.Length < .95 * raw.Length; byte[] d = gz ? m.ToArray() : raw; string url = "parts/" + Util.Sha(d, 0, d.Length).Substring(0, 32) + ".bin", p = Path.Combine(dir, url);
        lock (Gear) if (!File.Exists(p)) File.WriteAllBytes(p, d); return new Part { url = url, bytes = raw.Length, size = d.Length, sha256 = Util.Sha(raw, 0, raw.Length), gz = gz };
    }

    static int Main(string[] a)
    {
        if (a.Length != 4) { Console.WriteLine("Make.exe <遊戲資料夾> <輸出資料夾> <版本> <Setup.exe>"); return 2; }
        string src = Path.GetFullPath(a[0]).TrimEnd('\\', '/'), dst = a[1]; const string exe = "AzureRequiem.exe"; if (!File.Exists(Path.Combine(src, exe))) throw new FileNotFoundException("沒有 " + exe); if (Directory.Exists(dst) && Directory.GetFileSystemEntries(dst).Length > 0) throw new IOException("輸出資料夾不是空的：" + dst);
        Directory.CreateDirectory(Path.Combine(dst, "parts")); var man = new Manifest { format = "AzrUe1", version = a[2], exe = exe, files = new List<Item>() }; int count = 0;
        var names = new List<string>(Directory.GetFiles(src, "*", SearchOption.AllDirectories)); names.Sort(StringComparer.Ordinal); var gate = new SemaphoreSlim(Math.Max(2, Environment.ProcessorCount / 2)); var buf = new byte[Max];
        foreach (string f in names)
        {
            string rel = f.Substring(src.Length + 1).Replace('\\', '/'); if (rel.EndsWith(".pdb", StringComparison.OrdinalIgnoreCase) || rel.StartsWith("Manifest_") || rel.Contains("/Saved/")) continue;
            var it = new Item { path = rel, parts = new List<Part>() }; var tasks = new List<Task<Part>>();
            using (var s = new FileStream(f, FileMode.Open, FileAccess.Read, FileShare.Read, 1 << 20))
                for (int n = 0; ; )
                {
                    int k; while (n < Max && (k = s.Read(buf, n, Max - n)) > 0) n += k; if (n == 0) break; int c = Cut(buf, n); var raw = new byte[c]; Buffer.BlockCopy(buf, 0, raw, 0, c); Buffer.BlockCopy(buf, c, buf, 0, n - c); n -= c; it.bytes += c;
                    gate.Wait(); tasks.Add(Task.Run(delegate { try { return Save(raw, dst); } finally { gate.Release(); } }));
                }
            foreach (Task<Part> t in tasks) it.parts.Add(t.Result); count += it.parts.Count; man.bytes += it.bytes; man.files.Add(it);
        }
        int head; byte[] me = File.ReadAllBytes(a[3]); if (Source.Read(me, out head) != null) throw new InvalidDataException("Setup.exe 要用剛編好的，不是下載回來的"); man.setup = Save(me, dst);
        foreach (string p in Directory.GetFiles(Path.Combine(dst, "parts"))) man.download += new FileInfo(p).Length;
        File.WriteAllText(Path.Combine(dst, "manifest.json"), Util.Json.Serialize(man), new UTF8Encoding(false)); Console.WriteLine("{0}：{1} 個檔、裝好 {2:F1} MB、下載 {3:F1} MB、{4} 片", man.version, man.files.Count, man.bytes / 1e6, man.download / 1e6, count); return 0;
    }
}
