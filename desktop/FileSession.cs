using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Web.Script.Serialization;
using Microsoft.Win32.SafeHandles;

internal sealed class FileSession {
    internal string Key;
    internal string DirectoryPath;
    internal string FileName;
    internal string Data;
    internal string Request;

    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    private static extern uint GetFinalPathNameByHandle(SafeFileHandle file, StringBuilder path, uint size, uint flags);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    private static extern int GetLongPathName(string path,StringBuilder result,int size);

    internal static string CanonicalData(string data) {
        var result=new StringBuilder(32768);
        var full=Path.GetFullPath(data);
        return GetLongPathName(full,result,result.Capacity)>0?result.ToString():full;
    }

    private static string CanonicalFile(string input) {
        if (String.IsNullOrWhiteSpace(input) || !Path.IsPathRooted(input) ||
            input.StartsWith(@"\\.\") || input.StartsWith(@"\\?\") || input.IndexOf(':',2)>=0 ||
            (!input.StartsWith(@"\\") && (input.Length<3 || input[1]!=':' || (input[2]!='\\' && input[2]!='/'))) ||
            !String.Equals(Path.GetExtension(input),".md",StringComparison.OrdinalIgnoreCase))
            throw new ArgumentException("请选择已有 Markdown（.md）文件的完整路径。");
        using (var file = File.Open(Path.GetFullPath(input), FileMode.Open, FileAccess.Read, FileShare.ReadWrite|FileShare.Delete)) {
            var result = new StringBuilder(32768);
            uint length = GetFinalPathNameByHandle(file.SafeFileHandle, result, (uint)result.Capacity, 0);
            if (length==0 || length>=result.Capacity) throw new IOException("无法读取文件的实际路径。");
            string path = result.ToString();
            if (path.StartsWith(@"\\?\UNC\",StringComparison.OrdinalIgnoreCase)) path=@"\\"+path.Substring(8);
            else if (path.StartsWith(@"\\?\")) path=path.Substring(4);
            if (!String.Equals(Path.GetExtension(path),".md", StringComparison.OrdinalIgnoreCase))
                throw new IOException("选定文件的目标并非 Markdown 文档。");
            return path;
        }
    }
    private static void PrivateDirectory(string path) {
        if (Directory.Exists(path)) {
            if ((File.GetAttributes(path)&FileAttributes.ReparsePoint)!=0)
                throw new IOException("文件会话目录不可为链接。");
            return;
        }
        var rights = new DirectorySecurity();
        rights.SetAccessRuleProtection(true, false);
        var owner = WindowsIdentity.GetCurrent().User;
        foreach (var sid in new[]{owner,new SecurityIdentifier(WellKnownSidType.LocalSystemSid,null),
            new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid,null)}) {
            rights.AddAccessRule(new FileSystemAccessRule(sid, FileSystemRights.FullControl,
                InheritanceFlags.ContainerInherit|InheritanceFlags.ObjectInherit, PropagationFlags.None, AccessControlType.Allow));
        }
        Directory.CreateDirectory(path,rights);
    }

    internal static FileSession Enqueue(string file, string baseData) {
        string path = CanonicalFile(file);
        string folder = Path.GetDirectoryName(path);
        string key;
        using (var hash=SHA256.Create()) {
            byte[] digest = hash.ComputeHash(Encoding.UTF8.GetBytes(folder.ToUpperInvariant()));
            key=BitConverter.ToString(digest,0,16).Replace("-","").ToLowerInvariant();
        }
        string sessions=Path.Combine(baseData,"file-sessions");
        string data=Path.Combine(sessions,key);
        string queue=Path.Combine(data,"open-requests");
        PrivateDirectory(sessions); PrivateDirectory(data); PrivateDirectory(queue);
        string name=Path.GetFileName(path);
        string id=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds().ToString("D13",CultureInfo.InvariantCulture)+"-"+Guid.NewGuid().ToString("N");
        string pending=Path.Combine(queue,id+".tmp"), request=Path.Combine(queue,id+".json");
        try {
            string json=new JavaScriptSerializer().Serialize(new Dictionary<string,string>{{"id",id},{"path",name}});
            File.WriteAllText(pending,json,new UTF8Encoding(false));
            File.Move(pending,request);
        } finally {if(File.Exists(pending))File.Delete(pending);}
        return new FileSession{Key=key,DirectoryPath=folder,FileName=name,Data=data,Request=request};
    }
}
