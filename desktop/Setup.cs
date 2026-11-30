using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Collections.Generic;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: System.Runtime.Versioning.TargetFramework(".NETFramework,Version=v4.7.2")]

internal static class Setup {
    private static Version ReadVersion(string app) {
        string json = File.ReadAllText(Path.Combine(app, "version.json"));
        Dictionary<string, object> info = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(json);
        return Version.Parse((string)info["version"]);
    }

    private static void Install(string root, bool shortcut, string expected) {
        string versions = Path.Combine(root, "versions");
        Directory.CreateDirectory(versions);
        string id = Guid.NewGuid().ToString("N");
        string app = Path.Combine(versions, id);
        string zip = Path.Combine(versions, id + ".zip");
        string pointer = Path.Combine(root, "current.txt");
        bool activated = false;
        try {
            using (FileStream input = File.OpenRead(Assembly.GetExecutingAssembly().Location))
            using (BinaryReader reader = new BinaryReader(input)) {
                input.Seek(-8, SeekOrigin.End);
                long length = reader.ReadInt64();
                if (length <= 0 || length >= input.Length - 8) throw new InvalidDataException("Damaged installer payload");
                input.Position = input.Length - 8 - length;
                using (FileStream output = File.Create(zip)) {
                    byte[] buffer = new byte[65536];
                    while (length > 0) {
                        int read = input.Read(buffer, 0, (int)Math.Min(length, buffer.Length));
                        if (read == 0) throw new EndOfStreamException();
                        output.Write(buffer, 0, read);
                        length -= read;
                    }
                }
            }
            string extendedApp = app.StartsWith(@"\\") ? @"\\?\UNC\" + app.Substring(2) : @"\\?\" + app;
            ZipFile.ExtractToDirectory(zip, extendedApp);
            foreach (string file in new string[] {"node.exe", "Moye.exe", "server.mjs", "dist/index.html", "version.json", "pandoc.exe"}) {
                if (!File.Exists(Path.Combine(app, file))) throw new InvalidDataException("Missing package entry " + file);
            }
            string previous = File.Exists(pointer) ? File.ReadAllLines(pointer)[0] : "";
            if (expected != null) {
                Version incoming = ReadVersion(app);
                if (incoming.ToString() != expected) throw new InvalidDataException("Signed version differs from package version");
                Guid prev;
                if (Guid.TryParseExact(previous, "N", out prev) && ReadVersion(Path.Combine(versions, previous)) >= incoming) return;
            }
            string starter = Path.Combine(root, "Moye.exe");
            string tempLauncher = starter + "." + id;
            File.Copy(Path.Combine(app, "Moye.exe"), tempLauncher);
            try {
                if (File.Exists(starter)) {
                    // Keep the running image under a backup name during an in-app upgrade.
                    string backup = Path.Combine(app, "PreviousLauncher.exe");
                    File.Replace(tempLauncher, starter, backup);
                } else File.Move(tempLauncher, starter);
            } finally {
                if (File.Exists(tempLauncher)) File.Delete(tempLauncher);
            }
            if (shortcut) CreateShortcut(starter);
            string next = pointer + "." + id;
            File.WriteAllLines(next, new string[] {id, previous}, new UTF8Encoding(false));
            if (File.Exists(pointer)) File.Replace(next, pointer, null);
            else File.Move(next, pointer);
            activated = true;
        } finally {
            if (File.Exists(zip)) File.Delete(zip);
            if (!activated && Directory.Exists(app)) Directory.Delete(app, true);
        }
    }

    private static void CreateShortcut(string target) {
        Type shellType = Type.GetTypeFromProgID("WScript.Shell", true);
        dynamic shell = Activator.CreateInstance(shellType);
        string file = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "墨页.lnk");
        dynamic link = shell.CreateShortcut(file);
        link.TargetPath = target;
        link.WorkingDirectory = Path.GetDirectoryName(target);
        link.Save();
        using (RegistryKey scheme = Registry.CurrentUser.CreateSubKey(@"Software\Classes\moye-mdreader")) {
            scheme.SetValue("", "URL:墨页 Markdown 编辑器");
            scheme.SetValue("URL Protocol", "");
            using (RegistryKey open = scheme.CreateSubKey(@"shell\open\command")) {
                // This scheme opens the UI only. Never pass URL contents to the shell.
                open.SetValue("", "\"" + target + "\"");
            }
        }
    }

    [STAThread]
    private static int Main(string[] args) {
        AppContext.SetSwitch("Switch.System.IO.UseLegacyPathHandling", false);
        AppContext.SetSwitch("Switch.System.IO.BlockLongPaths", false);
        bool quiet = Array.IndexOf(args, "--quiet") >= 0;
        int index = Array.IndexOf(args, "--root");
        int update = Array.IndexOf(args, "--update");
        try {
            string root = index >= 0 ? Path.GetFullPath(args[index + 1]) :
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "Moye");
            using (Mutex mutex = new Mutex(false, @"Local\Moye-Setup")) {
                bool acquired;
                try { acquired = mutex.WaitOne(TimeSpan.FromMinutes(3)); }
                catch (AbandonedMutexException) { acquired = true; }
                if (!acquired) throw new IOException("已有墨页安装任务，请稍后重试。");
                try { Install(root, Array.IndexOf(args, "--no-shortcut") < 0, update < 0 ? null : args[update + 1]); }
                finally { mutex.ReleaseMutex(); }
            }
            if (!quiet && MessageBox.Show("墨页安装完成，立即打开？", "墨页", MessageBoxButtons.YesNo,
                    MessageBoxIcon.Information) == DialogResult.Yes) Process.Start(Path.Combine(root, "Moye.exe"));
            return 0;
        } catch (Exception error) {
            Console.Error.WriteLine(error.ToString());
            if (!quiet) MessageBox.Show(error.Message, "墨页安装失败", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }
}
