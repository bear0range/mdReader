param([int]$TargetProcess, [string]$Folder, [switch]$Uninstall)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class FormInput {
    private delegate bool Visit(IntPtr win,IntPtr ignored);
    [DllImport("user32.dll")] private static extern bool EnumChildWindows(IntPtr parent,Visit visit,IntPtr none);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] private static extern int GetClassName(IntPtr win,StringBuilder text,int size);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] private static extern IntPtr SendMessage(IntPtr h,int msg,IntPtr w,StringBuilder result);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr h,int msg,IntPtr w,string value);
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h,int msg,IntPtr w,IntPtr l);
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
if ($Uninstall) {
    $deadline=(Get-Date).AddSeconds(80)
    $seen=$false
    do {
        if ($proc.HasExited) {break}
        $dialog=[Windows.Automation.AutomationElement]::RootElement.FindFirst([Windows.Automation.TreeScope]::Children,$condition)
        if($dialog) {
            $seen=$true
            [void][FormInput]::PostMessage([IntPtr]$dialog.Current.NativeWindowHandle,0x0111,[IntPtr]1,[IntPtr]::Zero)
        }
        Start-Sleep -Milliseconds 150
    } while ((Get-Date) -lt $deadline)
    if (!$seen -or !$proc.HasExited) {throw 'Control Panel uninstall did not finish.'}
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
[void][FormInput]::SendMessage($box,0x00f5,[IntPtr]::Zero,[string]::Empty)
$label=[string][char]0x5b89+[string][char]0x88c5
$go=[FormInput]::Find($handle, '.BUTTON.', $label)
if ($go -eq [IntPtr]::Zero) {throw 'Install button not found.'}
[void][FormInput]::PostMessage($go,0x00f5,[IntPtr]::Zero,[IntPtr]::Zero)
$deadline=(Get-Date).AddSeconds(80)
do {
    if ($proc.HasExited) {break}
    $next=[Windows.Automation.AutomationElement]::RootElement.FindFirst([Windows.Automation.TreeScope]::Children,$condition)
    if ($next -and [IntPtr]$next.Current.NativeWindowHandle -ne $handle) {
        [void][FormInput]::PostMessage([IntPtr]$next.Current.NativeWindowHandle,0x0111,[IntPtr]7,[IntPtr]::Zero)
    }
    Start-Sleep -Milliseconds 150
} while ((Get-Date) -lt $deadline)
if (!$proc.HasExited) {throw 'Interactive installation did not finish.'}
