param([int]$TargetProcess, [string]$Folder, [switch]$Uninstall, [switch]$ExpectDefault, [switch]$KeepDesktopChoice, [switch]$DismissError, [switch]$DeclineDefault)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class FormInput {
    private delegate bool Visit(IntPtr win,IntPtr ignored);
    [DllImport("user32.dll")] private static extern bool EnumChildWindows(IntPtr parent,Visit visit,IntPtr none);
    [DllImport("user32.dll")] private static extern bool EnumWindows(Visit visit,IntPtr none);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr h,out int pid);
    [DllImport("user32.dll")] private static extern IntPtr GetDlgItem(IntPtr h,int id);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] private static extern int GetWindowText(IntPtr h,StringBuilder text,int size);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] private static extern int GetClassName(IntPtr win,StringBuilder text,int size);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] private static extern IntPtr SendMessage(IntPtr h,int msg,IntPtr w,StringBuilder result);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr h,int msg,IntPtr w,string value);
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h,int msg,IntPtr w,IntPtr l);
    public static string Dismiss(int target) {
        string title=null;
        EnumWindows(delegate(IntPtr h,IntPtr unused){
            int pid;GetWindowThreadProcessId(h,out pid);
            if(pid!=target || !IsWindowVisible(h))return true;
            var cls=new StringBuilder(64);GetClassName(h,cls,cls.Capacity);
            var name=new StringBuilder(200);GetWindowText(h,name,name.Capacity);
            title=cls + "/" + name;
            if(cls.ToString()!="#32770")return true;
            IntPtr ok=GetDlgItem(h,1),cancel=GetDlgItem(h,2);
            // Confirm the destructive operation only in this temporary test process.
            // Windows accepts WM_CLOSE for single-button completion and error messages.
            if(cancel!=IntPtr.Zero && ok!=IntPtr.Zero)PostMessage(ok,0x00f5,IntPtr.Zero,IntPtr.Zero);
            else PostMessage(h,0x0010,IntPtr.Zero,IntPtr.Zero);
            return false;
        },IntPtr.Zero);
        return title;
    }
    public static IntPtr Find(IntPtr parent,string part,string name) {
        IntPtr found=IntPtr.Zero;
        EnumChildWindows(parent,delegate(IntPtr h,IntPtr none) {
            var cls=new StringBuilder(512);GetClassName(h,cls,cls.Capacity);
            if (cls.ToString().IndexOf(part,StringComparison.OrdinalIgnoreCase)<0) return true;
            var label=new StringBuilder(1024); SendMessage(h,13,(IntPtr)label.Capacity,label);
            if (!String.IsNullOrEmpty(name) && label.ToString()!=name)return true;
            found=h;return false;
        },IntPtr.Zero);return found;
    }
}
"@
$proc = Get-Process -Id $TargetProcess
$condition = New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::ProcessIdProperty,$TargetProcess)
if ($Uninstall -or $DismissError) {
    $deadline=(Get-Date).AddSeconds(40)
    $seen=$false
    $captions=@()
    do {
        if ($proc.HasExited) {break}
        $caption=[FormInput]::Dismiss($TargetProcess)
        if ($caption) { $seen=$true; if ($caption -notin $captions) { $captions+=$caption } }
        Start-Sleep -Milliseconds 150
    } while ((Get-Date) -lt $deadline)
    if (!$seen -or !$proc.HasExited) {
        $detail=[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($captions -join '|')))
        throw "Dialog did not finish (visible=$seen, exited=$($proc.HasExited), titles=$detail)."
    }
    exit 0
}
$deadline = (Get-Date).AddSeconds(20)
do {
    $form = [Windows.Automation.AutomationElement]::RootElement.FindFirst([Windows.Automation.TreeScope]::Children,$condition)
    if ($form) {
        $handle = [IntPtr]$form.Current.NativeWindowHandle
        $edit = [FormInput]::Find($handle, '.EDIT.', $null)
    }
    if (!$edit -or $edit -eq [IntPtr]::Zero) { Start-Sleep -Milliseconds 120 }
} while ((!$edit -or $edit -eq [IntPtr]::Zero) -and !$proc.HasExited -and (Get-Date) -lt $deadline)
if (!$edit -or $edit -eq [IntPtr]::Zero) { throw 'Installer did not show a location input.' }
[void][FormInput]::SendMessage($edit,12,[IntPtr]::Zero,$Folder)
$desktop = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('5Yib5bu65qGM6Z2i5b+r5o235pa55byP'))
$box = [FormInput]::Find($handle, '.BUTTON.', $desktop)
if ($box -eq [IntPtr]::Zero) { throw 'Desktop checkbox not found.' }
if (!$KeepDesktopChoice) {
    [void][FormInput]::SendMessage($box,0x00f5,[IntPtr]::Zero,[string]::Empty)
}
$label=[string][char]0x5b89+[string][char]0x88c5
$go=[FormInput]::Find($handle, '.BUTTON.', $label)
if ($go -eq [IntPtr]::Zero) {throw 'Install button not found.'}
[void][FormInput]::PostMessage($go,0x00f5,[IntPtr]::Zero,[IntPtr]::Zero)
$deadline=(Get-Date).AddSeconds(80)
$sawDefault=$false
do {
    if ($proc.HasExited) {break}
    $next=[Windows.Automation.AutomationElement]::RootElement.FindFirst([Windows.Automation.TreeScope]::Children,$condition)
    if ($next -and [IntPtr]$next.Current.NativeWindowHandle -ne $handle) {
        $action=7
        if ($next.Current.Name.StartsWith('Markdown')) {
            if (!$ExpectDefault) {throw 'The default-app question was repeated.'}
            $sawDefault=$true
            if(!$DeclineDefault){$action=6}
        }
        [void][FormInput]::PostMessage([IntPtr]$next.Current.NativeWindowHandle,0x0111,[IntPtr]$action,[IntPtr]::Zero)
    }
    Start-Sleep -Milliseconds 150
} while ((Get-Date) -lt $deadline)
if (!$proc.HasExited) {throw 'Interactive installation did not finish.'}
if ($ExpectDefault -and !$sawDefault) {throw 'First installation omitted the default-app question.'}
