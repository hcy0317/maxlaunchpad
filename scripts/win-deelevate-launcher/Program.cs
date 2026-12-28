using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Runtime.Serialization;
using System.Runtime.Serialization.Json;
using System.Text;

#pragma warning disable 0649 // DataContractJsonSerializer populates these fields.
[DataContract]
sealed class LaunchRequest
{
    [DataMember(Name = "file")] public string File;
    [DataMember(Name = "arguments")] public string Arguments;
    [DataMember(Name = "workingDirectory")] public string WorkingDirectory;
    [DataMember(Name = "show")] public int? Show;
}
#pragma warning restore 0649

[DataContract]
sealed class LaunchError
{
    [DataMember(Name = "stage", Order = 0)] public string Stage;
    [DataMember(Name = "hresult", Order = 1)] public string HResult;
    [DataMember(Name = "message", Order = 2)] public string Message;
}

static class Program
{
    const int SWC_DESKTOP = 0x08;
    const int SWFO_NEEDDISPATCH = 0x01;
    const uint SVGIO_BACKGROUND = 0u;
    static readonly Encoding Utf8 = new UTF8Encoding(false);

    [DllImport("user32.dll")]
    static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint processId);

    [DllImport("user32.dll")]
    static extern bool AllowSetForegroundWindow(uint processId);

    [STAThread]
    static int Main()
    {
        try
        {
            using (Process process = Process.GetCurrentProcess())
                process.PriorityClass = ProcessPriorityClass.Normal;
        }
        catch (Exception) { /* Priority adjustment is optional. */ }

        Stream stdin;
        LaunchRequest request;
        try
        {
            stdin = Console.OpenStandardInput();
            byte[] bytes = ReadLineBytes(stdin, 1024 * 1024);
            if (bytes == null || bytes.Length == 0) throw new InvalidDataException("Empty request");
            using (MemoryStream json = new MemoryStream(bytes))
            {
                if (bytes.Length >= 3 && bytes[0] == 0xef && bytes[1] == 0xbb && bytes[2] == 0xbf)
                    json.Position = 3;
                request = (LaunchRequest)new DataContractJsonSerializer(typeof(LaunchRequest)).ReadObject(json);
            }
            if (request == null || string.IsNullOrWhiteSpace(request.File))
                return Fail(2, "input", unchecked((int)0x80070057), "Missing file");
        }
        catch (Exception error)
        {
            return Fail(2, "input", error.HResult, error.Message);
        }

        try { return Launch(request, stdin); }
        catch (Exception error) { return Fail(11, "unexpected", error.HResult, error.Message); }
    }

    static byte[] ReadLineBytes(Stream input, int maxBytes)
    {
        using (MemoryStream line = new MemoryStream())
        {
            int value;
            while ((value = input.ReadByte()) != -1 && value != 0x0a)
            {
                if (line.Length >= maxBytes) throw new InvalidDataException("Input line too long");
                line.WriteByte((byte)value);
            }
            if (value == -1 && line.Length == 0) return null;
            if (line.Length > 0 && line.GetBuffer()[line.Length - 1] == 0x0d)
                line.SetLength(line.Length - 1);
            return line.ToArray();
        }
    }

    static int Fail(int code, string stage, int hr, string message)
    {
        LaunchError error = new LaunchError { Stage = stage, HResult = "0x" + hr.ToString("X8"), Message = message };
        Stream stderr = Console.OpenStandardError();
        using (MemoryStream json = new MemoryStream())
        {
            new DataContractJsonSerializer(typeof(LaunchError)).WriteObject(json, error);
            byte[] bytes = json.ToArray();
            stderr.Write(bytes, 0, bytes.Length);
            stderr.WriteByte((byte)'\n');
            stderr.Flush();
        }
        return code;
    }

    static int ExecuteFailure(int hr, string message)
    {
        int code = 20;
        if (hr == unchecked((int)0x800704C7)) code = 21;
        if (hr == unchecked((int)0x800706BA) || hr == unchecked((int)0x80010108) ||
            hr == unchecked((int)0x800706BE)) code = 22;
        return Fail(code, "shell_execute", hr, message);
    }

    static void Release(object value)
    {
        if (value != null && Marshal.IsComObject(value)) Marshal.FinalReleaseComObject(value);
    }

    static int Launch(LaunchRequest request, Stream stdin)
    {
        object windows = null, desktopDisp = null, shellBrowserObj = null, bgObj = null, appObj = null;
        IShellView shellView = null;
        string stage = "find_desktop";
        try
        {
            Guid clsid = new Guid("9BA05972-F6A8-11CF-A442-00A0C90A8F39");
            windows = Activator.CreateInstance(Type.GetTypeFromCLSID(clsid, true));
            object vEmpty1 = null, vEmpty2 = null;
            int desktopHwnd;
            int hr = ((IShellWindows)windows).FindWindowSW(ref vEmpty1, ref vEmpty2, SWC_DESKTOP,
                out desktopHwnd, SWFO_NEEDDISPATCH, out desktopDisp);
            // S_FALSE also means there is no desktop shell.
            if (hr != 0 || desktopDisp == null) return Fail(10, stage, hr, "Desktop unavailable");

            uint explorerPid;
            GetWindowThreadProcessId((IntPtr)desktopHwnd, out explorerPid);
            if (explorerPid != 0) AllowSetForegroundWindow(explorerPid);

            stage = "query_service";
            Guid service = new Guid("4C96BE40-915C-11CF-99D3-00AA004AE837");
            Guid browser = typeof(IShellBrowser).GUID;
            hr = ((IServiceProvider)desktopDisp).QueryService(ref service, ref browser, out shellBrowserObj);
            if (hr != 0 || shellBrowserObj == null) return Fail(10, stage, hr, "Shell browser unavailable");

            stage = "query_active_view";
            hr = ((IShellBrowser)shellBrowserObj).QueryActiveShellView(out shellView);
            if (hr != 0 || shellView == null) return Fail(10, stage, hr, "Shell view unavailable");

            stage = "get_item_object";
            Guid dispatch = new Guid("00020400-0000-0000-C000-000000000046");
            hr = shellView.GetItemObject(SVGIO_BACKGROUND, ref dispatch, out bgObj);
            if (hr != 0 || bgObj == null) return Fail(10, stage, hr, "Background object unavailable");

            stage = "get_application";
            hr = ((IShellFolderViewDual)bgObj).get_Application(out appObj);
            if (hr != 0 || appObj == null) return Fail(10, stage, hr, "Shell application unavailable");
            IShellDispatch2 shell = (IShellDispatch2)appObj;
            int showCmd = request.Show ?? 1;

            stage = "await_go";
            Stream stdout = Console.OpenStandardOutput();
            byte[] ready = Utf8.GetBytes("READY\n");
            stdout.Write(ready, 0, ready.Length);
            stdout.Flush();
            byte[] ackBytes;
            try { ackBytes = ReadLineBytes(stdin, 64); }
            catch (InvalidDataException) { ackBytes = null; }
            if (ackBytes == null || Utf8.GetString(ackBytes) != "GO")
                return Fail(12, "aborted_before_execute", unchecked((int)0x800704C7), "Launch aborted before ShellExecute");

            stage = "shell_execute";
            hr = shell.ShellExecute(request.File,
                string.IsNullOrEmpty(request.Arguments) ? null : (object)request.Arguments,
                string.IsNullOrEmpty(request.WorkingDirectory) ? null : (object)request.WorkingDirectory,
                null, (object)showCmd);
            return hr == 0 ? 0 : ExecuteFailure(hr, "ShellExecute failed");
        }
        catch (Exception error)
        {
            if (stage != "shell_execute") return Fail(10, stage, error.HResult, error.Message);
            if (error is COMException) return ExecuteFailure(error.HResult, error.Message);
            throw;
        }
        finally
        {
            Release(appObj);
            Release(bgObj);
            Release(shellView);
            Release(shellBrowserObj);
            Release(desktopDisp);
            Release(windows);
        }
    }
}

// Unused SDK methods are vtable placeholders only. Keep one declaration per slot.

[ComImport, Guid("85CB6900-4D95-11CF-960C-0080C7F4EE85"), InterfaceType(ComInterfaceType.InterfaceIsDual)]
interface IShellWindows
{
    void get_Count();
    void Item();
    void _NewEnum();
    void Register();
    void RegisterPending();
    void Revoke();
    void OnNavigate();
    void OnActivated();
    [PreserveSig]
    int FindWindowSW([In, MarshalAs(UnmanagedType.Struct)] ref object pvarLoc,
        [In, MarshalAs(UnmanagedType.Struct)] ref object pvarLocRoot, [In] int swClass,
        [Out] out int phwnd, [In] int swfwOptions,
        [Out, MarshalAs(UnmanagedType.IDispatch)] out object ppdispOut);
}

[ComImport, Guid("6D5140C1-7436-11CE-8034-00AA006009FA"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IServiceProvider
{
    [PreserveSig]
    int QueryService(ref Guid guidService, ref Guid riid,
        [Out, MarshalAs(UnmanagedType.Interface)] out object ppvObject);
}

[ComImport, Guid("000214E2-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IShellBrowser
{
    void GetWindow();
    void ContextSensitiveHelp();
    void InsertMenusSB();
    void SetMenuSB();
    void RemoveMenusSB();
    void SetStatusTextSB();
    void EnableModelessSB();
    void TranslateAcceleratorSB();
    void BrowseObject();
    void GetViewStateStream();
    void GetControlWindow();
    void SendControlMsg();
    [PreserveSig]
    int QueryActiveShellView([Out, MarshalAs(UnmanagedType.Interface)] out IShellView ppshv);
}

[ComImport, Guid("000214E3-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IShellView
{
    void GetWindow();
    void ContextSensitiveHelp();
    void TranslateAccelerator();
    void EnableModeless();
    void UIActivate();
    void Refresh();
    void CreateViewWindow();
    void DestroyViewWindow();
    void GetCurrentInfo();
    void AddPropertySheetPages();
    void SaveViewState();
    void SelectItem();
    [PreserveSig]
    int GetItemObject([In] uint uItem, [In] ref Guid riid,
        [Out, MarshalAs(UnmanagedType.Interface)] out object ppv);
}

[ComImport, Guid("E7A1AF80-4D96-11CF-960C-0080C7F4EE85"), InterfaceType(ComInterfaceType.InterfaceIsDual)]
interface IShellFolderViewDual
{
    [PreserveSig]
    int get_Application([Out, MarshalAs(UnmanagedType.IDispatch)] out object ppid);
}

[ComImport, Guid("A4C6892C-3BA9-11D2-9DEA-00C04FB16162"), InterfaceType(ComInterfaceType.InterfaceIsDual)]
interface IShellDispatch2
{
    void get_Application();
    void get_Parent();
    void NameSpace();
    void BrowseForFolder();
    void Windows();
    void Open();
    void Explore();
    void MinimizeAll();
    void UndoMinimizeALL();
    void FileRun();
    void CascadeWindows();
    void TileVertically();
    void TileHorizontally();
    void ShutdownWindows();
    void Suspend();
    void EjectPC();
    void SetTime();
    void TrayProperties();
    void Help();
    void FindFiles();
    void FindComputer();
    void RefreshMenu();
    void ControlPanelItem();
    void IsRestricted();
    [PreserveSig]
    int ShellExecute([In, MarshalAs(UnmanagedType.BStr)] string file,
        [In, MarshalAs(UnmanagedType.Struct)] object vArgs,
        [In, MarshalAs(UnmanagedType.Struct)] object vDir,
        [In, MarshalAs(UnmanagedType.Struct)] object vOperation,
        [In, MarshalAs(UnmanagedType.Struct)] object vShow);
}
