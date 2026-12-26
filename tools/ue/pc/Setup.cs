// 蒼藍鎮魂曲　自由飛行的安裝程式：一個 exe 裝完整個遊戲，不連網、不用系統管理員權限、可以選安裝資料夾。
//   只用 Windows 內建的 .NET Framework 4.8（csc.exe 編，C# 5）。
//   做安裝檔：Setup.exe --pack <遊戲資料夾> <輸出.exe> <版本> <遊戲 exe 的相對路徑>，把遊戲接在自己後面。
//   檔案格式：[安裝程式][每個檔 deflate][清單][清單位置 8 位元組]["AZRSETUP1"]
//   測試用：--quiet --dir=資料夾 [--no-shortcut]，結果看結束碼。移除：--uninstall
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("蒼藍鎮魂曲 自由飛行 安裝程式")]
[assembly: AssemblyProduct("蒼藍鎮魂曲 自由飛行")]
[assembly: AssemblyVersion("1.0.0.0")]

public class Entry { public string Path; public long Bytes, At; public byte[] Sha; }

public class Package
{
    const string Tag = "AZRSETUP1";
    public string Version = "", Exe = ""; public long Head, Total; public List<Entry> Files = new List<Entry>();
    public static string Self { get { return Assembly.GetExecutingAssembly().Location; } }

    public static Package Open(Stream f)
    {
        if (f.Length < 17) return null;
        f.Position = f.Length - 17; var r = new BinaryReader(f, Encoding.UTF8); long at = r.ReadInt64();
        if (Encoding.ASCII.GetString(r.ReadBytes(9)) != Tag) return null;
        f.Position = at; var p = new Package { Version = r.ReadString(), Exe = r.ReadString(), Head = r.ReadInt64() }; int n = r.ReadInt32();
        for (int i = 0; i < n; i++) { var e = new Entry { Path = r.ReadString(), Bytes = r.ReadInt64(), At = r.ReadInt64(), Sha = r.ReadBytes(32) }; p.Files.Add(e); p.Total += e.Bytes; }
        return p;
    }

    public static void Pack(string game, string outExe, string version, string exe)
    {
        game = Path.GetFullPath(game).TrimEnd('\\', '/');
        if (!File.Exists(Path.Combine(game, exe))) throw new FileNotFoundException("找不到 " + exe);
        var list = new List<Entry>(); var buf = new byte[1 << 20];
        using (var o = new FileStream(outExe, FileMode.CreateNew, FileAccess.Write))
        {
            using (var me = new FileStream(Self, FileMode.Open, FileAccess.Read, FileShare.Read)) me.CopyTo(o);
            long head = o.Position;
            foreach (string f in Directory.GetFiles(game, "*", SearchOption.AllDirectories))
            {
                var e = new Entry { Path = f.Substring(game.Length + 1).Replace('\\', '/'), At = o.Position };
                using (var h = SHA256.Create()) using (var s = new FileStream(f, FileMode.Open, FileAccess.Read, FileShare.Read)) using (var z = new DeflateStream(o, CompressionLevel.Fastest, true))
                {
                    int n; while ((n = s.Read(buf, 0, buf.Length)) > 0) { h.TransformBlock(buf, 0, n, null, 0); z.Write(buf, 0, n); e.Bytes += n; }
                    h.TransformFinalBlock(buf, 0, 0); e.Sha = h.Hash;
                }
                list.Add(e);
            }
            long at = o.Position; var w = new BinaryWriter(o, Encoding.UTF8); w.Write(version); w.Write(exe.Replace('\\', '/')); w.Write(head); w.Write(list.Count);
            foreach (Entry e in list) { w.Write(e.Path); w.Write(e.Bytes); w.Write(e.At); w.Write(e.Sha); }
            w.Write(at); w.Write(Encoding.ASCII.GetBytes(Tag)); w.Flush();
            if (o.Length > 4000000000L) throw new IOException("安裝檔超過 4 GB，Windows 開不起來");
        }
    }
}

public class Installer
{
    public const string Folder = "AzureRequiemSkyJet", List = "安裝清單.txt", Name = "蒼藍鎮魂曲 自由飛行";
    const string Key = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\AzureRequiemSkyJet";
    public long Done, Total = 1; public string Stage = "準備"; public volatile bool Stop; public string Exe = "";

    static string Full(string dir, string rel)
    {
        string root = Path.GetFullPath(dir).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar, p = Path.GetFullPath(Path.Combine(root, rel.Replace('/', Path.DirectorySeparatorChar)));
        if (!p.StartsWith(root, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("清單裡有不正常的路徑：" + rel);
        return p;
    }
    /// <summary>不是空的、也不是我們裝過的資料夾：裝進底下的子資料夾，不跟別的東西混在一起</summary>
    public static string Safe(string dir)
    {
        dir = Path.GetFullPath(dir);
        if (Directory.Exists(dir) && !File.Exists(Path.Combine(dir, List)) && Directory.GetFileSystemEntries(dir).Length > 0) return Path.Combine(dir, Folder);
        return dir;
    }

    public void Run(string dir, bool shortcut)
    {
        using (var f = new FileStream(Package.Self, FileMode.Open, FileAccess.Read, FileShare.Read))
        {
            Package p = Package.Open(f); if (p == null) throw new InvalidDataException("安裝檔不完整，請重新下載。");
            Total = Math.Max(1, p.Total); Exe = Full(dir, p.Exe);
            Directory.CreateDirectory(dir);
            long free = new DriveInfo(Path.GetPathRoot(Path.GetFullPath(dir))).AvailableFreeSpace; if (free < p.Total + (1L << 30)) throw new IOException(string.Format("磁碟空間不夠：需要 {0:F1} GB，現在剩 {1:F1} GB。", (p.Total + (1L << 30)) / 1e9, free / 1e9));
            string log = Path.Combine(dir, List); var old = new List<string>(); if (File.Exists(log)) old.AddRange(File.ReadAllLines(log, Encoding.UTF8));
            var now = new List<string>(); foreach (Entry e in p.Files) now.Add(e.Path); now.Add("移除.exe");
            var both = new List<string>(now); foreach (string s in old) if (!both.Contains(s)) both.Add(s);
            File.WriteAllLines(log, both.ToArray(), new UTF8Encoding(false));      // 先記下來：中途停掉也移除得乾淨
            Stage = "安裝"; var buf = new byte[1 << 20];
            foreach (Entry e in p.Files)
            {
                string path = Full(dir, e.Path); Directory.CreateDirectory(Path.GetDirectoryName(path)); f.Position = e.At; long got = 0;
                using (var h = SHA256.Create())
                {
                    using (var z = new DeflateStream(f, CompressionMode.Decompress, true)) using (var w = new FileStream(path, FileMode.Create, FileAccess.Write))
                    {
                        int n; while (got < e.Bytes && (n = z.Read(buf, 0, (int)Math.Min(buf.Length, e.Bytes - got))) > 0) { if (Stop) throw new OperationCanceledException(); h.TransformBlock(buf, 0, n, null, 0); w.Write(buf, 0, n); got += n; Interlocked.Add(ref Done, n); }
                    }
                    h.TransformFinalBlock(buf, 0, 0); bool same = got == e.Bytes; for (int i = 0; same && i < 32; i++) same = h.Hash[i] == e.Sha[i];
                    if (!same) throw new InvalidDataException("安裝檔壞了（" + e.Path + "），請重新下載。");
                }
            }
            f.Position = 0; string un = Path.Combine(dir, "移除.exe");
            using (var w = new FileStream(un, FileMode.Create, FileAccess.Write)) { long left = p.Head; int n; while (left > 0 && (n = f.Read(buf, 0, (int)Math.Min(left, buf.Length))) > 0) { w.Write(buf, 0, n); left -= n; } }
            foreach (string s in old) if (!now.Contains(s)) { string x = Full(dir, s); if (File.Exists(x)) File.Delete(x); }
            File.WriteAllLines(log, now.ToArray(), new UTF8Encoding(false));
            if (shortcut)
            {
                foreach (string at in Links()) Link(at, Exe);
                using (var k = Microsoft.Win32.Registry.CurrentUser.CreateSubKey(Key)) { k.SetValue("DisplayName", Name); k.SetValue("DisplayVersion", p.Version); k.SetValue("Publisher", "AceHighlander"); k.SetValue("DisplayIcon", Exe); k.SetValue("InstallLocation", dir); k.SetValue("UninstallString", "\"" + un + "\" --uninstall"); k.SetValue("EstimatedSize", (int)(p.Total / 1024), Microsoft.Win32.RegistryValueKind.DWord); }
            }
            Stage = "完成";
        }
    }

    static string[] Links() { return new[] { Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), Name + ".lnk"), Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), Name + ".lnk") }; }
    static void Link(string at, string exe)
    {
        Type t = Type.GetTypeFromProgID("WScript.Shell"); object sh = Activator.CreateInstance(t), l = t.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, sh, new object[] { at }); Type u = l.GetType();
        u.InvokeMember("TargetPath", BindingFlags.SetProperty, null, l, new object[] { exe }); u.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, l, new object[] { Path.GetDirectoryName(exe) }); u.InvokeMember("Save", BindingFlags.InvokeMethod, null, l, null);
    }

    /// <summary>只刪清單上自己裝的檔；資料夾空了才刪</summary>
    public static void Remove(string dir)
    {
        string log = Path.Combine(dir, List); if (!File.Exists(log)) throw new FileNotFoundException("這裡沒有裝過遊戲");
        var dirs = new HashSet<string>(StringComparer.OrdinalIgnoreCase); string me = Path.GetFullPath(Package.Self), root = Path.GetFullPath(dir).TrimEnd('\\', '/'); bool self = false;
        foreach (string s in File.ReadAllLines(log, Encoding.UTF8))
        {
            if (s.Length == 0) continue; string p = Full(dir, s);
            for (string d = Path.GetDirectoryName(p); d.Length > root.Length; d = Path.GetDirectoryName(d)) dirs.Add(d);
            if (string.Equals(p, me, StringComparison.OrdinalIgnoreCase)) self = true; else if (File.Exists(p)) File.Delete(p);
        }
        File.Delete(log);
        var order = new List<string>(dirs); order.Sort(delegate(string a, string b) { return b.Length - a.Length; });
        foreach (string d in order) if (Directory.Exists(d) && Directory.GetFileSystemEntries(d).Length == 0) Directory.Delete(d);
        foreach (string l in Links()) if (File.Exists(l)) File.Delete(l);
        Microsoft.Win32.Registry.CurrentUser.DeleteSubKeyTree(Key, false);
        if (self) Process.Start(new ProcessStartInfo("cmd.exe", "/c ping -n 3 127.0.0.1 >nul & del \"" + me + "\" & rd \"" + root + "\"") { CreateNoWindow = true, UseShellExecute = false, WorkingDirectory = Path.GetTempPath() });      // rd 不加 /s：裡面還有別的東西就不刪
    }
}

public class SetupForm : Form
{
    readonly Label title = new Label(), what = new Label(), where = new Label(); readonly ProgressBar bar = new ProgressBar(); readonly Button go = new Button(), pick = new Button();
    readonly System.Windows.Forms.Timer tick = new System.Windows.Forms.Timer(); string dir; Installer ins; Exception err; volatile bool ended; bool busy, done;

    public SetupForm(string dir, string version)
    {
        this.dir = dir; Text = Installer.Name; AutoScaleMode = AutoScaleMode.Dpi; AutoScaleDimensions = new SizeF(96, 96); ClientSize = new Size(560, 250); FormBorderStyle = FormBorderStyle.FixedSingle; MaximizeBox = false; StartPosition = FormStartPosition.CenterScreen;
        try { Icon = Icon.ExtractAssociatedIcon(Package.Self); } catch (Exception) { }
        BackColor = Color.FromArgb(10, 16, 28); ForeColor = Color.White; Font = new Font("Microsoft JhengHei UI", 10f);
        title.SetBounds(28, 22, 500, 40); title.Font = new Font(Font.FontFamily, 18f, FontStyle.Bold); title.Text = "蒼藍鎮魂曲　自由飛行";
        what.SetBounds(28, 70, 504, 26); what.Text = "版本 " + version; where.SetBounds(28, 108, 344, 44); where.ForeColor = Color.FromArgb(180, 195, 215); where.AutoEllipsis = true; where.Text = "裝在：" + dir;
        foreach (Button b in new[] { go, pick }) { b.FlatStyle = FlatStyle.Flat; b.ForeColor = Color.White; b.BackColor = Color.FromArgb(32, 48, 74); }
        pick.SetBounds(384, 106, 148, 32); pick.Text = "換資料夾…"; bar.SetBounds(28, 168, 504, 20); bar.Maximum = 1000; bar.Visible = false; go.SetBounds(28, 176, 504, 48); go.Text = "安裝"; go.BackColor = Color.FromArgb(214, 120, 40);
        Controls.AddRange(new Control[] { title, what, where, bar, go, pick });
        pick.Click += delegate { using (var d = new FolderBrowserDialog { Description = "遊戲要裝在哪個資料夾" }) if (d.ShowDialog(this) == DialogResult.OK) { this.dir = Installer.Safe(d.SelectedPath); where.Text = "裝在：" + this.dir; } };
        go.Click += delegate { if (done) { Process.Start(new ProcessStartInfo(ins.Exe) { WorkingDirectory = Path.GetDirectoryName(ins.Exe), UseShellExecute = false }); Close(); } else Begin(); };
        tick.Interval = 200; tick.Tick += delegate { Step(); }; FormClosing += delegate { if (ins != null) ins.Stop = true; };
    }
    void Begin()
    {
        if (busy) return; busy = true; ended = false; err = null; bar.Visible = true; go.Visible = pick.Enabled = false; ins = new Installer(); string d = dir;
        var t = new Thread(delegate() { try { ins.Run(d, true); } catch (Exception e) { err = e; } ended = true; }); t.IsBackground = true; t.Start(); tick.Start();
    }
    void Step()
    {
        long n = Interlocked.Read(ref ins.Done); bar.Value = (int)Math.Min(1000, n * 1000 / ins.Total); what.Text = string.Format("{0}　{1:F0} / {2:F0} MB", ins.Stage, n / 1e6, ins.Total / 1e6);
        if (!ended) return;
        tick.Stop(); busy = false; bar.Visible = false; go.Visible = true;
        if (err != null) { pick.Enabled = true; what.Text = err is UnauthorizedAccessException ? "這個資料夾不能寫入，請換一個資料夾。" : err.Message; go.Text = "再試一次"; return; }
        done = true; what.Text = "裝好了。桌面上有捷徑。第一次開會先準備畫面，要等一下。"; go.Text = "開始飛";
    }
}

static class Program
{
    [System.Runtime.InteropServices.DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [STAThread]
    static int Main(string[] a)
    {
        string dir = null; bool quiet = false, remove = false, link = true;
        foreach (string s in a) { if (s.StartsWith("--dir=")) dir = s.Substring(6); else if (s == "--quiet") quiet = true; else if (s == "--uninstall") remove = true; else if (s == "--no-shortcut") link = false; }
        try
        {
            if (a.Length == 5 && a[0] == "--pack") { Package.Pack(a[1], a[2], a[3], a[4]); Console.WriteLine("OK " + new FileInfo(a[2]).Length); return 0; }
            if (remove)
            {
                string at = dir ?? Path.GetDirectoryName(Package.Self); if (!quiet && MessageBox.Show("要移除「" + Installer.Name + "」嗎？\n" + at, Installer.Name, MessageBoxButtons.YesNo) != DialogResult.Yes) return 0;
                Installer.Remove(at); return 0;
            }
            if (quiet) { var i = new Installer(); i.Run(Installer.Safe(dir ?? @"C:\AceHighlander\" + Installer.Folder), link); Console.WriteLine("OK " + i.Exe); return 0; }
        }
        catch (Exception e) { Console.WriteLine("FAIL " + e.Message); if (!quiet && a.Length != 5) MessageBox.Show(e.Message, Installer.Name); return 1; }
        SetProcessDPIAware(); Application.EnableVisualStyles(); Application.SetCompatibleTextRenderingDefault(false);
        string v; using (var f = new FileStream(Package.Self, FileMode.Open, FileAccess.Read, FileShare.Read)) { Package p = Package.Open(f); if (p == null) { MessageBox.Show("安裝檔不完整，請重新下載。", Installer.Name); return 1; } v = p.Version; }
        Application.Run(new SetupForm(Installer.Safe(dir ?? @"C:\AceHighlander\" + Installer.Folder), v)); return 0;
    }
}
