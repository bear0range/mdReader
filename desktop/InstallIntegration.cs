using System;
using System.IO;
using System.Linq;
using Microsoft.Win32;

internal sealed partial class InstallIntegration {
    private readonly string prefix;
    private readonly string programs;
    private readonly string desktop;
    private string Registration { get {return prefix + @"Software\Microsoft\Windows\CurrentVersion\Uninstall\MoyeEditor";} }
    private string Scheme { get {return prefix + @"Software\Classes\moye-mdreader";} }
    internal InstallIntegration() {
        string isolation = Environment.GetEnvironmentVariable("MOYE_INSTALL_TEST_ID");
        if (!String.IsNullOrEmpty(isolation)) {
            if (!InstallFiles.Id(isolation)) throw new ArgumentException("Invalid installation test ID.");
            prefix = @"Software\MoyeEditor.InstallTests\" + isolation + "\\";
            string temp = Path.Combine(Path.GetTempPath(), "moye-shell-" + isolation);
            programs = Path.Combine(temp, "Programs"); desktop = Path.Combine(temp, "Desktop");
        } else {
            programs = Environment.GetFolderPath(Environment.SpecialFolder.Programs);
            desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
        }
    }
    internal string DefaultRoot {
        get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "Moye"); }
    }
    private string Value(string key, string name) {
        using (var k = Registry.CurrentUser.OpenSubKey(key)) return k == null ? null : k.GetValue(name) as string;
    }
    private string Command(string root) { return "\"" + Path.Combine(root, "Moye.exe") + "\""; }
    private static bool At(string path,string root) {
        if(path==null||root==null)return false;
        try{return InstallFiles.Same(InstallFiles.LongPath(path.Trim('"')), InstallFiles.LongPath(Path.Combine(root,"Moye.exe")));}
        catch(ArgumentException){return false;}
    }
    internal string PreviousRoot() {
        string path = Value(Registration, "InstallLocation");
        if (path == null) {
            string command = Value(Scheme + @"\shell\open\command", "");
            if (command != null && command.EndsWith("\\Moye.exe\"", StringComparison.OrdinalIgnoreCase))
                path = Path.GetDirectoryName(command.Trim('"'));
        }
        if (path == null && String.IsNullOrEmpty(prefix)) path = DefaultRoot;
        if (path != null && Directory.Exists(path)) {
            var canonical = InstallFiles.Root(path);
            if (InstallFiles.State(canonical) != null) return canonical;
        }
        return null;
    }
    private static dynamic Shortcut(string file) {
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell", true));
        return shell.CreateShortcut(file);
    }
    private string Target(string dir) {
        string file = Path.Combine(dir, "墨页.lnk");
        return File.Exists(file) ? (string)Shortcut(file).TargetPath : null;
    }
    internal bool Owns(string root) {
        return InstallFiles.Same(Value(Registration, "InstallLocation"), root) ||
               At(Value(Scheme + @"\shell\open\command", ""),root) || At(Target(programs),root);
    }
    internal bool HasDesktop(string root) { return At(Target(desktop),root); }
    private void Link(string dir, string root, string previous, bool enable, InstallTransaction tx, bool recoverLegacy=false) {
        string file = Path.Combine(dir, "墨页.lnk");
        string target = Target(dir);
        if (target != null && !At(target,root) && !At(target,previous) &&
            !(recoverLegacy && InstallFiles.VerifiedLegacyLauncher(target) && String.IsNullOrEmpty((string)Shortcut(file).Arguments))) {
            if (enable) throw new IOException("快捷方式已被其他程序使用：" + file);
            return;
        }
        if (target == null && !enable) return;
        byte[] before = File.Exists(file) ? File.ReadAllBytes(file) : null;
        tx.OnRollback(delegate { if (before == null) File.Delete(file); else File.WriteAllBytes(file, before); });
        if (!enable) { File.Delete(file); return; }
        Directory.CreateDirectory(dir);
        dynamic link = Shortcut(file);
        link.TargetPath = Path.Combine(root,"Moye.exe"); link.WorkingDirectory = root; link.Save();
    }
    private static void Set(string path, string name, object value, InstallTransaction tx, RegistryValueKind? requestedKind = null) {
        using (var existing = Registry.CurrentUser.OpenSubKey(path)) {
            bool hadKey = existing != null;
            bool hadValue = hadKey && existing.GetValueNames().Any(n=>InstallFiles.Same(n,name));
            var kind = hadValue ? existing.GetValueKind(name) : RegistryValueKind.String;
            object before = hadValue ? existing.GetValue(name) : null;
            if(hadValue && before==null && kind==RegistryValueKind.None)before=new byte[0];
            tx.OnRollback(delegate {
                using (var restore = Registry.CurrentUser.CreateSubKey(path)) {
                    if (before != null) restore.SetValue(name, before, kind);
                    else restore.DeleteValue(name, false);
                }
                if (!hadKey) TrimKey(path);
            });
        }
        using (var k = Registry.CurrentUser.CreateSubKey(path)) {
            if (value == null) k.DeleteValue(name, false);
            else if (requestedKind.HasValue) k.SetValue(name,value,requestedKind.Value);
            else k.SetValue(name,value);
        }
    }
    private static void TrimKey(string path) {
        using (var k = Registry.CurrentUser.OpenSubKey(path)) {
            if (k == null || k.ValueCount > 0 || k.SubKeyCount > 0) return;
        }
        Registry.CurrentUser.DeleteSubKey(path,false);
    }
    internal void Write(string root, string previous, string version, bool withDesktop, InstallTransaction tx) {
        RegisterMarkdown(root,previous,tx);
        string owner = Value(Registration,"InstallLocation"), cmd = Value(Scheme + @"\shell\open\command","");
        bool recoverLegacy = owner != null && InstallFiles.Same(owner,root);
        if (owner != null && !InstallFiles.Same(owner,root) && !InstallFiles.Same(owner,previous))
            throw new IOException("卸载登记属于另一位置，请先核对已有安装。");
        if (cmd != null && !At(cmd,root) && !At(cmd,previous) && !(recoverLegacy && InstallFiles.VerifiedLegacyLauncher(cmd)))
            throw new IOException("启动协议已被其他程序使用。");
        Link(programs,root,previous,true,tx,recoverLegacy); Link(desktop,root,previous,withDesktop,tx,recoverLegacy);
        Set(Registration,"InstallLocation",root,tx);
        Set(Registration,"DisplayName","墨页",tx); Set(Registration,"DisplayVersion",version,tx);
        Set(Registration,"Publisher","墨页",tx); Set(Registration,"DisplayIcon",Path.Combine(root,"Moye.exe"),tx);
        Set(Registration,"UninstallString","\"" + Path.Combine(root,"Uninstall.exe") + "\"",tx);
        Set(Registration,"QuietUninstallString","\"" + Path.Combine(root,"Uninstall.exe") + "\" --quiet",tx);
        Set(Registration,"ModifyPath","\"" + Path.Combine(root,"Reinstall.exe") + "\"",tx);
        Set(Scheme,"","URL:墨页 Markdown 编辑器",tx); Set(Scheme,"URL Protocol","",tx);
        Set(Scheme + @"\shell\open\command","",Command(root),tx);
    }
    internal void Remove(string root, InstallTransaction tx) {
        UnregisterMarkdown(root,tx);
        Link(programs,root,null,false,tx); Link(desktop,root,null,false,tx);
        if (InstallFiles.Same(Value(Registration,"InstallLocation"),root)) {
            foreach (string n in new[]{"InstallLocation","DisplayName","DisplayVersion","Publisher","DisplayIcon","UninstallString","QuietUninstallString","ModifyPath"})
                Set(Registration,n,null,tx);
            TrimKey(Registration);
        }
        if (At(Value(Scheme + @"\shell\open\command",""),root)) {
            Set(Scheme + @"\shell\open\command","",null,tx); Set(Scheme,"",null,tx); Set(Scheme,"URL Protocol",null,tx);
            foreach(string suffix in new[]{@"\shell\open\command",@"\shell\open",@"\shell",""}) TrimKey(Scheme+suffix);
        }
    }
}
