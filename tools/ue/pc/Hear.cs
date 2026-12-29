// 遊戲真的有出聲嗎：讀 Windows 混音器裡那個程序的音量表，不錄音。0.60.2 以前沒帶到聲音檔，打包沒擋下，就是因為沒人聽
//   Hear.exe <程序編號> <秒>　印出這幾秒裡最大的音量（0～1）；沒有聲音裝置或那個程序沒開聲音就印 -1
using System; using System.Diagnostics; using System.Globalization; using System.Runtime.InteropServices; using System.Threading;

[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class DeviceEnumerator { }
[ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("A95664D2-9614-4F35-A746-DE8DB63617E6")]
interface IDevices { void EnumAudioEndpoints(); [PreserveSig] int GetDefaultAudioEndpoint(int flow, int role, out IDevice d); }
[ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("D666063F-1587-4E43-81F1-B948E807363F")]
interface IDevice { [PreserveSig] int Activate(ref Guid id, int ctx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o); }
[ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F")]
interface ISessions { void GetAudioSessionControl(); void GetSimpleAudioVolume(); [PreserveSig] int GetSessionEnumerator(out ISessionList l); }
[ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8")]
interface ISessionList { [PreserveSig] int GetCount(out int n); [PreserveSig] int GetSession(int i, out ISession s); }
[ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D")]
interface ISession { void M0(); void M1(); void M2(); void M3(); void M4(); void M5(); void M6(); void M7(); void M8(); void M9(); void M10(); [PreserveSig] int GetProcessId(out uint pid); }
[ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064")]
interface IMeter { [PreserveSig] int GetPeakValue(out float v); }

static class Hear
{
    [MTAThread]
    static int Main(string[] a)
    {
        uint pid = uint.Parse(a[0]); double sec = double.Parse(a[1], CultureInfo.InvariantCulture); float top = -1; IDevice d; object o; ISessionList l; Guid id = typeof(ISessions).GUID; Stopwatch w = Stopwatch.StartNew();
        if (((IDevices)new DeviceEnumerator()).GetDefaultAudioEndpoint(0, 1, out d) == 0 && d.Activate(ref id, 23, IntPtr.Zero, out o) == 0)
            while (w.Elapsed.TotalSeconds < sec)
            {
                int n; if (((ISessions)o).GetSessionEnumerator(out l) == 0 && l.GetCount(out n) == 0) for (int i = 0; i < n; i++) { ISession s; uint p; float v; if (l.GetSession(i, out s) == 0 && s.GetProcessId(out p) >= 0 && p == pid && ((IMeter)s).GetPeakValue(out v) == 0 && v > top) top = v; }
                Thread.Sleep(50);
            }
        Console.WriteLine(top.ToString("0.0000", CultureInfo.InvariantCulture)); return 0;
    }
}
