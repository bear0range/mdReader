using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Threading;
using System.Collections.Generic;
using System.Windows.Forms;

[assembly: System.Runtime.Versioning.TargetFramework(".NETFramework,Version=v4.7.2")]

internal static class Setup {
    static readonly string Self=InstallFiles.LongPath(Assembly.GetExecutingAssembly().Location);
    private static string Argument(string[] args,string key) {
        int i=Array.IndexOf(args,key);
        if(i<0)return null;
        if(i+1>=args.Length)throw new ArgumentException("缺少参数 " + key);
        return args[i+1];
    }
    private static void CheckReserved(string root,InstallState state) {
        var names=new[]{"Moye.exe","Reinstall.exe","Uninstall.exe","versions","current.txt",InstallFiles.Marker,".moye-session.lock","rejected-version.txt"};
        foreach(string name in names) {
            string path=Path.Combine(root,name); InstallFiles.NoLinks(path);
            bool occupied=File.Exists(path)||Directory.Exists(path);
            if(!occupied)continue;
            if(state==null)throw new IOException("此目录中的文件与安装程序重名，请选择另一目录：" + name);
            if(InstallFiles.Same(name,"Reinstall.exe")||InstallFiles.Same(name,"Uninstall.exe")) {
                if(!state.rootFiles.ContainsKey(name))throw new IOException("保留了原有文件，请先选择另一目录：" + name);
            }
        }
    }
    private static bool Install(string root,string previousRoot,bool integrated,bool desktop,string expected,InstallIntegration shell,bool interactive) {
        var state=InstallFiles.State(root);
        if(state!=null)InstallMaintenance.Normalize(state);
        CheckReserved(root,state);
        if(state==null)state=new InstallState {product=InstallFiles.Product,versions=new List<string>()};
        InstallMaintenance.Normalize(state);
        string previous=InstallFiles.Active(root);
        string versions=Path.Combine(root,"versions");
        Directory.CreateDirectory(versions);
        string id=Guid.NewGuid().ToString("N");
        string app=InstallFiles.VersionPath(root,id);
        string zip=Path.Combine(versions,id+".zip");
        bool activated=false;
        try {
            InstallFiles.Extract(Self,app,zip);
            Version incoming=InstallFiles.VersionOf(app);
            if(expected!=null) {
                if(incoming.ToString()!=expected)throw new InvalidDataException("安装包版本与签名清单不一致。");
                if(previous!=null&&InstallFiles.VersionOf(InstallFiles.VersionPath(root,previous))>=incoming)return false;
            }
            if(previousRoot!=null&&!InstallFiles.Same(root,previousRoot)) {
                var prior=InstallFiles.State(previousRoot);
                if(prior!=null&&prior.defaultPromptShown)state.defaultPromptShown=true;
            }
            bool offer=interactive&&integrated&&!state.defaultPromptShown;
            using(var tx=new InstallTransaction()) {
                foreach(string name in InstallMaintenance.Entries) {
                    string dest=Path.Combine(root,name);
                    string source=name=="Reinstall.exe"?Self:Path.Combine(app,name);
                    if(!InstallFiles.Same(source,dest)) {
                        string temp=Path.Combine(app,".next-"+name);
                        string backup=Path.Combine(app,".prior-"+name);
                        File.Copy(source,temp);
                        if(File.Exists(dest))state.backups["versions/"+id+"/.prior-"+name]=InstallFiles.Hash(dest);
                        tx.Publish(temp,dest,backup);
                    }
                    state.rootFiles[name]=InstallFiles.Hash(dest);
                }
                if(integrated) {
                    if(previousRoot!=null&&!InstallFiles.Same(root,previousRoot))
                        InstallMaintenance.UpgradeLegacyMaintenance(previousRoot,Path.Combine(app,"Uninstall.exe"),tx);
                    shell.Write(root,previousRoot,incoming.ToString(),desktop,tx);
                }
                state.integrated=integrated;state.desktop=desktop;
                if(offer)state.defaultPromptShown=true;
                state.versions.Add(id);
                state.catalogs[id]=InstallFiles.Hash(Path.Combine(app,InstallFiles.Inventory));
                InstallMaintenance.WriteState(root,state,tx,app);
                string next=Path.Combine(app,".next-current");
                File.WriteAllLines(next,new[]{id,previous??""},new System.Text.UTF8Encoding(false));
                tx.Publish(next,Path.Combine(root,"current.txt"),Path.Combine(app,".previous-current"));
                tx.Commit();activated=true;
            }
            return offer;
        } finally {
            if(File.Exists(zip))File.Delete(zip);
            if(!activated&&Directory.Exists(app)) {
                // This GUID directory was created by this installation and never existed previously.
                InstallFiles.NoLinks(app);
                Directory.Delete(app,true);
            }
            if(!activated)InstallFiles.Empty(versions);
        }
    }
    [STAThread]
    private static int Main(string[] args) {
        AppContext.SetSwitch("Switch.System.IO.UseLegacyPathHandling",false);
        AppContext.SetSwitch("Switch.System.IO.BlockLongPaths",false);
        bool quiet=args.Contains("--quiet");
        bool offerDefault=false;
        try {
            string file=Path.GetFileName(Self), containing=Path.GetDirectoryName(Self);
            bool uninstall=InstallFiles.Same(file,"Uninstall.exe")||args.Contains("--uninstall");
            bool repair=InstallFiles.Same(file,"Reinstall.exe")||args.Contains("--repair");
            string expected=Argument(args,"--update"),requested=Argument(args,"--root");
            var shell=new InstallIntegration();
            bool noShell=args.Contains("--no-shortcut");
            string previous=(!noShell&&!uninstall)?shell.PreviousRoot():null;
            string root=InstallFiles.Root(requested??((repair||uninstall)?containing:(previous??shell.DefaultRoot)));
            var existing=InstallFiles.State(root);
            bool integrated=!noShell;
            bool withDesktop=existing!=null?existing.desktop:previous!=null&&shell.HasDesktop(previous);
            if(existing!=null && (expected!=null || repair || noShell)) {
                integrated=File.Exists(Path.Combine(root,InstallFiles.Marker))?existing.integrated:shell.Owns(root);
                withDesktop=existing.desktop || (integrated && shell.HasDesktop(root));
            }
            if(args.Contains("--desktop-shortcut"))withDesktop=true;
            if(args.Contains("--no-desktop-shortcut"))withDesktop=false;
            if(!quiet&&!uninstall&&expected==null) {
                Application.EnableVisualStyles();
                using(var dialog=new InstallDialog(root,withDesktop,repair)) {
                    if(dialog.ShowDialog()!=DialogResult.OK)return 0;
                    root=InstallFiles.Root(dialog.LocationPath);withDesktop=dialog.WithDesktop;
                }
            }
            if(uninstall&&!quiet&&MessageBox.Show("将卸载此目录中的墨页程序。文稿、用户设置与其他文件会保留。\n\n"+root,
                "卸载墨页",MessageBoxButtons.OKCancel,MessageBoxIcon.Question)!=DialogResult.OK)return 0;
            using(Mutex mutex=new Mutex(false,@"Local\Moye-Setup")) {
                bool locked;
                try{locked=mutex.WaitOne(TimeSpan.FromMinutes(3));}catch(AbandonedMutexException){locked=true;}
                if(!locked)throw new IOException("安装程序正在运行，请稍后重试。");
                try {
                    if(uninstall)InstallMaintenance.Uninstall(root,shell);
                    else {
                        // A background update uses the options actually committed by the last installation.
                        if(expected!=null) {
                            var latest=InstallFiles.State(root);
                            if(latest==null)throw new IOException("未找到需要更新的墨页安装。");
                            integrated=File.Exists(Path.Combine(root,InstallFiles.Marker))?latest.integrated:shell.Owns(root);
                            withDesktop=latest.desktop||(integrated&&shell.HasDesktop(root));
                            if(integrated)previous=shell.PreviousRoot();
                            if(previous!=null&&!InstallFiles.Same(previous,root))integrated=false;
                        }
                        offerDefault=Install(root,previous,integrated,withDesktop,expected,shell,!quiet&&!repair&&expected==null);
                    }
                } finally {mutex.ReleaseMutex();}
            }
            if(integrated||uninstall)shell.NotifyAssociations();
            if(offerDefault)shell.OfferDefault();
            if(!quiet&&!uninstall&&MessageBox.Show("安装完成，立即打开墨页？","墨页",MessageBoxButtons.YesNo,
                MessageBoxIcon.Information)==DialogResult.Yes)Process.Start(Path.Combine(root,"Moye.exe"));
            if(!quiet&&uninstall)MessageBox.Show("已卸载墨页。文稿与用户数据已保留。","墨页");
            return 0;
        } catch(Exception ex) {
            // Node decodes the installer's redirected stderr as UTF-8, including from older releases.
            using(var error=new StreamWriter(Console.OpenStandardError(),new System.Text.UTF8Encoding(false)))error.WriteLine(ex.Message);
            if(!quiet)MessageBox.Show(ex.Message,"墨页安装维护",MessageBoxButtons.OK,MessageBoxIcon.Error);
            return 1;
        }
    }
}
