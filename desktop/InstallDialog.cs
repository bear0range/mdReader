using System;
using System.Drawing;
using System.Windows.Forms;

internal sealed class InstallDialog : Form {
    private readonly TextBox location = new TextBox();
    private readonly CheckBox desktop = new CheckBox();
    internal string LocationPath { get { return location.Text.Trim(); } }
    internal bool WithDesktop { get { return desktop.Checked; } }
    internal InstallDialog(string root, bool withDesktop, bool repair) {
        Text = repair ? "修复或重新安装墨页" : "安装墨页";
        AutoScaleMode = AutoScaleMode.Font; Font = new Font("Microsoft YaHei UI", 9);
        ClientSize = new Size(525, 260); FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false; MinimizeBox = false; StartPosition = FormStartPosition.CenterScreen;
        var title = new Label {Text=Text, AutoSize=true, Left=22, Top=17, Font=new Font(Font.FontFamily,15,FontStyle.Bold)};
        var label = new Label {Text="安装位置", AutoSize=true, Left=24, Top=65};
        location.SetBounds(24,89,376,28); location.Text=root; location.ReadOnly=repair; location.AccessibleName="安装位置";
        var browse = new Button {Text="浏览…", Left=411, Top=87, Width=89, Height=29, Enabled=!repair};
        browse.Click += delegate {
            using (var pick = new FolderBrowserDialog {Description="选择墨页的安装目录", SelectedPath=location.Text}) {
                if (pick.ShowDialog(this)==DialogResult.OK) location.Text=pick.SelectedPath;
            }
        };
        desktop.SetBounds(24,129,320,25); desktop.Text="创建桌面快捷方式"; desktop.Checked=withDesktop;
        var note = new Label {Text= repair ? "将使用本机缓存恢复程序文件，保留文稿与设置。" :
            "更换安装位置会保留原目录。文稿与设置持续保存在原处。", Left=24, Top=167, Width=483, Height=42};
        var go = new Button {Text=repair ? "重新安装" : "安装", Left=316, Top=212, Width=88, Height=31};
        go.Click += delegate {
            try { InstallFiles.Root(LocationPath); DialogResult=DialogResult.OK; }
            catch(Exception ex) { MessageBox.Show(this,ex.Message,Text); }
        };
        var cancel = new Button {Text="取消", Left=412, Top=212, Width=88, Height=31, DialogResult=DialogResult.Cancel};
        AcceptButton=go; CancelButton=cancel;
        Controls.AddRange(new Control[]{title,label,location,browse,desktop,note,go,cancel});
    }
}
