// 蒼藍鎮魂曲 Unreal 版的安裝／啟動程式（和網頁版的桌面程式同一種做法，對照表在 ue/docs/installer.md）。
//   從下載頁拿到這個小 exe → 選資料夾 → 下載遊戲（有進度、可續傳）→ 桌面捷徑。之後從捷徑開：檢查更新，只下載有變的部分，再開遊戲。
//   只用 Windows 內建的 .NET Framework 4.8（csc.exe 編，C# 5），不用系統管理員權限。
//   資料夾：<安裝位置>\蒼藍鎮魂曲.exe（這個程式）、game\（遊戲、設定）、state\（清單、下載到一半的檔、記錄）。
//   更新時先在 state\new 組好整套新檔、從硬碟讀回來驗過，才一次換上去；中途斷線或關掉，舊版還是完整的。
//   測試用：--quiet --url=清單網址 --dir=資料夾 [--no-run] [--no-shortcut] [--verify] [--uninstall]，結果看結束碼。
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

[assembly: AssemblyTitle("蒼藍鎮魂曲 安裝程式")]
[assembly: AssemblyProduct("蒼藍鎮魂曲 Unreal 版")]
[assembly: AssemblyVersion("2.0.0.0")]

public class Part { public string url; public long bytes; public long size; public string sha256; public bool gz; }
public class Item { public string path; public long bytes; public List<Part> parts; }
public class Manifest { public string format; public string version; public string exe; public long bytes; public long download; public Part setup; public List<Item> files; }
/// <summary>已經驗過的檔：大小和時間沒變，就不用重算雜湊</summary>
public class Seen { public long bytes; public long ticks; public string key; }

public static class Util
{
    public static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
    public static string Self { get { return Assembly.GetExecutingAssembly().Location; } }
    public static string Hex(byte[] b, int n) { var s = new StringBuilder(n * 2); for (int i = 0; i < n; i++) s.Append(b[i].ToString("x2")); return s.ToString(); }
    public static string Sha(byte[] b, int at, int n) { using (var h = SHA256.Create()) { byte[] d = h.ComputeHash(b, at, n); return Hex(d, d.Length); } }
    public static string Key(Item f) { var s = new StringBuilder(); foreach (Part p in f.parts) s.Append(p.sha256); byte[] b = Encoding.ASCII.GetBytes(s.ToString()); return Sha(b, 0, b.Length); }
    public static bool Fill(Stream s, byte[] b, int n) { int got = 0; while (got < n) { int k = s.Read(b, got, n - got); if (k <= 0) return false; got += k; } return true; }
    public static byte[] Unzip(byte[] z, long bytes) { var o = new MemoryStream((int)bytes); using (var g = new GZipStream(new MemoryStream(z), CompressionMode.Decompress)) g.CopyTo(o); return o.ToArray(); }
    /// <summary>先寫旁邊再換上去：停電也不會留下寫一半的檔</summary>
    public static void Write(string path, byte[] d)
    {
        string t = path + ".tmp"; using (var w = new FileStream(t, FileMode.Create, FileAccess.Write)) { w.Write(d, 0, d.Length); w.Flush(true); }
        if (File.Exists(path)) File.Replace(t, path, null); else File.Move(t, path);
    }
    public static void Write(string path, string s) { Write(path, new UTF8Encoding(false).GetBytes(s)); }
}

/// <summary>下載網址接在 exe 檔尾：網址、長度 4 位元組、AZRURL01（worker/azr-dl 下載時接上去的）</summary>
public static class Source
{
    const string Mark = "AZRURL01";
    public static string Read(byte[] me, out int head)
    {
        head = me.Length; if (me.Length < 12 || Encoding.ASCII.GetString(me, me.Length - 8, 8) != Mark) return null;
        int n = BitConverter.ToInt32(me, me.Length - 12); if (n <= 0 || n > 2000 || n > me.Length - 12) return null;
        head = me.Length - 12 - n; return Encoding.UTF8.GetString(me, head, n);
    }
    public static byte[] Join(byte[] exe, string url)
    {
        byte[] u = Encoding.UTF8.GetBytes(url), o = new byte[exe.Length + u.Length + 12]; exe.CopyTo(o, 0); u.CopyTo(o, exe.Length);
        BitConverter.GetBytes(u.Length).CopyTo(o, exe.Length + u.Length); Encoding.ASCII.GetBytes(Mark).CopyTo(o, o.Length - 8); return o;
    }
}

/// <summary>下載、更新、修復，和畫面分開，測試時單獨跑</summary>
public class Engine
{
    const int Threads = 8, Tries = 6;
    public readonly string Url, Dir, Game, State;
    public volatile string Stage = "準備"; public string Version = ""; public long Done, Total; public volatile bool Stop; public bool Offline, Deep; public long Fetched, Reused;
    Manifest man; string text;

    public Engine(string url, string dir) { Url = url; Dir = Path.GetFullPath(dir); Game = Path.Combine(Dir, "game"); State = Path.Combine(Dir, "state"); }
    string OldMan { get { return Path.Combine(State, "manifest.json"); } }
    string SeenFile { get { return Path.Combine(State, "installed.json"); } }
    string SwapFile { get { return Path.Combine(State, "swap.json"); } }
    string New { get { return Path.Combine(State, "new"); } }
    public string Exe { get { return man == null ? null : Full(man.exe); } }
    public Part Setup { get { return man == null ? null : man.setup; } }
    public void Log(string s) { try { Directory.CreateDirectory(State); File.AppendAllText(Path.Combine(State, "log.txt"), DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss ") + s + "\r\n", Encoding.UTF8); } catch (Exception) { } }

    /// <summary>清單裡的路徑只能落在 game 資料夾裡面</summary>
    public string Full(string rel)
    {
        string root = Game + Path.DirectorySeparatorChar, p = Path.GetFullPath(Path.Combine(Game, rel.Replace('/', Path.DirectorySeparatorChar)));
        if (!p.StartsWith(root, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("清單裡有不正常的路徑：" + rel); return p;
    }
    static Manifest Parse(string t)
    {
        Manifest m = null; try { m = Util.Json.Deserialize<Manifest>(t); } catch (Exception) { }
        if (m == null || m.format != "AzrUe1" || m.files == null || m.files.Count == 0) throw new InvalidDataException("版本清單讀不懂，請重新下載安裝程式。");
        foreach (Item f in m.files) { long n = 0; foreach (Part p in f.parts) { if (p.bytes <= 0 || p.bytes > 1 << 26 || p.size <= 0 || p.size > 1 << 26) throw new InvalidDataException("版本清單有不正常的大小：" + f.path); n += p.bytes; } if (n != f.bytes) throw new InvalidDataException("版本清單大小不合：" + f.path); }
        return m;
    }

    public byte[] Get(string url, long expect, bool count, int tries = Tries)
    {
        for (int t = 1; ; t++)
        {
            long got = 0;
            try
            {
                var q = (HttpWebRequest)WebRequest.Create(url); q.UserAgent = "AzrSetup/2.0"; q.Timeout = 30000; q.ReadWriteTimeout = 30000; q.KeepAlive = true;
                using (var r = (HttpWebResponse)q.GetResponse()) using (Stream s = r.GetResponseStream())
                {
                    var m = new MemoryStream(expect > 0 ? (int)expect : 65536); var b = new byte[65536]; int n;
                    while ((n = s.Read(b, 0, b.Length)) > 0) { if (Stop) throw new OperationCanceledException(); m.Write(b, 0, n); if (count) { got += n; Interlocked.Add(ref Done, n); } if (expect > 0 && m.Length > expect) break; }
                    if (expect > 0 && m.Length != expect) throw new IOException("只收到 " + m.Length + "／" + expect);
                    return m.ToArray();
                }
            }
            catch (Exception e)
            {
                if (count) Interlocked.Add(ref Done, -got);
                if (!(e is WebException || e is IOException)) throw;
                if (t >= tries || Stop) throw new IOException("網路斷了（" + e.Message + "）。已經下載的部分都留著，再按一次會接著下載。", e);
                for (int i = 0; i < (5 << Math.Min(t, 4)) && !Stop; i++) Thread.Sleep(100);
            }
        }
    }
    /// <summary>抓一片，雜湊對了才回傳</summary>
    public byte[] Fetch(Part p, bool count)
    {
        string root = Url.Substring(0, Url.LastIndexOf('/') + 1);
        for (int t = 0; ; t++)
        {
            byte[] d = Get(root + p.url, p.size, count); Interlocked.Add(ref Fetched, d.Length);
            try { if (p.gz) d = Util.Unzip(d, p.bytes); } catch (Exception e) { if (!(e is InvalidDataException || e is IOException)) throw; d = new byte[0]; }
            if (d.Length == p.bytes && Util.Sha(d, 0, d.Length) == p.sha256) return d;
            if (count) Interlocked.Add(ref Done, -p.size); Log("內容不對，重抓 " + p.url); if (t >= 2) throw new IOException("下載的內容和清單對不上，請稍後再試。");
        }
    }

    class Job { public string to; public long at; public Part part; public string from; public long fromAt; }
    class Old { public string file; public long at; }

    static bool SamePart(FileStream f, long at, Part p, byte[] buf) { if (at + p.bytes > f.Length) return false; f.Position = at; return Util.Fill(f, buf, (int)p.bytes) && Util.Sha(buf, 0, (int)p.bytes) == p.sha256; }
    Dictionary<string, Seen> LoadSeen() { try { if (File.Exists(SeenFile)) return Util.Json.Deserialize<Dictionary<string, Seen>>(File.ReadAllText(SeenFile, Encoding.UTF8)) ?? new Dictionary<string, Seen>(); } catch (Exception) { } return new Dictionary<string, Seen>(); }
    static bool Good(string path, Item f, Dictionary<string, Seen> seen) { Seen s; var i = new FileInfo(path); return i.Exists && i.Length == f.bytes && seen.TryGetValue(f.path, out s) && s.bytes == f.bytes && s.ticks == i.LastWriteTimeUtc.Ticks && s.key == Util.Key(f); }

    /// <summary>已經裝好、而且檔案都在的版本；沒有就是 null</summary>
    public Manifest Installed()
    {
        try { if (!File.Exists(OldMan) || File.Exists(SwapFile)) return null; Manifest m = Parse(File.ReadAllText(OldMan, Encoding.UTF8)); var seen = LoadSeen(); foreach (Item f in m.files) if (!Good(Full(f.path), f, seen)) return null; return m; }
        catch (Exception) { return null; }
    }
    /// <summary>更新沒成功時：照用電腦裡完整的舊版</summary>
    public bool UseInstalled() { Manifest m = Installed(); if (m == null) return false; man = m; Version = m.version; return true; }

    public void Run()
    {
        ServicePointManager.SecurityProtocol |= (SecurityProtocolType)3072; ServicePointManager.DefaultConnectionLimit = Threads + 2;
        Directory.CreateDirectory(Game); Directory.CreateDirectory(New);
        if (File.Exists(SwapFile)) Swap(Parse(File.ReadAllText(SwapFile, Encoding.UTF8)), File.ReadAllText(SwapFile, Encoding.UTF8));      // 上次換到一半：換完
        Stage = "檢查版本";
        try { text = Encoding.UTF8.GetString(Get(Url, 0, false, Installed() != null ? 2 : Tries)); }
        catch (IOException) { if (!Deep && UseInstalled()) { Offline = true; Stage = "完成"; Log("沒有網路，用電腦裡的 " + Version); return; } throw; }
        man = Parse(text); Version = man.version; var seen = LoadSeen();
        if (Deep) { seen.Clear(); Log("檢查全部檔案"); }

        // 電腦裡已經有的片（舊版的檔）：位置變了也認得，用到時會再驗雜湊
        var have = new Dictionary<string, Old>(); try { if (File.Exists(OldMan)) foreach (Item f in Parse(File.ReadAllText(OldMan, Encoding.UTF8)).files) { string p = Full(f.path); long at = 0; if (File.Exists(p)) foreach (Part x in f.parts) { if (!have.ContainsKey(x.sha256)) have[x.sha256] = new Old { file = p, at = at }; at += x.bytes; } } } catch (InvalidDataException) { have.Clear(); }
        var left = new List<Item>(); long room = 0, check = 0; var parts = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        // 大小對、但沒有驗過紀錄的檔（被動過、上次換到一半、按了修復）：原地逐片驗，好的就不用重組
        var ask = new List<Item>(); var buf = new byte[1 << 26]; foreach (Item f in man.files) { var i = new FileInfo(Full(f.path)); if (i.Exists && i.Length == f.bytes && !Good(i.FullName, f, seen)) { ask.Add(f); Total += f.bytes; } } if (ask.Count > 0) Stage = "檢查電腦裡的檔案";
        foreach (Item f in ask)
        {
            string p = Full(f.path); bool ok = true; long at = 0; using (var r = new FileStream(p, FileMode.Open, FileAccess.Read, FileShare.ReadWrite)) foreach (Part x in f.parts) { if (Stop) throw new OperationCanceledException(); if (ok && !SamePart(r, at, x, buf)) ok = false; at += x.bytes; Interlocked.Add(ref Done, x.bytes); }
            if (ok) { var i = new FileInfo(p); seen[f.path] = new Seen { bytes = i.Length, ticks = i.LastWriteTimeUtc.Ticks, key = Util.Key(f) }; } else { seen.Remove(f.path); Log("檔案和清單不同，要修：" + f.path); }
        }
        if (ask.Count > 0) Util.Write(SeenFile, Util.Json.Serialize(seen));
        foreach (Item f in man.files) if (!Good(Full(f.path), f, seen)) { left.Add(f); string t = Tmp(f); parts.Add(t); if (File.Exists(t)) check += f.bytes; else room += f.bytes; }
        foreach (string t in Directory.GetFiles(New, "*.part")) if (!parts.Contains(t)) File.Delete(t);      // 更早版本下載到一半、現在用不到的
        if (room > 0) { long free = long.MaxValue; try { free = new DriveInfo(Path.GetPathRoot(Dir)).AvailableFreeSpace; } catch (ArgumentException) { } if (free < room + (1L << 30)) throw new IOException(string.Format("磁碟空間不夠：需要 {0:F1} GB，現在剩 {1:F1} GB。請換一個磁碟或清出空間。", (room + (1L << 30)) / 1e9, free / 1e9)); }

        // 上次下載到一半的檔，逐片對雜湊，對的留著
        Stage = "檢查上次下載的部分"; Total = check; Done = 0; var jobs = new Queue<Job>(); var copy = new Queue<Job>(); long need = 0, move = 0;
        foreach (Item f in left)
        {
            string t = Tmp(f); bool was = File.Exists(t); long at = 0;
            using (var r = new FileStream(t, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.Read))
            {
                if (r.Length != f.bytes) r.SetLength(f.bytes);
                foreach (Part p in f.parts)
                {
                    if (Stop) throw new OperationCanceledException(); bool ok = was && SamePart(r, at, p, buf); if (was) Interlocked.Add(ref Done, p.bytes); Old o;
                    if (ok) Reused += p.bytes; else if (have.TryGetValue(p.sha256, out o)) { copy.Enqueue(new Job { to = t, at = at, part = p, from = o.file, fromAt = o.at }); move += p.bytes; } else { jobs.Enqueue(new Job { to = t, at = at, part = p }); need += p.size; }
                    at += p.bytes;
                }
            }
        }
        if (left.Count > 0) Log(string.Format("{0}：要換 {1} 個檔，下載 {2:F1} MB，沿用電腦裡的 {3:F1} MB", Version, left.Count, need / 1e6, (move + Reused) / 1e6));

        Stage = "沿用沒變的部分"; Total = move; Done = 0;
        foreach (Job j in copy)
        {
            if (Stop) throw new OperationCanceledException(); bool ok = false;
            using (var r = new FileStream(j.from, FileMode.Open, FileAccess.Read, FileShare.ReadWrite)) ok = SamePart(r, j.fromAt, j.part, buf);
            if (ok) { using (var w = new FileStream(j.to, FileMode.Open, FileAccess.Write, FileShare.ReadWrite)) { w.Position = j.at; w.Write(buf, 0, (int)j.part.bytes); } Reused += j.part.bytes; } else { jobs.Enqueue(j); need += j.part.size; }
            Interlocked.Add(ref Done, j.part.bytes);
        }

        Total = need; Done = 0; if (need > 0) Stage = "下載"; Exception bad = null; bool cancel = false;
        ThreadStart work = delegate
        {
            try
            {
                while (!Stop)
                {
                    Job j; lock (jobs) { if (jobs.Count == 0) return; j = jobs.Dequeue(); }
                    byte[] d = Fetch(j.part, true); using (var w = new FileStream(j.to, FileMode.Open, FileAccess.Write, FileShare.ReadWrite)) { w.Position = j.at; w.Write(d, 0, d.Length); }
                }
                cancel = true;
            }
            catch (OperationCanceledException) { cancel = true; }
            catch (Exception e) { lock (jobs) if (bad == null) bad = e; Stop = true; }
        };
        var pool = new List<Thread>(); for (int i = 0; i < Threads && jobs.Count > 0; i++) { var t = new Thread(work); t.IsBackground = true; pool.Add(t); } foreach (Thread t in pool) t.Start(); foreach (Thread t in pool) t.Join();
        if (bad != null) { Log("下載停住：" + bad.Message); throw bad; } if (Stop || cancel) throw new OperationCanceledException();

        // 從硬碟讀回來再驗一次，才算數
        Stage = "檢查下載好的檔案"; Total = 0; Done = 0; foreach (Item f in left) Total += f.bytes;
        foreach (Item f in left)
        {
            string t = Tmp(f); long at = 0; bool ok = true;
            using (var r = new FileStream(t, FileMode.Open, FileAccess.Read, FileShare.Read)) foreach (Part p in f.parts) { if (Stop) throw new OperationCanceledException(); if (!SamePart(r, at, p, buf)) { ok = false; break; } at += p.bytes; Interlocked.Add(ref Done, p.bytes); }
            if (!ok) throw new IOException("寫進硬碟後讀回來不一樣：" + f.path + "。請再按一次，只會重抓壞掉的部分。");
        }
        if (left.Count > 0 || !File.Exists(OldMan) || File.ReadAllText(OldMan, Encoding.UTF8) != text)
        {
            foreach (Item f in left) { string p = Full(f.path); if (File.Exists(p)) try { using (new FileStream(p, FileMode.Open, FileAccess.ReadWrite, FileShare.None)) { } } catch (IOException) { throw new IOException("遊戲還開著，請先關掉遊戲再按一次。"); } }
            Util.Write(SwapFile, text); Swap(man, text);
        }
        Stage = "完成"; Log(Version + " 裝好、驗過");
    }
    string Tmp(Item f) { return Path.Combine(New, Util.Key(f).Substring(0, 40) + "-" + Util.Sha(Encoding.UTF8.GetBytes(f.path), 0, Encoding.UTF8.GetByteCount(f.path)).Substring(0, 8) + ".part"); }

    /// <summary>整套換上去。swap.json 還在就代表沒換完，下次開會從這裡接著換，不會新舊混著跑</summary>
    void Swap(Manifest m, string t)
    {
        Stage = "換上新版"; var seen = LoadSeen(); var now = new Dictionary<string, Seen>(); var gone = new List<string>();
        if (File.Exists(OldMan)) try { foreach (Item f in Parse(File.ReadAllText(OldMan, Encoding.UTF8)).files) gone.Add(f.path); } catch (InvalidDataException) { }
        foreach (Item f in m.files)
        {
            string p = Full(f.path), n = Tmp(f); gone.Remove(f.path); bool ok = Good(p, f, seen);
            if (File.Exists(n)) { Directory.CreateDirectory(Path.GetDirectoryName(p)); if (File.Exists(p)) { File.SetAttributes(p, FileAttributes.Normal); File.Delete(p); } File.Move(n, p); ok = true; }
            var i = new FileInfo(p); if (ok && i.Exists && i.Length == f.bytes) now[f.path] = new Seen { bytes = i.Length, ticks = i.LastWriteTimeUtc.Ticks, key = Util.Key(f) };
        }
        foreach (string s in gone) { string p = Full(s); if (File.Exists(p)) File.Delete(p); Prune(Path.GetDirectoryName(p)); }      // 只刪自己裝過、新版沒有的
        Util.Write(SeenFile, Util.Json.Serialize(now)); Util.Write(OldMan, t); File.Delete(SwapFile);
    }
    void Prune(string d) { while (d.Length > Game.Length && Directory.Exists(d) && Directory.GetFileSystemEntries(d).Length == 0) { Directory.Delete(d); d = Path.GetDirectoryName(d); } }

    /// <summary>只刪清單上自己裝的檔；設定（game\…\Saved）和別人的檔都留著，資料夾空了才刪</summary>
    public void Remove()
    {
        var paths = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (string s in new[] { OldMan, SwapFile }) if (File.Exists(s)) try { foreach (Item f in Parse(File.ReadAllText(s, Encoding.UTF8)).files) paths.Add(Full(f.path)); } catch (InvalidDataException) { }
        foreach (string p in paths) if (File.Exists(p)) try { using (new FileStream(p, FileMode.Open, FileAccess.ReadWrite, FileShare.None)) { } } catch (IOException) { throw new IOException("遊戲還開著，請先關掉遊戲再移除。"); }
        foreach (string p in paths) { if (File.Exists(p)) File.Delete(p); Prune(Path.GetDirectoryName(p)); }
        if (Directory.Exists(New)) foreach (string p in Directory.GetFiles(New, "*.part")) File.Delete(p);
        foreach (string s in new[] { OldMan, SeenFile, SwapFile, Path.Combine(State, "log.txt") }) if (File.Exists(s)) File.Delete(s);
        foreach (string d in new[] { New, State, Game }) if (Directory.Exists(d) && Directory.GetFileSystemEntries(d).Length == 0) Directory.Delete(d);
    }
}

/// <summary>Windows 這邊的事：資料夾、捷徑、「已安裝的應用程式」、更新自己</summary>
public static class Install
{
    public const string Name = "蒼藍鎮魂曲 Unreal 版", ExeName = "蒼藍鎮魂曲.exe", Folder = "AzureRequiem_Unreal", Marker = "azr_unreal_install.txt", Default = @"C:\AceHighlander\" + Folder;
    const string Key = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\AzureRequiemUnreal";

    /// <summary>不是空的、也不是我們裝過的資料夾：裝進底下的子資料夾。網頁版（桌面版）的安裝資料夾不能用，它移除時會把裡面全部刪掉</summary>
    public static string Safe(string dir)
    {
        dir = Path.GetFullPath(dir); for (string d = dir; !string.IsNullOrEmpty(d); d = Path.GetDirectoryName(d)) if (File.Exists(Path.Combine(d, "Azure Requiem.exe"))) throw new IOException("這裡裝的是網頁版的桌面程式，請換一個資料夾，兩個版本要分開放。");
        if (Directory.Exists(dir) && !File.Exists(Path.Combine(dir, Marker)) && Directory.GetFileSystemEntries(dir).Length > 0) return Path.Combine(dir, Folder); return dir;
    }
    public static string Where() { try { using (var k = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(Key)) { string d = k == null ? null : k.GetValue("InstallLocation") as string; return d != null && File.Exists(Path.Combine(d, Marker)) ? d : null; } } catch (Exception) { return null; } }
    static string[] Links() { return new[] { Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), Name + ".lnk"), Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), Name + ".lnk") }; }

    /// <summary>開始下載前：把自己放進安裝資料夾、登記到「已安裝的應用程式」，下載到一半也能接著裝或移除</summary>
    public static void Begin(string dir, string url, bool register)
    {
        Directory.CreateDirectory(dir); File.WriteAllText(Path.Combine(dir, Marker), "蒼藍鎮魂曲 Unreal 版裝在這裡。要移除請用 Windows 的「已安裝的應用程式」。\r\n", Encoding.UTF8); string me = Path.Combine(dir, ExeName);
        if (!string.Equals(me, Util.Self, StringComparison.OrdinalIgnoreCase)) { int head; byte[] b = File.ReadAllBytes(Util.Self); Source.Read(b, out head); var x = new byte[head]; Array.Copy(b, x, head); Util.Write(me, Source.Join(x, url)); }
        if (register) using (var k = Microsoft.Win32.Registry.CurrentUser.CreateSubKey(Key)) { k.SetValue("DisplayName", Name); k.SetValue("Publisher", "AceHighlander"); k.SetValue("DisplayIcon", me); k.SetValue("InstallLocation", dir); k.SetValue("UninstallString", "\"" + me + "\" --uninstall"); k.SetValue("NoModify", 1); k.SetValue("NoRepair", 1); }
    }
    public static void Finish(string dir, Engine e, bool desktop)
    {
        string me = Path.Combine(dir, ExeName); string[] at = Links(); if (desktop) Link(at[0], me); Link(at[1], me);
        Listed(dir, e);
    }
    /// <summary>Windows「已安裝的應用程式」裡的版本和大小。更新後也要寫；登記的是別的資料夾就不動</summary>
    public static void Listed(string dir, Engine e)
    {
        if (!string.Equals(Where() ?? "", dir, StringComparison.OrdinalIgnoreCase)) return;
        using (var k = Microsoft.Win32.Registry.CurrentUser.CreateSubKey(Key)) { k.SetValue("DisplayVersion", e.Version); Manifest m = e.Installed(); if (m != null) k.SetValue("EstimatedSize", (int)(m.bytes / 1024), Microsoft.Win32.RegistryValueKind.DWord); }
    }
    static void Link(string at, string exe)
    {
        Type t = Type.GetTypeFromProgID("WScript.Shell"); object sh = Activator.CreateInstance(t), l = t.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, sh, new object[] { at }); Type u = l.GetType();
        u.InvokeMember("TargetPath", BindingFlags.SetProperty, null, l, new object[] { exe }); u.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, l, new object[] { Path.GetDirectoryName(exe) }); u.InvokeMember("Save", BindingFlags.InvokeMethod, null, l, null);
    }

    /// <summary>安裝資料夾裡的這個程式有新版：換掉自己，回傳 true 表示要重開</summary>
    public static bool Renew(Engine e, string url)
    {
        Part p = e.Setup; string me = Util.Self; if (p == null || !File.Exists(Path.Combine(Path.GetDirectoryName(me), Marker))) return false;
        int head; byte[] b = File.ReadAllBytes(me); Source.Read(b, out head); if (Util.Sha(b, 0, head) == p.sha256) return false;
        byte[] d = e.Fetch(p, false); string old = me + ".old"; if (File.Exists(old)) File.Delete(old); File.Move(me, old);
        try { Util.Write(me, Source.Join(d, url)); } catch (Exception) { if (!File.Exists(me)) File.Move(old, me); throw; }
        e.Log("啟動程式換成新版"); return true;
    }

    public static void Uninstall(string dir, string url)
    {
        if (!File.Exists(Path.Combine(dir, Marker))) throw new FileNotFoundException("這裡沒有裝過 " + Name); new Engine(url ?? "x/", dir).Remove();
        bool ours = string.Equals(Where() ?? "", dir, StringComparison.OrdinalIgnoreCase);
        if (ours) { foreach (string l in Links()) if (File.Exists(l)) File.Delete(l); Microsoft.Win32.Registry.CurrentUser.DeleteSubKeyTree(Key, false); }
        string me = Path.Combine(dir, ExeName); foreach (string s in new[] { Path.Combine(dir, Marker), me + ".old", me + ".tmp" }) if (File.Exists(s)) File.Delete(s);
        if (!string.Equals(me, Util.Self, StringComparison.OrdinalIgnoreCase)) { if (File.Exists(me)) File.Delete(me); if (Directory.GetFileSystemEntries(dir).Length == 0) Directory.Delete(dir); return; }
        // 正在執行的 exe 刪不掉自己：等這個程式結束再刪。rd 不加 /s，裡面還有別的東西就留著
        Process.Start(new ProcessStartInfo("cmd.exe", "/c ping -n 3 127.0.0.1 >nul & del \"" + me + "\" & rd \"" + dir + "\"") { CreateNoWindow = true, UseShellExecute = false, WorkingDirectory = Path.GetTempPath() });
    }

    [System.Runtime.InteropServices.DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    [System.Runtime.InteropServices.DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int how);
    [System.Runtime.InteropServices.DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    /// <summary>這個資料夾裡的遊戲已經開著：切回那個視窗，不開第二份</summary>
    public static bool Running(string dir)
    {
        string root = Path.Combine(Path.GetFullPath(dir), "game") + Path.DirectorySeparatorChar; bool yes = false;
        foreach (string n in new[] { "AzureRequiem-Win64-Shipping", "AzureRequiem" }) foreach (Process p in Process.GetProcessesByName(n)) using (p) try
        {
            if (!p.MainModule.FileName.StartsWith(root, StringComparison.OrdinalIgnoreCase)) continue; yes = true; IntPtr h = p.MainWindowHandle;
            if (h != IntPtr.Zero) { if (IsIconic(h)) ShowWindow(h, 9); SetForegroundWindow(h); return true; }
        }
        catch (Exception) { }      // 剛好結束、或看不到別人的程式
        return yes;
    }

    /// <summary>-NotInstalled：Unreal 把設定、存檔放在安裝資料夾裡（game\AzureRequiem\Saved），不放 AppData</summary>
    public static Process Play(Engine e) { return Process.Start(new ProcessStartInfo(e.Exe, "-NotInstalled") { WorkingDirectory = Path.GetDirectoryName(e.Exe), UseShellExecute = false }); }
}

public class MainForm : Form
{
    readonly Label title = new Label(), what = new Label(), detail = new Label(), where = new Label(); readonly CheckBox link = new CheckBox(); readonly LinkLabel fix = new LinkLabel();
    readonly ProgressBar bar = new ProgressBar(); readonly Button go = new Button(), pick = new Button(), stop = new Button(); readonly System.Windows.Forms.Timer tick = new System.Windows.Forms.Timer();
    readonly string url; readonly bool run, renew; string dir; bool busy, deep, setup; volatile bool ended, again; Engine eng; Exception err; Process game; DateTime started; long last; double speed; string phase = "";

    public MainForm(string url, string dir, bool installed, bool run, bool renew)
    {
        this.url = url; this.dir = dir; this.run = run; this.renew = renew; setup = !installed;
        SuspendLayout();
        Text = Install.Name; AutoScaleMode = AutoScaleMode.None; ClientSize = new Size(560, 300); FormBorderStyle = FormBorderStyle.FixedSingle; MaximizeBox = false; StartPosition = FormStartPosition.CenterScreen;
        try { Icon = Icon.ExtractAssociatedIcon(Util.Self); } catch (Exception) { }
        BackColor = Color.FromArgb(10, 16, 28); ForeColor = Color.White; Font = new Font("Microsoft JhengHei UI", 10f);
        title.SetBounds(28, 20, 504, 42); title.Font = new Font(Font.FontFamily, 18f, FontStyle.Bold); title.Text = "蒼藍鎮魂曲";
        what.SetBounds(28, 72, 504, 48); where.SetBounds(28, 126, 350, 44); where.ForeColor = Color.FromArgb(165, 180, 200);
        bar.SetBounds(28, 180, 504, 20); bar.Maximum = 1000; detail.SetBounds(28, 206, 504, 26); detail.ForeColor = Color.FromArgb(180, 195, 215);
        foreach (Button b in new[] { go, pick, stop }) { b.FlatStyle = FlatStyle.Flat; b.ForeColor = Color.White; b.BackColor = Color.FromArgb(32, 48, 74); }
        pick.SetBounds(388, 126, 144, 34); pick.Text = "換資料夾…"; link.SetBounds(28, 184, 300, 28); link.Text = "在桌面放捷徑"; link.Checked = true;
        go.SetBounds(28, 236, 504, 46); go.BackColor = Color.FromArgb(214, 120, 40); go.ForeColor = Color.Black; go.Font = new Font(Font.FontFamily, 12f, FontStyle.Bold); stop.SetBounds(388, 240, 144, 38); fix.SetBounds(388, 188, 144, 26); fix.Text = "檢查並修復檔案"; fix.LinkColor = Color.FromArgb(150, 190, 240); fix.TextAlign = ContentAlignment.MiddleRight;
        Controls.AddRange(new Control[] { title, what, where, bar, detail, link, fix, go, pick, stop });
        pick.Click += delegate { using (var d = new FolderBrowserDialog { Description = "遊戲要裝在哪個資料夾" }) if (d.ShowDialog(this) == DialogResult.OK) try { this.dir = Install.Safe(d.SelectedPath); Idle(null); } catch (Exception e) { what.Text = e.Message; } };
        go.Click += delegate { if (busy) return; Begin(); }; fix.LinkClicked += delegate { if (!busy) { deep = true; Begin(); } };
        stop.Click += delegate { if (eng == null) return; if (stop.Tag != null) { ended = false; if (eng.UseInstalled()) Play(); return; } eng.Stop = true; stop.Enabled = false; };
        tick.Interval = 250; tick.Tick += delegate { Step(); }; FormClosing += delegate { if (eng != null) eng.Stop = true; };
        // 螢幕縮放時字會自己變大，位置和大小在這裡照比例放大一次。不用內建的 AutoScale：150% 時它把說明文字放大兩次，蓋住「換資料夾」
        float k; using (Graphics g = CreateGraphics()) k = g.DpiX / 96f;
        if (k != 1) { ClientSize = new Size((int)(560 * k), (int)(300 * k)); foreach (Control c in Controls) c.SetBounds((int)(c.Left * k), (int)(c.Top * k), (int)(c.Width * k), (int)(c.Height * k)); }
        ResumeLayout(false); PerformLayout();
        Idle(null); if (installed) Shown += delegate { Begin(); };
    }

    void Idle(string s)
    {
        busy = false; tick.Stop(); bar.Visible = detail.Visible = false; go.Visible = true; string part = Path.Combine(dir, "state", "new"); bool half = setup && Directory.Exists(part) && Directory.GetFiles(part, "*.part").Length > 0; pick.Visible = link.Visible = setup; pick.Enabled = !(s != null && half); fix.Visible = !setup;
        what.Text = s ?? (half ? "上次下載到一半，按「接著下載」會從停下的地方繼續。" : "選好資料夾後按「安裝」，會從網路下載遊戲。中途關掉或斷線，下次會接著下載。"); where.Text = "裝在：" + dir; go.Text = !setup ? "再試一次" : half ? "接著下載" : "安裝";
        bool old = s != null && eng != null && new Engine(url, dir).Installed() != null; stop.Visible = old; if (old) { stop.Text = "先玩現在這版"; stop.Tag = "play"; stop.Enabled = true; go.Width = stop.Left - go.Left - go.Left / 3; } else go.Width = stop.Right - go.Left;
    }

    void Begin()
    {
        try { if (setup) dir = Install.Safe(dir); } catch (Exception e) { what.Text = e.Message; return; }
        busy = true; ended = again = false; err = null; last = 0; speed = 0; phase = ""; go.Visible = pick.Visible = link.Visible = fix.Visible = false; bar.Visible = detail.Visible = stop.Visible = true; stop.Tag = null; stop.Enabled = true; stop.Text = "暫停"; where.Text = "裝在：" + dir;
        eng = new Engine(url, dir) { Deep = deep }; deep = false; Engine e0 = eng; bool desk = link.Checked, first = setup;
        var t = new Thread(delegate()
        {
            try { Install.Begin(dir, url, true); e0.Run(); if (first) Install.Finish(dir, e0, desk); else Install.Listed(dir, e0); if (renew && !e0.Offline) try { again = Install.Renew(e0, url); } catch (IOException x) { e0.Log("啟動程式沒換成：" + x.Message); } }
            catch (Exception e) { err = e; }
            ended = true;
        }); t.IsBackground = true; t.Start(); tick.Start(); Step();
    }

    void Step()
    {
        if (game != null) { WaitGame(); return; }
        if (!ended)
        {
            long d = Interlocked.Read(ref eng.Done), n = eng.Total; string s = eng.Stage; if (s != phase) { phase = s; last = d; speed = 0; }
            what.Text = s + (eng.Version == "" ? "" : "　版本 " + eng.Version); bool sized = n > 0; bar.Style = sized ? ProgressBarStyle.Continuous : ProgressBarStyle.Marquee; if (sized) bar.Value = (int)Math.Max(0, Math.Min(1000, d * 1000 / n));
            double v = Math.Max(0, d - last) / (tick.Interval / 1000.0); last = d; speed = speed == 0 ? v : speed + (v - speed) * .06;
            detail.Text = !sized ? "" : string.Format("{0} / {1}{2}", Amount(d), Amount(n), s == "下載" && speed > 1e4 ? string.Format("　每秒 {0:F1} MB　大約還要 {1}", speed / 1e6, Span((n - d) / speed)) : ""); return;
        }
        if (err != null) { Idle(err is OperationCanceledException ? "已暫停。下載好的部分都留著。" : err is UnauthorizedAccessException ? "這個資料夾不能寫入，請換一個資料夾。" : err.Message); if (err is UnauthorizedAccessException) pick.Enabled = true; return; }
        if (again) { Process.Start(new ProcessStartInfo(Util.Self, "--renewed") { UseShellExecute = false }); Close(); return; }
        setup = false; if (!run) { Close(); return; } Play();
    }
    void Play()
    {
        try { game = Install.Play(eng); } catch (Exception e) { Idle("遊戲打不開：" + e.Message); return; }
        busy = true; started = DateTime.Now; go.Visible = stop.Visible = fix.Visible = false; bar.Visible = detail.Visible = true; bar.Style = ProgressBarStyle.Marquee; what.Text = (eng.Offline ? "沒有網路，用電腦裡的版本 " : "正在開啟遊戲　版本 ") + eng.Version; detail.Text = "第一次會準備著色器，遊戲畫面上有進度。"; tick.Start();
    }
    static string Amount(double b) { return b >= 1e9 ? (b / 1e9).ToString("F2") + " GB" : (b / 1e6).ToString("F0") + " MB"; }
    static string Span(double s) { return s < 90 ? Math.Ceiling(s) + " 秒" : Math.Ceiling(s / 60) + " 分鐘"; }

    /// <summary>遊戲視窗出現就關掉自己；遊戲自己結束就說清楚，不讓人對著空畫面等</summary>
    void WaitGame()
    {
        bool up = false; string n = Path.GetFileNameWithoutExtension(eng.Exe); foreach (string k in new[] { n, n + "-Win64-Shipping" }) foreach (Process p in Process.GetProcessesByName(k)) using (p) { p.Refresh(); if (p.MainWindowHandle != IntPtr.Zero) up = true; }
        if (up) { Close(); return; }
        if (game.HasExited) { int c = game.ExitCode; game = null; if (c == 0) { Close(); return; } eng.Log("遊戲結束代碼 " + c); Idle("遊戲沒有開起來（代碼 " + c + "）。需要支援 DirectX 12 的顯示卡和新的驅動程式。"); return; }
        double s = (DateTime.Now - started).TotalSeconds; if (s > 20) detail.Text = "還在開，已經 " + (int)s + " 秒。";
    }
}

static class Program
{
    [System.Runtime.InteropServices.DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [STAThread]
    static int Main(string[] a)
    {
        string url = null, dir = null; bool run = true, quiet = false, remove = false, links = true, deep = false, renewed = false;
        foreach (string s in a) { if (s.StartsWith("--url=")) url = s.Substring(6); else if (s.StartsWith("--dir=")) dir = s.Substring(6); else if (s == "--no-run") run = false; else if (s == "--quiet") quiet = true; else if (s == "--uninstall") remove = true; else if (s == "--no-shortcut") links = false; else if (s == "--verify") deep = true; else if (s == "--renewed") renewed = true; }
        if (quiet) Console.SetOut(new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true });
        int head; if (url == null) url = Source.Read(File.ReadAllBytes(Util.Self), out head); string home = Path.GetDirectoryName(Util.Self); bool inside = File.Exists(Path.Combine(home, Install.Marker));
        bool first; using (var one = new Mutex(true, "AzrUnrealSetup" + (dir == null ? "" : Util.Sha(Encoding.UTF8.GetBytes(dir), 0, Encoding.UTF8.GetByteCount(dir)).Substring(0, 12)), out first))
        {
            if (!first) try { first = one.WaitOne(renewed ? 10000 : 0); } catch (AbandonedMutexException) { first = true; }
            try
            {
                if (!first) throw new IOException("安裝程式已經開著了。");
                if (remove)
                {
                    string at = Path.GetFullPath(dir ?? (inside ? home : Install.Where() ?? home)); if (!quiet && MessageBox.Show("要移除「" + Install.Name + "」嗎？\n" + at + "\n\n操作設定和遊戲自己產生的幾個小檔會留著，你放進去的檔案不會動。", Install.Name, MessageBoxButtons.YesNo) != DialogResult.Yes) return 0;
                    Install.Uninstall(at, url); if (quiet) Console.WriteLine("OK 移除"); else MessageBox.Show("移除好了。", Install.Name); return 0;
                }
                if (url == null) throw new InvalidDataException("安裝檔不完整，請回下載頁重新下載。");
                try { if (inside && File.Exists(Util.Self + ".old")) File.Delete(Util.Self + ".old"); } catch (Exception) { }
                if (quiet)
                {
                    string at = Install.Safe(dir ?? Install.Default); var e = new Engine(url, at) { Deep = deep }; Install.Begin(at, url, links); e.Run(); if (links) Install.Finish(at, e, true); else Install.Listed(at, e);
                    bool again = !renewed && !e.Offline && Install.Renew(e, url); Console.WriteLine("OK {0} fetched={1} reused={2}{3}{4}", e.Version, e.Fetched, e.Reused, e.Offline ? " offline" : "", again ? " renewed" : ""); return 0;
                }
            }
            catch (Exception e) { if (quiet) Console.WriteLine("FAIL " + e.Message); else MessageBox.Show(e is UnauthorizedAccessException ? "這個資料夾不能寫入。" : e.Message, Install.Name); return 1; }
            try { SetProcessDPIAware(); } catch (EntryPointNotFoundException) { } Application.EnableVisualStyles(); Application.SetCompatibleTextRenderingDefault(false);
            string was = dir ?? (inside ? home : Install.Where()); bool have = was != null && File.Exists(Path.Combine(was, "state", "manifest.json"));
            if (have && run && Install.Running(was)) return 0;
            Application.Run(new MainForm(url, was ?? Install.Default, have, run, !renewed)); return 0;
        }
    }
}
