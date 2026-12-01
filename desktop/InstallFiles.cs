using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;

internal sealed class InstallState {
    public string product { get; set; }
    public bool integrated { get; set; }
    public bool desktop { get; set; }
    public bool defaultPromptShown { get; set; }
    public List<string> versions { get; set; }
    public Dictionary<string,string> catalogs { get; set; }
    public Dictionary<string,string> rootFiles { get; set; }
    public Dictionary<string,string> backups { get; set; }
}

internal static class InstallFiles {
    internal const string Marker = ".moye-install.json";
    internal const string Inventory = "moye-files.json";
    internal const string Product = "Moye.MarkdownEditor";
    internal static JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 16000000 };
    internal static bool Same(string a, string b) { return string.Equals(a, b, StringComparison.OrdinalIgnoreCase); }
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode)] private static extern int GetLongPathName(string path,StringBuilder result,int capacity);
    internal static string LongPath(string path) {
        string full=Path.GetFullPath(path), existing=full;
        while(!Directory.Exists(existing) && !File.Exists(existing)) {
            existing=Path.GetDirectoryName(existing); if(String.IsNullOrEmpty(existing))return full;
        }
        var result=new StringBuilder(32768);
        return GetLongPathName(existing,result,result.Capacity)>0?result.ToString()+full.Substring(existing.Length):full;
    }
    internal static bool Id(string name) { Guid value; return Guid.TryParseExact(name, "N", out value); }
    internal static string Hash(string file) {
        using (var stream = File.OpenRead(file))
        using (var hash = SHA256.Create()) return BitConverter.ToString(hash.ComputeHash(stream)).Replace("-", "").ToLowerInvariant();
    }
    internal static void NoLinks(string path) {
        for (var current = new DirectoryInfo(Path.GetFullPath(path)); current != null; current = current.Parent) {
            if ((File.Exists(current.FullName) || Directory.Exists(current.FullName))
                && (File.GetAttributes(current.FullName) & FileAttributes.ReparsePoint) != 0)
                throw new IOException("安装路径包含链接或联接点：" + current.FullName);
        }
    }
    internal static string Root(string raw) {
        if (String.IsNullOrWhiteSpace(raw) || !Path.IsPathRooted(raw) || raw.StartsWith(@"\\") || raw.IndexOf('"') >= 0)
            throw new IOException("请选择本地磁盘上的完整安装路径。");
        var root = LongPath(raw).TrimEnd('\\','/');
        if (root.Length <= 3 || root.IndexOf(':', 2) >= 0) throw new IOException("请选择磁盘内的独立目录。");
        string windows = Environment.GetFolderPath(Environment.SpecialFolder.Windows);
        if (Same(root, windows) || root.StartsWith(windows + "\\", StringComparison.OrdinalIgnoreCase) ||
            Same(root, Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles)) ||
            Same(root, Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86)))
            throw new IOException("请选择专用的应用目录。");
        var data = LongPath(Environment.GetEnvironmentVariable("MOYE_DATA_DIR") ??
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "MoyeEditor")).TrimEnd('\\');
        if (Same(root, data) || root.StartsWith(data + "\\", StringComparison.OrdinalIgnoreCase) ||
            data.StartsWith(root + "\\", StringComparison.OrdinalIgnoreCase)) throw new IOException("安装目录与用户数据目录须分别存放。");
        NoLinks(root);
        return root;
    }
    internal static string Active(string root) {
        string pointer = Path.Combine(root, "current.txt");
        if (!File.Exists(pointer)) return null;
        NoLinks(pointer);
        var id = File.ReadLines(pointer).FirstOrDefault();
        return Id(id) ? id : null;
    }
    internal static string VersionPath(string root, string id) {
        if (!Id(id)) throw new InvalidDataException("无效版本记录。");
        string app = Path.Combine(root, "versions", id);
        NoLinks(app);
        return app;
    }
    internal static Version VersionOf(string app) {
        string file = Path.Combine(app, "version.json");
        NoLinks(file);
        var info = Json.Deserialize<Dictionary<string, object>>(File.ReadAllText(file));
        return Version.Parse((string)info["version"]);
    }
    internal static InstallState State(string root) {
        string file = Path.Combine(root, Marker);
        if (File.Exists(file)) {
            NoLinks(file);
            var state = Json.Deserialize<InstallState>(File.ReadAllText(file));
            if (state == null || state.product != Product || state.versions == null || state.versions.Any(x => !Id(x)))
                throw new IOException("目录包含无法识别的安装记录。");
            return state;
        }
        var id = Active(root);
        if (id == null) return null;
        var app = VersionPath(root, id);
        var legacy = Legacy();
        string starter = Path.Combine(root, "Moye.exe");
        if (!File.Exists(starter) || !File.Exists(Path.Combine(app,"server.mjs")) ||
            !File.Exists(Path.Combine(app,"Moye.exe")) || Hash(Path.Combine(app,"Moye.exe")) != legacy["Moye.exe"] ||
            VersionOf(app).ToString() != "1.0.1") return null;
        var versions = new List<string>();
        foreach (string dir in Directory.GetDirectories(Path.Combine(root, "versions"))) {
            if (!Id(Path.GetFileName(dir)) || (File.GetAttributes(dir) & FileAttributes.ReparsePoint) != 0) continue;
            string engine = Path.Combine(dir, "Moye.exe");
            if (File.Exists(engine) && Hash(engine) == legacy["Moye.exe"]) versions.Add(Path.GetFileName(dir));
        }
        return new InstallState {product=Product, versions=versions};
    }
    internal static Dictionary<string,string> Legacy() {
        using (var resource = Assembly.GetExecutingAssembly().GetManifestResourceStream("moye.legacy"))
        using (var stream = new GZipStream(resource, CompressionMode.Decompress))
        using (var reader = new StreamReader(stream)) return Json.Deserialize<Dictionary<string,string>>(reader.ReadToEnd());
    }
    // Early packages had no uninstall registration, so a still-valid 1.0.1 installation
    // can own an individual Shell entry even when another root owns the registered app.
    internal static bool VerifiedLegacyLauncher(string target) {
        if (String.IsNullOrWhiteSpace(target)) return false;
        string file = target.Length > 2 && target[0] == '"' && target[target.Length-1] == '"'
            ? target.Substring(1,target.Length-2) : target;
        if (file.Length < 3 || file[1] != ':' || (file[2] != '\\' && file[2] != '/') || file.Contains("\"")) return false;
        try {
            if (!Same(Path.GetFileName(file), "Moye.exe")) return false;
            if (new DriveInfo(Path.GetPathRoot(file)).DriveType != DriveType.Fixed) return false;
            NoLinks(file);
            string root = Root(Path.GetDirectoryName(file));
            string id = Active(root);
            if (id == null || !File.Exists(file)) return false;
            string app = VersionPath(root,id);
            if (VersionOf(app).ToString() != "1.0.1") return false;
            var published = Legacy();
            foreach (string name in new[]{"Moye.exe","server.mjs"}) {
                string part=Path.Combine(app,name);
                NoLinks(part);
                if (!File.Exists(part) || Hash(part) != published[name]) return false;
            }
            return Hash(file) == published["Moye.exe"];
        } catch (IOException) { return false; }
          catch (UnauthorizedAccessException) { return false; }
          catch (ArgumentException) { return false; }
          catch (FormatException) { return false; }
          catch (KeyNotFoundException) { return false; }
    }
    internal static string Child(string parent, string relative) {
        if (String.IsNullOrEmpty(relative) || Path.IsPathRooted(relative) || relative.IndexOf(':') >= 0)
            throw new InvalidDataException("无效的程序文件记录。");
        string path = Path.GetFullPath(Path.Combine(parent, relative));
        if (!path.StartsWith(parent + "\\", StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("程序文件越界。");
        return path;
    }
    internal static void Empty(string dir) {
        if (Directory.Exists(dir) && (File.GetAttributes(dir) & FileAttributes.ReparsePoint) == 0 &&
            !Directory.EnumerateFileSystemEntries(dir).Any()) Directory.Delete(dir, false);
    }
    internal static void Extract(string exe, string app, string zip) {
        using (FileStream input = File.OpenRead(exe))
        using (BinaryReader reader = new BinaryReader(input)) {
            input.Seek(-8, SeekOrigin.End);
            long length = reader.ReadInt64();
            if (length <= 0 || length >= input.Length - 8) throw new InvalidDataException("安装包内容损坏。");
            input.Position = input.Length - 8 - length;
            using (FileStream output = new FileStream(zip, FileMode.CreateNew)) {
                byte[] buffer = new byte[65536];
                while (length > 0) {
                    int read = input.Read(buffer, 0, (int)Math.Min(length, buffer.Length));
                    if (read == 0) throw new EndOfStreamException();
                    output.Write(buffer, 0, read); length -= read;
                }
            }
        }
        ZipFile.ExtractToDirectory(zip, @"\\?\" + app);
        foreach (string name in new[]{"node.exe","Moye.exe","Uninstall.exe","dist/index.html","server.mjs","version.json","pandoc.exe",Inventory})
            if (!File.Exists(Path.Combine(app, name))) throw new InvalidDataException("缺少安装文件 " + name);
    }
}

// Publish complete files with same-volume moves. Roll back already published files if a later step fails.
internal sealed class InstallTransaction : IDisposable {
    private readonly Stack<Action> undo = new Stack<Action>();
    private readonly List<string> backups = new List<string>();
    private bool committed;
    internal void OnRollback(Action action) { undo.Push(action); }
    internal void Publish(string source, string dest, string backup) {
        InstallFiles.NoLinks(dest);
        if (File.Exists(dest)) {
            File.Replace(source, dest, backup);
            backups.Add(backup);
            undo.Push(delegate { File.Replace(backup, dest, null); });
        } else {
            File.Move(source, dest);
            undo.Push(delegate { File.Delete(dest); });
        }
    }
    internal void Commit() { committed = true; }
    public void Dispose() {
        if (!committed) { while (undo.Count != 0) undo.Pop()(); }
        else foreach (string file in backups) {
            // A Windows process can keep its previous image mapped until the editor closes.
            try { File.Delete(file); } catch (IOException) {} catch (UnauthorizedAccessException) {}
        }
    }
}
