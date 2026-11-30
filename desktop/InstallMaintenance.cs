using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Reflection;
using System.Diagnostics;
using System.Collections.Generic;

internal static class InstallMaintenance {
    internal static readonly string[] Entries = {"Moye.exe","Reinstall.exe","Uninstall.exe"};
    internal static void Normalize(InstallState s) {
        if (s.catalogs==null) s.catalogs=new Dictionary<string,string>();
        if (s.rootFiles==null) s.rootFiles=new Dictionary<string,string>();
        if (s.backups==null) s.backups=new Dictionary<string,string>();
    }
    internal static void WriteState(string root, InstallState state, InstallTransaction tx, string app) {
        string temp = Path.Combine(app, ".install-" + Guid.NewGuid().ToString("N"));
        File.WriteAllText(temp, InstallFiles.Json.Serialize(state));
        try { tx.Publish(temp,Path.Combine(root,InstallFiles.Marker),Path.Combine(app,".previous-state")); }
        finally { if (File.Exists(temp)) File.Delete(temp); }
    }
    internal static void UpgradeLegacyMaintenance(string old, string source, InstallTransaction tx) {
        if (File.Exists(Path.Combine(old,InstallFiles.Marker))) return;
        var state = InstallFiles.State(old);
        if (state==null) return;
        Normalize(state);
        var helper=Path.Combine(old,"Uninstall.exe");
        if (File.Exists(helper)) throw new IOException("旧目录的 Uninstall.exe 由其他文件占用。");
        string stage=Path.Combine(old,".moye-maintenance-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(stage);
        try {
            string next=Path.Combine(stage,"Uninstall.exe");
            File.Copy(source,next); tx.Publish(next,helper,Path.Combine(stage,"prior"));
            state.rootFiles["Uninstall.exe"]=InstallFiles.Hash(helper);
            state.rootFiles["Moye.exe"]=InstallFiles.Legacy()["Moye.exe"];
            state.integrated=false;
            WriteState(old,state,tx,stage);
        } finally { InstallFiles.Empty(stage); }
    }
    private static void RequireClosed(string root) {
        foreach (string name in new[]{"Moye","node"}) {
            foreach (var proc in Process.GetProcessesByName(name)) using(proc) {
                string file;
                try {file=InstallFiles.LongPath(proc.MainModule.FileName);}
                catch (System.ComponentModel.Win32Exception) {continue;}
                catch (InvalidOperationException) {continue;}
                if (file.StartsWith(root + "\\", StringComparison.OrdinalIgnoreCase))
                    throw new IOException("请先保存文稿并关闭此位置正在运行的墨页，随后重新卸载。");
            }
        }
    }
    private static void CleanSelfAfterExit(string root, string hash) {
        // The running PE stays mapped until exit. The helper only deletes this exact, unchanged file.
        string encodedRoot=Convert.ToBase64String(Encoding.UTF8.GetBytes(root));
        string script="$ErrorActionPreference='Stop';try{$p=[Diagnostics.Process]::GetProcessById(" +
            Process.GetCurrentProcess().Id + ");$p.WaitForExit()}catch [ArgumentException]{};$r=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" +
            encodedRoot + "'));$f=[IO.Path]::Combine($r,'Uninstall.exe');" +
            "if([IO.File]::Exists([IO.Path]::Combine($r,'current.txt')) -or [IO.File]::Exists([IO.Path]::Combine($r,'.moye-install.json'))){exit};"+
            "if([IO.File]::Exists($f)){$h=[Security.Cryptography.SHA256]::Create();try{$v=[BitConverter]::ToString($h.ComputeHash([IO.File]::ReadAllBytes($f))).Replace('-','')}finally{$h.Dispose()};if($v -eq '"+hash+"'){[IO.File]::Delete($f)}};"+
            "if([IO.Directory]::Exists($r) -and [IO.Directory]::GetFileSystemEntries($r).Length -eq 0){[IO.Directory]::Delete($r,$false)}";
        string powershell=Path.Combine(Environment.SystemDirectory,@"WindowsPowerShell\v1.0\powershell.exe");
        using (Process.Start(new ProcessStartInfo(powershell,"-NoProfile -NonInteractive -EncodedCommand " +
            Convert.ToBase64String(Encoding.Unicode.GetBytes(script))) {UseShellExecute=false,CreateNoWindow=true})) {}
    }
    internal static void Uninstall(string root, InstallIntegration shell) {
        var state=InstallFiles.State(root);
        if (state==null) throw new IOException("此位置没有可识别的墨页安装。");
        Normalize(state); RequireClosed(root);
        string lockPath=Path.Combine(root,".moye-session.lock");
        InstallFiles.NoLinks(lockPath);
        FileStream guard;
        try { guard=File.Open(lockPath,FileMode.OpenOrCreate,FileAccess.ReadWrite,FileShare.None); }
        catch(IOException) {throw new IOException("请先保存文稿并关闭此位置正在运行的墨页。");}
        var folders=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var owned=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        string self=InstallFiles.LongPath(Assembly.GetExecutingAssembly().Location), selfHash=null;
        Action<string,string> add=delegate(string file,string hash) {
            if(!File.Exists(file))return;
            try { InstallFiles.NoLinks(file); } catch(IOException) {return;}
            if (hash!=null && !InstallFiles.Same(InstallFiles.Hash(file),hash)) return;
            if(InstallFiles.Same(file,self)) {selfHash=InstallFiles.Hash(file);return;}
            owned.Add(file);
        };
        string trash=Path.Combine(root,".moye-remove-"+Guid.NewGuid().ToString("N"));
        bool removed=false;
        var movedFiles=new List<string>();
        try {
            foreach (string id in state.versions) {
                string app=InstallFiles.VersionPath(root,id); if(!Directory.Exists(app))continue;
                Dictionary<string,string> files;
                string catalog=Path.Combine(app,InstallFiles.Inventory),digest;
                if(state.catalogs.TryGetValue(id,out digest)) {
                    if(!File.Exists(catalog))continue;
                    InstallFiles.NoLinks(catalog);
                    if(InstallFiles.Hash(catalog)!=digest)continue;
                    files=InstallFiles.Json.Deserialize<Dictionary<string,string>>(File.ReadAllText(catalog));
                    add(catalog,digest);
                } else files=InstallFiles.Legacy();
                foreach(var entry in files) {
                    string file=InstallFiles.Child(app,entry.Key);
                    add(file,entry.Value);
                    for(string d=Path.GetDirectoryName(file); !InstallFiles.Same(d,app);d=Path.GetDirectoryName(d))
                        folders.Add(d);
                }
                folders.Add(app);
            }
            foreach(string id in state.versions) foreach(string name in Entries) {
                string relative="versions/"+id+"/.prior-"+name, digest;
                if(state.backups.TryGetValue(relative,out digest))add(InstallFiles.Child(root,relative),digest);
            }
            foreach(string name in Entries) {
                string digest;
                if(state.rootFiles.TryGetValue(name,out digest)) add(Path.Combine(root,name),digest);
            }
            string pointer=Path.Combine(root,"current.txt");
            if(File.Exists(pointer) && File.ReadAllLines(pointer).All(v=>String.IsNullOrEmpty(v)||InstallFiles.Id(v))) add(pointer,null);
            string rejected=Path.Combine(root,"rejected-version.txt"); Version ignored;
            if(File.Exists(rejected)&&Version.TryParse(File.ReadAllText(rejected).Trim(),out ignored)) add(rejected,null);
            add(Path.Combine(root,InstallFiles.Marker),null);
            RequireClosed(root);
            Directory.CreateDirectory(trash);
            using(var tx=new InstallTransaction()) {
                if(state.integrated || shell.Owns(root))shell.Remove(root,tx);
                foreach(string file in owned) {
                    string original=file, moved=Path.Combine(trash,Guid.NewGuid().ToString("N"));
                    File.Move(original,moved); movedFiles.Add(moved); tx.OnRollback(delegate{File.Move(moved,original);});
                }
                tx.Commit(); removed=true;
            }
        } finally {
            guard.Dispose();
            if(File.Exists(lockPath) && new FileInfo(lockPath).Length==0)File.Delete(lockPath);
            if(Directory.Exists(trash)) {
                // Every entry was moved here by this invocation, from the verified ownership list.
                if(removed)foreach(string file in movedFiles)File.Delete(file);
                InstallFiles.Empty(trash);
            }
        }
        foreach(string dir in folders.OrderByDescending(p=>p.Length)) {
            try {InstallFiles.NoLinks(dir);InstallFiles.Empty(dir);}catch(IOException){}
        }
        InstallFiles.Empty(Path.Combine(root,"versions"));
        if(selfHash!=null)CleanSelfAfterExit(root,selfHash);
        else InstallFiles.Empty(root);
    }
}
