using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using Microsoft.Win32;

internal sealed partial class InstallIntegration {
    private const string ProgId="MoyeEditor.Markdown";
    private const string AppName="MoyeEditor";
    private const string CapabilityPath=@"Software\MoyeEditor\Capabilities";
    private const string FileArgument=" --open \"%1\"";
    private string MarkdownClass {get{return prefix+@"Software\Classes\"+ProgId;}}
    private string OpenWith {get{return prefix+@"Software\Classes\.md\OpenWithProgids";}}
    private string RegisteredApps {get{return prefix+@"Software\RegisteredApplications";}}
    private string Capabilities {get{return prefix+CapabilityPath;}}

    private static bool OpensMarkdownFrom(string command,string root) {
        return command!=null && command.EndsWith(FileArgument,StringComparison.Ordinal) &&
            At(command.Substring(0,command.Length-FileArgument.Length),root);
    }
    private void RegisterMarkdown(string root,string previous,InstallTransaction tx) {
        string oldCommand=Value(MarkdownClass+@"\shell\open\command","");
        string registered=Value(RegisteredApps,AppName);
        if ((oldCommand!=null && !OpensMarkdownFrom(oldCommand,root) && !OpensMarkdownFrom(oldCommand,previous)) ||
            (registered!=null && !InstallFiles.Same(registered,CapabilityPath)))
            throw new IOException("Markdown 打开方式的登记名称已由其他程序占用。");
        string icon=Command(root)+",0";
        Set(MarkdownClass,"","Markdown 文档",tx);
        Set(MarkdownClass+@"\DefaultIcon","",icon,tx);
        Set(MarkdownClass+@"\shell\open\command","",Command(root)+FileArgument,tx);
        Set(OpenWith,ProgId,new byte[0],tx,RegistryValueKind.None);
        Set(Capabilities,"ApplicationName","墨页",tx);
        Set(Capabilities,"ApplicationDescription","打开与编辑本地 Markdown 文档",tx);
        Set(Capabilities,"ApplicationIcon",icon,tx);
        Set(Capabilities+@"\FileAssociations",".md",ProgId,tx);
        Set(RegisteredApps,AppName,CapabilityPath,tx);
    }
    private void UnregisterMarkdown(string root,InstallTransaction tx) {
        if (!OpensMarkdownFrom(Value(MarkdownClass+@"\shell\open\command",""),root))return;
        Set(MarkdownClass+@"\shell\open\command","",null,tx);
        Set(MarkdownClass+@"\DefaultIcon","",null,tx);
        Set(MarkdownClass,"",null,tx);
        foreach(string suffix in new[]{@"\shell\open\command",@"\shell\open",@"\shell",@"\DefaultIcon",""})TrimKey(MarkdownClass+suffix);
        Set(OpenWith,ProgId,null,tx);TrimKey(OpenWith);
        if(InstallFiles.Same(Value(RegisteredApps,AppName),CapabilityPath))Set(RegisteredApps,AppName,null,tx);
        if(Value(Capabilities+@"\FileAssociations",".md")==ProgId)Set(Capabilities+@"\FileAssociations",".md",null,tx);
        foreach(string name in new[]{"ApplicationName","ApplicationDescription","ApplicationIcon"})Set(Capabilities,name,null,tx);
        TrimKey(Capabilities+@"\FileAssociations");TrimKey(Capabilities);
    }

    [DllImport("shell32.dll")]
    private static extern void SHChangeNotify(int eventId,int flags,IntPtr item1,IntPtr item2);
    internal void NotifyAssociations() {
        if(String.IsNullOrEmpty(prefix))SHChangeNotify(0x08000000,0,IntPtr.Zero,IntPtr.Zero);
    }
    internal void OfferDefault() {
        if(MessageBox.Show("要将墨页设为 .md 文件的默认应用吗？\n\n选择“是”会打开 Windows 默认应用设置。请在其中选择 .md，再选择“墨页”并确认。",
                "Markdown 默认应用", MessageBoxButtons.YesNo,MessageBoxIcon.Question,MessageBoxDefaultButton.Button2)!=DialogResult.Yes)return;
        // The per-user app parameter is recognized on supported Windows 11 releases. Older systems use the general page.
        int build;
        using(var key=Registry.LocalMachine.OpenSubKey(@"SOFTWARE\Microsoft\Windows NT\CurrentVersion")) {
            Int32.TryParse(key==null?null:Convert.ToString(key.GetValue("CurrentBuildNumber")),out build);
        }
        string uri=build>=22000 ? "ms-settings:defaultapps?registeredAppUser="+Uri.EscapeDataString(AppName) : "ms-settings:defaultapps";
        if(!String.IsNullOrEmpty(prefix)) {
            // An isolated registration is invisible to Windows Settings. Record the requested handoff without opening the user's Settings.
            Directory.CreateDirectory(programs);
            File.WriteAllText(Path.Combine(Path.GetDirectoryName(programs),"default-settings-request.txt"),uri);
            return;
        }
        try { Process.Start(new ProcessStartInfo(uri){UseShellExecute=true}); }
        catch(System.ComponentModel.Win32Exception) {
            MessageBox.Show("请在 Windows“设置 → 应用 → 默认应用”中查找 .md，选择墨页。","Markdown 默认应用");
        }
    }
}
