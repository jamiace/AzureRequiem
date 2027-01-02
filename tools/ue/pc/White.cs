// 量一個資料夾裡每張圖有幾成是死白：紅綠藍都 >= 235（0～255）。給核爆關卡用（first_run.py 的 nuke）。
//   White.exe <資料夾>　每張印一行「檔名<Tab>平均亮度（0～255）<Tab>死白比例（0～1）」；讀不到的都印 -1，不跳過
using System; using System.Drawing; using System.Drawing.Imaging; using System.Globalization; using System.IO; using System.Runtime.InteropServices; using System.Threading.Tasks;
static class White
{
    const int Near = 235;
    static double Of(string p, out double lum)
    {
        lum = -1;
        try
        {
            using (var b = new Bitmap(p))
            {
                var d = b.LockBits(new Rectangle(0, 0, b.Width, b.Height), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb); var a = new byte[d.Stride * d.Height]; Marshal.Copy(d.Scan0, a, 0, a.Length); b.UnlockBits(d);
                long n = 0, sum = 0; for (int i = 0; i + 3 < a.Length; i += 4) { sum += a[i] + a[i + 1] + a[i + 2]; if (a[i] >= Near && a[i + 1] >= Near && a[i + 2] >= Near) n++; } lum = sum / (3.0 * d.Width * d.Height); return (double)n / ((long)d.Width * d.Height);
            }
        }
        catch (Exception) { lum = -1; return -1; }
    }
    static int Main(string[] a)
    {
        if (a.Length != 1 || !Directory.Exists(a[0])) { Console.Error.WriteLine("White.exe <資料夾>"); return 2; }
        var f = Directory.GetFiles(a[0], "*.png"); Array.Sort(f, StringComparer.Ordinal); var v = new double[f.Length]; var u = new double[f.Length]; Parallel.For(0, f.Length, i => { v[i] = Of(f[i], out u[i]); });
        for (int i = 0; i < f.Length; i++) Console.WriteLine(Path.GetFileName(f[i]) + "\t" + u[i].ToString("0.00", CultureInfo.InvariantCulture) + "\t" + v[i].ToString("0.00000", CultureInfo.InvariantCulture)); return 0;
    }
}
