using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using System.Windows.Forms;

internal static class FolderHost
{
    private static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 16 * 1024 * 1024 };
    private static readonly string HostDirectory = AppDomain.CurrentDomain.BaseDirectory;
    private static readonly Regex FolderName = new Regex(@"\A[0-9]{5,24}_.{1,144}\z");
    private static readonly Regex Token = new Regex(@"\A[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\z");

    [STAThread]
    private static void Main(string[] args)
    {
        string status = "failed";
        try
        {
            using (var reader = new BinaryReader(Console.OpenStandardInput()))
            {
                int length = reader.ReadInt32();
                if (length > 0 && length <= 4096)
                {
                    byte[] body = reader.ReadBytes(length);
                    if (body.Length == length)
                        status = HandleRequest(Json.DeserializeObject(Encoding.UTF8.GetString(body))
                            as Dictionary<string, object>, args);
                }
            }
        }
        catch (Exception)
        {
            // Reply through the protocol even when Windows or a damaged report raises an error.
        }

        byte[] reply = Encoding.UTF8.GetBytes(Json.Serialize(new { status = status }));
        using (var writer = new BinaryWriter(Console.OpenStandardOutput()))
        {
            writer.Write(reply.Length);
            writer.Write(reply);
        }
    }

    private static string HandleRequest(Dictionary<string, object> request, string[] args)
    {
        string name = ReadString(request, "folder");
        string token = ReadString(request, "token");
        if (!ValidTarget(name, token)) return "invalid";

        string remembered = Path.Combine(HostDirectory, "selected-root.txt");
        var roots = new List<string>(ReadRoots(remembered));
        roots.AddRange(ReadRoots(Path.Combine(HostDirectory, "known-roots.txt")));
        foreach (string root in roots)
        {
            string path = FindMatchingFolder(root, name, token);
            if (path != null) return OpenFolder(path);
        }

        using (var picker = new FolderBrowserDialog
        {
            Description = "请选择扩展中设置的保存位置（商品文件夹的上一级）。",
            ShowNewFolderButton = false
        })
        {
            if (roots.Count > 0 && Directory.Exists(roots[0])) picker.SelectedPath = roots[0];
            var owner = ParentWindow.FromArguments(args);
            var result = owner == null ? picker.ShowDialog() : picker.ShowDialog(owner);
            if (result != DialogResult.OK) return "cancelled";
            string path = FindMatchingFolder(picker.SelectedPath, name, token);
            if (path == null) return "not_found";
            string status = OpenFolder(path);
            if (status == "opened")
            {
                try { File.WriteAllText(remembered, picker.SelectedPath, Encoding.UTF8); }
                catch (IOException) { }
                catch (UnauthorizedAccessException) { }
            }
            return status;
        }
    }

    internal static bool ValidTarget(string name, string token)
    {
        return FolderName.IsMatch(name) && name.IndexOfAny(Path.GetInvalidFileNameChars()) < 0 &&
            !name.EndsWith(".", StringComparison.Ordinal) && !name.EndsWith(" ", StringComparison.Ordinal) &&
            Token.IsMatch(token);
    }

    internal static string FindMatchingFolder(string root, string name, string token)
    {
        if (!ValidTarget(name, token) || !Directory.Exists(root)) return null;
        try
        {
            var folder = new DirectoryInfo(Path.Combine(root, name));
            if (!folder.Exists || (folder.Attributes & FileAttributes.ReparsePoint) != 0) return null;
            var reportFile = new FileInfo(Path.Combine(folder.FullName, "商品资料.json"));
            if (!reportFile.Exists || reportFile.Length > Json.MaxJsonLength ||
                (reportFile.Attributes & FileAttributes.ReparsePoint) != 0) return null;
            var report = Json.DeserializeObject(File.ReadAllText(reportFile.FullName)) as Dictionary<string, object>;
            object data;
            if (report == null || !report.TryGetValue("listing", out data)) return null;
            var listing = data as Dictionary<string, object>;
            return ReadString(listing, "folder") == name && ReadString(listing, "folderToken") == token
                ? folder.FullName : null;
        }
        catch (IOException) { return null; }
        catch (UnauthorizedAccessException) { return null; }
        catch (ArgumentException) { return null; }
        catch (InvalidOperationException) { return null; }
    }

    private static string OpenFolder(string path)
    {
        string explorer = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "explorer.exe");
        using (var process = Process.Start(new ProcessStartInfo(explorer, "\"" + path + "\"")
        {
            UseShellExecute = false
        }))
        {
            return process == null ? "failed" : "opened";
        }
    }

    private static string ReadString(Dictionary<string, object> obj, string key)
    {
        object value;
        return obj != null && obj.TryGetValue(key, out value) ? (value as string ?? "") : "";
    }

    private static string[] ReadRoots(string path)
    {
        try { return File.Exists(path) ? File.ReadAllLines(path) : new string[0]; }
        catch (IOException) { return new string[0]; }
        catch (UnauthorizedAccessException) { return new string[0]; }
    }

    private sealed class ParentWindow : IWin32Window
    {
        public IntPtr Handle { get; private set; }

        public static ParentWindow FromArguments(string[] args)
        {
            const string prefix = "--parent-window=";
            foreach (string arg in args)
            {
                long value;
                if (arg.StartsWith(prefix, StringComparison.Ordinal) &&
                    long.TryParse(arg.Substring(prefix.Length), out value) && value > 0)
                    return new ParentWindow { Handle = new IntPtr(value) };
            }
            return null;
        }
    }
}
