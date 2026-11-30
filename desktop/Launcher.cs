using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Management;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

[assembly: System.Runtime.Versioning.TargetFramework(".NETFramework,Version=v4.7.2")]

internal static class Launcher {
    private static Process server;
    private static string data;
    private static string baseData;
    private static FileSession fileSession;

    private static void StopService() {
        if (server == null) return;
        try {
            if (!server.HasExited) server.Kill();
            server.WaitForExit(5000);
        } finally { server.Dispose(); server = null; }
    }

    private static string StartVersion(string root, string id) {
        Guid parsed;
        if (!Guid.TryParseExact(id, "N", out parsed)) throw new InvalidDataException("版本记录无效");
        string app = Path.Combine(root, "versions", id);
        ProcessStartInfo start = new ProcessStartInfo(Path.Combine(app, "node.exe"), "server.mjs");
        start.WorkingDirectory = app;
        start.UseShellExecute = false;
        start.CreateNoWindow = true;
        start.RedirectStandardOutput = true;
        start.RedirectStandardError = true;
        start.EnvironmentVariables["MOYE_PORT"] = "0";
        start.EnvironmentVariables["MOYE_DATA_DIR"] = data;
        start.EnvironmentVariables["MOYE_BASE_DATA_DIR"] = baseData;
        if (fileSession != null) {
            start.EnvironmentVariables["MOYE_FILE_SESSION"] = "1";
            start.EnvironmentVariables["MOYE_WORKSPACE"] = fileSession.DirectoryPath;
            start.EnvironmentVariables["MOYE_OPEN_FILE"] = fileSession.FileName;
        } else {
            start.EnvironmentVariables.Remove("MOYE_FILE_SESSION");
            start.EnvironmentVariables.Remove("MOYE_OPEN_FILE");
        }
        start.EnvironmentVariables["MOYE_INSTALL_ROOT"] = root;
        start.EnvironmentVariables["MOYE_RELEASE_FILE"] = Path.Combine(app, "version.json");
        start.EnvironmentVariables["MOYE_DIST"] = Path.Combine(app, "dist");
        start.EnvironmentVariables["MOYE_PANDOC"] = Path.Combine(app, "pandoc.exe");
        server = Process.Start(start);
        server.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs e) {
            if (e.Data != null) {
                try { File.AppendAllText(Path.Combine(data, "desktop.log"), e.Data + Environment.NewLine); }
                catch (IOException) { }
            }
        };
        server.BeginErrorReadLine();
        Task<string> greeting = server.StandardOutput.ReadLineAsync();
        if (!greeting.Wait(TimeSpan.FromSeconds(35)) || greeting.Result == null) throw new IOException("本地服务启动失败。");
        Dictionary<string, object> result = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(greeting.Result);
        Uri uri = new Uri((string)result["url"]);
        if (uri.Scheme != "http" || uri.Host != "127.0.0.1") throw new InvalidDataException("本地服务地址无效");
        HttpWebRequest probe = (HttpWebRequest)WebRequest.Create(uri);
        probe.Proxy = null;
        probe.Timeout = 10000;
        using (HttpWebResponse response = (HttpWebResponse)probe.GetResponse()) {
            if (!response.ContentType.StartsWith("text/html")) throw new IOException("编辑器页面加载失败。");
        }
        return uri.AbsoluteUri;
    }

    private static IEnumerable<string> Browsers() {
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (Environment.SpecialFolder folder in new Environment.SpecialFolder[]{
                Environment.SpecialFolder.ProgramFilesX86, Environment.SpecialFolder.ProgramFiles, Environment.SpecialFolder.LocalApplicationData}) {
            foreach (string entry in new string[]{@"Microsoft\Edge\Application\msedge.exe", @"Google\Chrome\Application\chrome.exe"}) {
                string file = Path.Combine(Environment.GetFolderPath(folder), entry);
                if (File.Exists(file) && seen.Add(file)) yield return file;
            }
        }
    }

    private delegate bool WindowCallback(IntPtr hwnd, IntPtr ignored);
    [DllImport("user32.dll")] private static extern bool EnumWindows(WindowCallback callback, IntPtr ignored);
    [DllImport("user32.dll")] private static extern bool IsWindow(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr hwnd, int command);
    [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr hwnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int length);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);

    private static IntPtr EditorWindow(int startedPid, string profile) {
        IntPtr match = IntPtr.Zero;
        EnumWindows(delegate(IntPtr hwnd, IntPtr ignored) {
            if (!IsWindowVisible(hwnd)) return true;
            var title = new StringBuilder(512);
            GetWindowText(hwnd, title, title.Capacity);
            if (!title.ToString().StartsWith("墨页 · Mòyè", StringComparison.Ordinal)) return true;
            uint pid;
            GetWindowThreadProcessId(hwnd, out pid);
            if (pid != startedPid) {
                // Chromium can hand the URL to an existing process for this profile.
                try {
                    using (var proc = new ManagementObject("Win32_Process.Handle='" + pid + "'")) {
                        string command = Convert.ToString(proc["CommandLine"]);
                        string argument = @"(?:^|\s)""?--user-data-dir=""?" + Regex.Escape(profile) + @"""?(?=\s|$)";
                        if (!Regex.IsMatch(command, argument, RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)) return true;
                    }
                } catch (ManagementException) { return true; }
            }
            match = hwnd;
            return false;
        }, IntPtr.Zero);
        return match;
    }

    private static bool TryWindow(string browser, string profile, string address) {
        string args = "--app=\"" + address + "\" --user-data-dir=\"" + profile +
            "\" --no-first-run --no-default-browser-check --disable-background-mode --disable-features=msEdgeFirstRunExperience";
        using (Process starter = Process.Start(new ProcessStartInfo(browser, args) { UseShellExecute = false })) {
            DateTime timeout = DateTime.UtcNow.AddSeconds(12);
            do {
                if (server.HasExited) throw new IOException("本地服务已退出。请重新打开墨页。");
                IntPtr window = EditorWindow(starter.Id, profile);
                if (window != IntPtr.Zero) {
                    // Minimized windows and windows in a shared browser process still own the session.
                    while (IsWindow(window)) {
                        if (server.WaitForExit(400)) throw new IOException("本地服务已退出。请重新打开墨页。");
                    }
                    return true;
                }
                Thread.Sleep(200);
            } while (DateTime.UtcNow < timeout);
            return false;
        }
    }

    private static void OpenWindow(string address) {
        string first = null;
        foreach (string browser in Browsers()) {
            bool primary = first == null;
            if (primary) first = browser;
            string profile = Path.Combine(data, primary ? "browser" : "browser-" + Path.GetFileNameWithoutExtension(browser));
            if (TryWindow(browser, profile, address)) return;
        }
        if (first == null) throw new FileNotFoundException("请安装 Microsoft Edge 或 Google Chrome 后打开墨页。");
        // Also allow a clean profile on machines that have only one browser installed.
        if (!TryWindow(first, Path.Combine(data, "browser-recovery"), address)) {
            throw new IOException("编辑窗口未能打开。请检查本机 Edge 或 Chrome，并重新启动墨页。");
        }
    }

    private static bool ActivateWindow() {
        foreach (string name in new[]{"browser","browser-chrome","browser-msedge","browser-recovery"}) {
            IntPtr window = EditorWindow(0,Path.Combine(data,name));
            if (window==IntPtr.Zero) continue;
            if (IsIconic(window)) ShowWindow(window,9);
            SetForegroundWindow(window);
            return true;
        }
        return false;
    }

    // If the previous owner closes before accepting the request, take its place and serve the queued file.
    private static bool ShouldServeFile(Mutex mutex) {
        DateTime limit=DateTime.UtcNow.AddSeconds(45);
        bool raised=false;
        while (DateTime.UtcNow<limit) {
            if (!raised) raised=ActivateWindow();
            if (!File.Exists(fileSession.Request)) return false;
            try { if (mutex.WaitOne(180)) return true; }
            catch(AbandonedMutexException){return true;}
        }
        if (!raised) throw new IOException("文件仍在打开队列中，请关闭无响应的墨页文件窗口后重试。");
        return false;
    }

    [STAThread]
    private static int Main(string[] args) {
        bool verify = Array.IndexOf(args, "--verify") >= 0;
        try {
            string root = Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location);
            baseData = Environment.GetEnvironmentVariable("MOYE_DATA_DIR") ??
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "MoyeEditor");
            Directory.CreateDirectory(baseData);
            baseData=FileSession.CanonicalData(baseData);
            if (args.Length==2 && args[0]=="--open") fileSession=FileSession.Enqueue(args[1],baseData);
            else if (args.Length!=0 && !(args.Length==1 && args[0]=="--verify")) throw new ArgumentException("打开文档请使用 --open 和完整的 .md 文件路径。");
            data=fileSession==null?baseData:fileSession.Data;
            bool first;
            string isolation=Environment.GetEnvironmentVariable("MOYE_INSTALL_TEST_ID");
            Guid testId;
            string suffix=Guid.TryParseExact(isolation,"N",out testId)?"-"+testId.ToString("N"):"";
            using (FileStream session=File.Open(Path.Combine(root,".moye-session.lock"),FileMode.OpenOrCreate,FileAccess.ReadWrite,FileShare.ReadWrite))
            using (Mutex mutex = new Mutex(true, @"Local\Moye-Desktop" + suffix + (fileSession==null?"":"-files-"+fileSession.Key) + (verify ? "-test" : ""), out first)) {
                if (!first && fileSession!=null) {
                    if (!ShouldServeFile(mutex)) return 0;
                } else if (!first) {
                    if (!verify) {
                        if(ActivateWindow())return 0;
                    }
                    if (!verify) MessageBox.Show("墨页已打开。", "墨页");
                    return verify ? 2 : 0;
                }
                string pointer = Path.Combine(root, "current.txt");
                string[] versions = File.ReadAllLines(pointer);
                string address;
                try { address = StartVersion(root, versions[0]); }
                catch (Exception startupError) {
                    StopService();
                    if(fileSession!=null)throw new IOException("无法打开「"+fileSession.FileName+"」的文件会话："+startupError.Message,startupError);
                    if (versions.Length < 2 || versions[1].Length == 0) throw;
                    address = StartVersion(root, versions[1]);
                    using (Mutex setup = new Mutex(false, @"Local\Moye-Setup")) {
                        bool locked;
                        try { locked = setup.WaitOne(TimeSpan.FromSeconds(10)); }
                        catch (AbandonedMutexException) { locked = true; }
                        if (locked) {
                            try {
                                if (File.ReadAllLines(pointer)[0] == versions[0]) {
                                    string next = pointer + "." + Guid.NewGuid().ToString("N");
                                    File.WriteAllLines(next, new string[]{versions[1], ""});
                                    File.Replace(next, pointer, null);
                                    string metadata = Path.Combine(root, "versions", versions[0], "version.json");
                                    try {
                                        var release = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(File.ReadAllText(metadata));
                                        File.WriteAllText(Path.Combine(root, "rejected-version.txt"), (string)release["version"]);
                                    } catch (Exception e) {
                                        Console.Error.WriteLine("Could not record rollback version: " + e.Message);
                                    }
                                }
                            } finally { setup.ReleaseMutex(); }
                        }
                    }
                    if (!verify) MessageBox.Show("新版启动失败，已恢复上一版。", "墨页");
                }
                if (!verify) OpenWindow(address);
                mutex.ReleaseMutex();
            }
            return 0;
        } catch (Exception error) {
            Console.Error.WriteLine(error.ToString());
            if (data != null) {
                try { File.AppendAllText(Path.Combine(data, "desktop.log"), error.Message + Environment.NewLine); }
                catch (IOException) { }
            }
            if (!verify) MessageBox.Show(error.Message, "墨页启动失败", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        } finally { StopService(); }
    }
}
