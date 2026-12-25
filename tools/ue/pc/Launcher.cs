// 蒼藍鎮魂曲　空拍機（電腦版）的下載與啟動程式。導演只拿到這一個 exe：點兩下 → 選資料夾 → 下載整個遊戲 → 自動開啟；之後再點只抓有變動的檔。
//   只用 Windows 內建的 .NET Framework 4.8（csc.exe 編，C# 5），不用安裝任何東西、不需要系統管理員權限。
//   清單與檔案在 R2 的 pc/（make_package.py 產生）。每一片用 SHA-256 驗過才寫進檔案；全部到齊、驗過才會啟動遊戲，不會新舊混在一起跑。
//   命令列（測試用）：--url=清單網址 --dir=資料夾 --no-run；加 --quiet 不開視窗，結果看結束碼。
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

[assembly: AssemblyTitle("蒼藍鎮魂曲 空拍機")]
[assembly: AssemblyProduct("蒼藍鎮魂曲 空拍機")]
[assembly: AssemblyVersion("1.0.0.0")]

public class Part { public string url; public long bytes; public long size; public string sha256; public bool gz; }
public class Item { public string path; public long bytes; public List<Part> parts; }
public class Manifest { public string format; public string version; public string exe; public List<Item> files; }
/// <summary>這台電腦上已經驗過的檔（大小和時間沒變就不用重算雜湊）</summary>
public class Seen { public long bytes; public long ticks; public string key; }

/// <summary>下載的部分，和畫面分開，測試時可以單獨跑</summary>
public class Engine
{
    const int Threads = 6, Tries = 6;
    public string Url, Dir, Stage = "", Version = "";
    public long Total, Done;
    public volatile bool Stop;
    public bool Offline;
    readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
    Manifest man;
    string State { get { return Path.Combine(Dir, "installed.json"); } }

    public Engine(string url, string dir) { Url = url; Dir = Path.GetFullPath(dir); }
    public string Exe { get { return man == null ? null : Full(man.exe); } }

    static string Hex(byte[] b) { return BitConverter.ToString(b).Replace("-", "").ToLowerInvariant(); }
    /// <summary>清單裡的路徑只能落在安裝資料夾裡面</summary>
    string Full(string rel)
    {
        string p = Path.GetFullPath(Path.Combine(Dir, rel.Replace('/', Path.DirectorySeparatorChar)));
        if (!p.StartsWith(Dir.TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("清單裡有不正常的路徑：" + rel);
        return p;
    }
    static string Key(Item f) { var s = new StringBuilder(); foreach (Part p in f.parts) s.Append(p.sha256); using (var h = SHA256.Create()) return Hex(h.ComputeHash(Encoding.ASCII.GetBytes(s.ToString()))); }

    byte[] Get(string url, long expect)
    {
        for (int t = 1; ; t++)
        {
            try
            {
                var q = (HttpWebRequest)WebRequest.Create(url);
                q.UserAgent = "AzrPcLauncher/1.0"; q.Timeout = 30000; q.ReadWriteTimeout = 30000; q.KeepAlive = true;
                using (var r = (HttpWebResponse)q.GetResponse()) using (Stream s = r.GetResponseStream())
                {
                    var m = new MemoryStream(expect > 0 ? (int)expect : 65536); var b = new byte[81920]; int n;
                    while ((n = s.Read(b, 0, b.Length)) > 0) { if (Stop) throw new OperationCanceledException(); m.Write(b, 0, n); }
                    if (expect > 0 && m.Length != expect) throw new IOException("只收到 " + m.Length + "／" + expect);
                    return m.ToArray();
                }
            }
            catch (OperationCanceledException) { throw; }
            catch (Exception e)
            {
                if (!(e is WebException || e is IOException)) throw;
                if (t >= Tries || Stop) throw new IOException("下載失敗（" + e.Message + "）", e);
                Thread.Sleep(1000 << Math.Min(t, 4));
            }
        }
    }

    static byte[] Unzip(byte[] z, long bytes)
    {
        var o = new MemoryStream((int)bytes); using (var g = new GZipStream(new MemoryStream(z), CompressionMode.Decompress)) g.CopyTo(o); return o.ToArray();
    }

    static bool SamePart(FileStream f, long at, Part p, byte[] buf)
    {
        if (at + p.bytes > f.Length) return false;
        f.Position = at; int got = 0; while (got < p.bytes) { int n = f.Read(buf, got, (int)p.bytes - got); if (n <= 0) return false; got += n; }
        using (var h = SHA256.Create()) return Hex(h.ComputeHash(buf, 0, (int)p.bytes)) == p.sha256;
    }

    class Job { public string file; public long at; public Part part; public object gate; }

    public void Run()
    {
        ServicePointManager.SecurityProtocol |= (SecurityProtocolType)3072;      // TLS 1.2
        ServicePointManager.DefaultConnectionLimit = Threads + 2;
        Directory.CreateDirectory(Dir);
        Stage = "檢查版本";
        string text = null; bool mine = false;
        try { text = Encoding.UTF8.GetString(Get(Url, 0)); }
        catch (IOException) { string old = Path.Combine(Dir, "manifest.json"); if (!File.Exists(old) || !File.Exists(State)) throw; text = File.ReadAllText(old, Encoding.UTF8); mine = Offline = true; }
        man = json.Deserialize<Manifest>(text);
        if (man == null || man.format != "AzrPc" || man.files == null || man.files.Count == 0) throw new InvalidDataException("版本清單讀不懂，請下載最新的啟動程式。");
        Version = man.version;

        var seen = new Dictionary<string, Seen>(); try { if (File.Exists(State)) seen = json.Deserialize<Dictionary<string, Seen>>(File.ReadAllText(State, Encoding.UTF8)) ?? seen; } catch (Exception) { seen = new Dictionary<string, Seen>(); }
        Stage = "檢查電腦裡的檔案";
        var jobs = new Queue<Job>(); var left = new List<Item>(); long all = 0, need = 0; byte[] buf = null;
        foreach (Item f in man.files) foreach (Part p in f.parts) all += p.size;
        Total = all;
        foreach (Item f in man.files)
        {
            if (Stop) throw new OperationCanceledException();
            string path = Full(f.path); var info = new FileInfo(path); Seen s;
            if (info.Exists && info.Length == f.bytes && seen.TryGetValue(f.path, out s) && s.bytes == f.bytes && s.ticks == info.LastWriteTimeUtc.Ticks && s.key == Key(f)) { foreach (Part p in f.parts) Done += p.size; continue; }
            left.Add(f); long at = 0; object gate = new object(); FileStream r = info.Exists ? new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite) : null;
            try
            {
                foreach (Part p in f.parts)
                {
                    if (buf == null || buf.Length < p.bytes) buf = new byte[Math.Max(p.bytes, 1 << 24)];
                    if (r != null && SamePart(r, at, p, buf)) Interlocked.Add(ref Done, p.size); else { jobs.Enqueue(new Job { file = path, at = at, part = p, gate = gate }); need += p.bytes; }
                    at += p.bytes;
                }
            }
            finally { if (r != null) r.Dispose(); }
        }
        if (mine && jobs.Count > 0) throw new IOException("現在連不上網路，而且電腦裡的檔案不完整。");
        if (need > 0) { long free = new DriveInfo(Path.GetPathRoot(Dir)).AvailableFreeSpace; if (free < need + (1L << 30)) throw new IOException(string.Format("磁碟空間不夠：還需要 {0:F1} GB，現在剩 {1:F1} GB。", (need + (1L << 30)) / 1e9, free / 1e9)); }

        // 先把會變的檔從「已驗過」名單拿掉：中途關掉的話，下次會重新檢查，不會誤用一半新一半舊的檔
        if (left.Count > 0) { foreach (Item f in left) seen.Remove(f.path); Save(seen); }
        foreach (Item f in left)
        {
            string path = Full(f.path); Directory.CreateDirectory(Path.GetDirectoryName(path));
            using (var w = new FileStream(path, FileMode.OpenOrCreate, FileAccess.Write, FileShare.ReadWrite)) if (w.Length != f.bytes) w.SetLength(f.bytes);
        }
        Stage = "下載"; Exception bad = null; string root = Url.Substring(0, Url.LastIndexOf('/') + 1);
        ThreadStart work = delegate
        {
            try
            {
                while (!Stop)
                {
                    Job j; lock (jobs) { if (jobs.Count == 0) return; j = jobs.Dequeue(); }
                    byte[] d = null;
                    for (int t = 0; ; t++)
                    {
                        d = Get(root + j.part.url, j.part.size); if (j.part.gz) d = Unzip(d, j.part.bytes);
                        using (var h = SHA256.Create()) if (d.Length == j.part.bytes && Hex(h.ComputeHash(d)) == j.part.sha256) break;
                        if (t >= 2) throw new InvalidDataException("下載的內容和清單對不上：" + j.part.url);
                    }
                    lock (j.gate) using (var w = new FileStream(j.file, FileMode.Open, FileAccess.Write, FileShare.ReadWrite)) { w.Position = j.at; w.Write(d, 0, d.Length); }
                    Interlocked.Add(ref Done, j.part.size);
                }
            }
            catch (Exception e) { if (bad == null) bad = e; Stop = true; }
        };
        var pool = new List<Thread>(); for (int i = 0; i < Threads; i++) { var t = new Thread(work); t.IsBackground = true; t.Start(); pool.Add(t); }
        foreach (Thread t in pool) t.Join();
        if (bad != null) throw bad; if (Stop) throw new OperationCanceledException();

        // 寫完以後從硬碟讀回來再驗一次，才算數
        Stage = "檢查下載好的檔案";
        foreach (Item f in left)
        {
            string path = Full(f.path); long at = 0;
            using (var r = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite)) foreach (Part p in f.parts) { if (!SamePart(r, at, p, buf)) throw new IOException("寫進硬碟後讀回來不一樣：" + f.path + "，請再按一次。"); at += p.bytes; }
            var i = new FileInfo(path); seen[f.path] = new Seen { bytes = i.Length, ticks = i.LastWriteTimeUtc.Ticks, key = Key(f) };
        }
        // 舊版有、新版沒有的檔：只刪自己裝過的
        var keep = new HashSet<string>(); foreach (Item f in man.files) keep.Add(f.path);
        foreach (string k in new List<string>(seen.Keys)) if (!keep.Contains(k)) { try { File.Delete(Full(k)); } catch (IOException) { } seen.Remove(k); }
        Save(seen);
        if (!mine) File.WriteAllText(Path.Combine(Dir, "manifest.json"), text, new UTF8Encoding(false));
        Stage = "完成";
    }
    void Save(Dictionary<string, Seen> s) { string t = State + ".tmp"; File.WriteAllText(t, json.Serialize(s), new UTF8Encoding(false)); if (File.Exists(State)) File.Delete(State); File.Move(t, State); }
}

public class MainForm : Form
{
    readonly Label title = new Label(), what = new Label(), detail = new Label(), where = new Label();
    readonly ProgressBar bar = new ProgressBar();
    readonly Button go = new Button(), pick = new Button();
    readonly System.Windows.Forms.Timer tick = new System.Windows.Forms.Timer();
    readonly string url; readonly bool run; string dir; Engine eng; Exception err; bool busy, ended;
    Process game; DateTime started; long lastDone; double speed;

    static string Memo { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "AzureRequiemUE", "install.txt"); } }

    public MainForm(string url, string dir, bool run)
    {
        this.url = url; this.run = run; this.dir = dir; bool known = dir != null;
        if (!known && File.Exists(Memo)) { this.dir = File.ReadAllText(Memo, Encoding.UTF8).Trim(); known = Directory.Exists(this.dir); }
        if (!known) this.dir = @"C:\AceHighlander\AzureRequiemUE";
        Text = "蒼藍鎮魂曲　空拍機"; AutoScaleMode = AutoScaleMode.Dpi; AutoScaleDimensions = new SizeF(96, 96); ClientSize = new Size(560, 270); FormBorderStyle = FormBorderStyle.FixedSingle; MaximizeBox = false; StartPosition = FormStartPosition.CenterScreen;
        BackColor = Color.FromArgb(10, 16, 28); ForeColor = Color.White; Font = new Font("Microsoft JhengHei UI", 10f);
        title.SetBounds(28, 22, 500, 40); title.Font = new Font(Font.FontFamily, 18f, FontStyle.Bold); title.Text = "蒼藍鎮魂曲　空拍機";
        what.SetBounds(28, 76, 500, 26); detail.SetBounds(28, 142, 504, 44); detail.ForeColor = Color.FromArgb(180, 195, 215);
        bar.SetBounds(28, 108, 504, 20); bar.Maximum = 1000;
        where.SetBounds(28, 196, 344, 44); where.ForeColor = Color.FromArgb(150, 165, 185); where.AutoEllipsis = true;
        foreach (Button b in new[] { go, pick }) { b.FlatStyle = FlatStyle.Flat; b.ForeColor = Color.White; b.BackColor = Color.FromArgb(32, 48, 74); }
        pick.SetBounds(384, 194, 148, 32); pick.Text = "換資料夾…"; go.SetBounds(28, 138, 504, 44); go.Text = "下載並開始"; go.BackColor = Color.FromArgb(214, 120, 40);
        Controls.AddRange(new Control[] { title, what, bar, detail, where, go, pick });
        pick.Click += delegate
        {
            using (var d = new FolderBrowserDialog { Description = "遊戲要放在哪個資料夾", SelectedPath = Directory.Exists(this.dir) ? this.dir : "" })
                if (d.ShowDialog(this) == DialogResult.OK) { this.dir = Path.GetFileName(d.SelectedPath.TrimEnd('\\')) == "AzureRequiemUE" ? d.SelectedPath : Path.Combine(d.SelectedPath, "AzureRequiemUE"); Idle("第一次會下載整個遊戲，之後只下載有更新的部分。"); }
        };
        go.Click += delegate { Begin(); };
        tick.Interval = 500; tick.Tick += delegate { Step(); };
        FormClosing += delegate { if (eng != null) eng.Stop = true; };
        Idle("第一次會下載整個遊戲，之後只下載有更新的部分。");
        if (known) Shown += delegate { Begin(); };      // 裝過了：直接檢查更新、開始
    }
    void Idle(string s) { busy = false; what.Text = s; bar.Visible = detail.Visible = false; go.Visible = pick.Enabled = true; where.Text = "放在：" + dir; tick.Stop(); }

    void Begin()
    {
        if (busy) return; busy = true; ended = false; err = null; lastDone = 0; speed = 0; game = null; bar.Visible = detail.Visible = true; go.Visible = pick.Enabled = false; bar.Style = ProgressBarStyle.Continuous; bar.Value = 0; where.Text = "放在：" + dir;
        eng = new Engine(url, dir);
        var t = new Thread(delegate() { try { eng.Run(); } catch (Exception e) { err = e; } ended = true; }); t.IsBackground = true; t.Start(); tick.Start(); Step();
    }

    void Step()
    {
        if (game != null) { WaitGame(); return; }
        if (!ended)
        {
            long d = Interlocked.Read(ref eng.Done), n = Math.Max(1, eng.Total); what.Text = eng.Stage + (eng.Version == "" ? "" : "（版本 " + eng.Version + "）"); bar.Value = (int)Math.Min(1000, d * 1000 / n);
            double v = (d - lastDone) / (tick.Interval / 1000.0); lastDone = d; if (eng.Stage == "下載") speed = speed == 0 ? v : speed + (v - speed) * 0.1;
            detail.Text = eng.Total == 0 ? "" : string.Format("{0:F0} / {1:F0} MB{2}", d / 1e6, n / 1e6, eng.Stage == "下載" && speed > 1e4 ? string.Format("　每秒 {0:F1} MB　大約還要 {1}", speed / 1e6, Span((n - d) / speed)) : "");
            return;
        }
        if (err != null) { string m = err is OperationCanceledException ? "已停止。" : err is UnauthorizedAccessException ? "這個資料夾不能寫入，請換一個資料夾。" : err.Message; Idle(m); go.Text = "再試一次（會接著下載）"; return; }
        Directory.CreateDirectory(Path.GetDirectoryName(Memo)); File.WriteAllText(Memo, dir, new UTF8Encoding(false));
        if (!run) { Close(); return; }
        try { game = Process.Start(new ProcessStartInfo(eng.Exe) { WorkingDirectory = Path.GetDirectoryName(eng.Exe), UseShellExecute = false }); }
        catch (Exception e) { Idle("遊戲打不開：" + e.Message); return; }
        started = DateTime.Now; what.Text = "正在開啟遊戲"; detail.Text = "第一次會編譯著色器，畫面上會顯示進度。"; bar.Style = ProgressBarStyle.Marquee;
    }
    static string Span(double s) { return s < 90 ? Math.Ceiling(s) + " 秒" : Math.Ceiling(s / 60) + " 分鐘"; }

    /// <summary>遊戲視窗出現就關掉自己；遊戲自己結束就說清楚，不要讓人對著空畫面等</summary>
    void WaitGame()
    {
        if (game.HasExited) { int c = game.ExitCode; game = null; if (c == 0) { Close(); return; } Idle("遊戲沒有開起來（代碼 " + c + "）。需要支援 DirectX 12 的顯示卡和新的驅動程式。"); go.Text = "再試一次"; return; }
        bool up = GameWindow(); if (up || (DateTime.Now - started).TotalSeconds > 180) Close();
    }
    /// <summary>最上層的 exe 只負責叫起真正的遊戲程式，所以也要找同名的 -Shipping 程式</summary>
    bool GameWindow()
    {
        string n = Path.GetFileNameWithoutExtension(eng.Exe);
        foreach (string k in new[] { n, n + "-Win64-Shipping" }) foreach (Process p in Process.GetProcessesByName(k)) using (p) { p.Refresh(); if (p.MainWindowHandle != IntPtr.Zero) return true; }
        return false;
    }
}

static class Program
{
    const string DefaultUrl = "https://acehighlander.com/azure_requiem/pc/manifest.json";
    [System.Runtime.InteropServices.DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [STAThread]
    static int Main(string[] a)
    {
        string url = DefaultUrl, dir = null; bool run = true, quiet = false;
        foreach (string s in a) { if (s.StartsWith("--url=")) url = s.Substring(6); else if (s.StartsWith("--dir=")) dir = s.Substring(6); else if (s == "--no-run") run = false; else if (s == "--quiet") quiet = true; }
        if (quiet) { var e = new Engine(url, dir); try { e.Run(); Console.WriteLine("OK " + e.Version + " " + e.Done + "/" + e.Total + (e.Offline ? " offline" : "")); return 0; } catch (Exception x) { Console.WriteLine("FAIL " + x.Message); return 1; } }
        SetProcessDPIAware(); Application.EnableVisualStyles(); Application.SetCompatibleTextRenderingDefault(false); Application.Run(new MainForm(url, dir, run)); return 0;
    }
}
