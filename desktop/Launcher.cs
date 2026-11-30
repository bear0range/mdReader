using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

[assembly: System.Runtime.Versioning.TargetFramework(".NETFramework,Version=v4.7.2")]

internal static class Launcher {
    private static Process server;
    private static string data;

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

    private static string Browser() {
        foreach (Environment.SpecialFolder folder in new Environment.SpecialFolder[]{
                Environment.SpecialFolder.ProgramFilesX86, Environment.SpecialFolder.ProgramFiles, Environment.SpecialFolder.LocalApplicationData}) {
            foreach (string entry in new string[]{@"Microsoft\Edge\Application\msedge.exe", @"Google\Chrome\Application\chrome.exe"}) {
                string file = Path.Combine(Environment.GetFolderPath(folder), entry);
                if (File.Exists(file)) return file;
            }
        }
        throw new FileNotFoundException("请安装 Microsoft Edge 或 Google Chrome 后打开墨页。");
    }

    private static void OpenWindow(string address) {
        string profile = Path.Combine(data, "browser");
        string args = "--app=\"" + address + "\" --user-data-dir=\"" + profile +
            "\" --no-first-run --no-default-browser-check --disable-background-mode --disable-features=msEdgeFirstRunExperience";
        ProcessStartInfo start = new ProcessStartInfo(Browser(), args);
        start.UseShellExecute = false;
        using (Process window = Process.Start(start)) {
            bool shown = false;
            int hiddenSeconds = 0;
            while (!window.WaitForExit(1000)) {
                window.Refresh();
                if (window.MainWindowHandle != IntPtr.Zero) {
                    shown = true;
                    hiddenSeconds = 0;
                } else if (shown && ++hiddenSeconds >= 4) {
                    break;
                }
                if (server.HasExited) throw new IOException("本地服务已退出。请重新打开墨页。");
            }
        }
    }

    [STAThread]
    private static int Main(string[] args) {
        bool verify = Array.IndexOf(args, "--verify") >= 0;
        try {
            string root = Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location);
            data = Environment.GetEnvironmentVariable("MOYE_DATA_DIR") ??
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "MoyeEditor");
            Directory.CreateDirectory(data);
            bool first;
            using (Mutex mutex = new Mutex(true, @"Local\Moye-Desktop" + (verify ? "-test" : ""), out first)) {
                if (!first) {
                    if (!verify) MessageBox.Show("墨页已打开。", "墨页");
                    return verify ? 2 : 0;
                }
                string pointer = Path.Combine(root, "current.txt");
                string[] versions = File.ReadAllLines(pointer);
                string address;
                try { address = StartVersion(root, versions[0]); }
                catch {
                    StopService();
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
