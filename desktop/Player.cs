using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: AssemblyVersion("1.1.5.0")]
[assembly: AssemblyProduct("osu!player")]

sealed partial class Player : Form
{
    [DllImport("user32.dll")]
    static extern uint GetDpiForWindow(IntPtr hwnd);
    [DllImport("user32.dll")]
    static extern uint GetDpiForSystem();

    static Size ScaleSize(int width, int height, uint dpi)
    {
        return new Size((int)Math.Round(width*dpi/96.0),(int)Math.Round(height*dpi/96.0));
    }
    static readonly string Root = AppDomain.CurrentDomain.BaseDirectory;
    static readonly string Cache = Path.Combine(Root, ".cache");
    static readonly string Page = new Uri(Path.Combine(Root, "player.html")).AbsoluteUri;
    WebView2 view;
    readonly Process engine = new Process();
    readonly bool check;
    bool started;
    byte[] ui;
    FormWindowState previousState;
    Rectangle previousBounds;
    bool inFullscreen;

    void SetFullscreen(bool enabled)
    {
        if (enabled==inFullscreen) return;
        inFullscreen=enabled;
        // Dock the WebView only once, after frame, monitor and state agree.
        SuspendLayout();
        try {
            if (enabled) {
                var display=Screen.FromControl(this).Bounds;
                previousState=WindowState;
                previousBounds=WindowState==FormWindowState.Normal ? Bounds : RestoreBounds;
                if (WindowState!=FormWindowState.Normal) WindowState=FormWindowState.Normal;
                FormBorderStyle=FormBorderStyle.None;
                Bounds=display;
            } else {
                FormBorderStyle=FormBorderStyle.Sizable;
                Bounds=previousBounds;
                if (previousState!=FormWindowState.Normal) WindowState=previousState;
            }
        } finally {
            ResumeLayout(true);
        }
    }

    [STAThread]
    static int Main(string[] args)
    {
        // The login entry never opens WebView or acquires the desktop lock.
        if (args.Length == 1 && args[0] == "--mobile-service") {
            try {
#if LITE
                var start = new ProcessStartInfo("python.exe", "-B -X utf8 engine.pyz --mobile-service");
#else
                var start = new ProcessStartInfo(Path.Combine(Root,"runtime","engine.exe"), "--mobile-service");
#endif
                start.WorkingDirectory=Root;
                start.UseShellExecute=false;
                start.CreateNoWindow=true;
                Process.Start(start).Dispose();
                return 0;
            } catch (Exception) { return 1; }
        }
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        try {
            Directory.CreateDirectory(Cache);
            using (var guard = new FileStream(Path.Combine(Cache,"desktop.lock"), FileMode.OpenOrCreate, FileAccess.Write, FileShare.None))
            using (var form = new Player(args.Length == 1 && args[0] == "--check")) {
                Application.Run(form);
                if (form.started) form.engine.WaitForExit();
            }
            return Environment.ExitCode;
        } catch (Exception ex) {
            MessageBox.Show("无法启动播放器，请检查是否已打开，以及程序目录是否可写。\n" + ex.Message, "osu!player");
            return 1;
        }
    }

    Player(bool checkMode)
    {
        check = checkMode;
        Text = "osu!player  ·  正在加载曲库…";
        BackColor = Color.FromArgb(24,19,30);
        StartPosition = FormStartPosition.CenterScreen;
        // Form bounds use device pixels. WebView2 handles CSS scaling itself.
        AutoScaleMode=AutoScaleMode.None;
        uint dpi=GetDpiForSystem();
        var initial=ScaleSize(1380,880,dpi);
        MinimumSize=ScaleSize(800,560,dpi);
        Size = new Size(Math.Min(initial.Width,Screen.PrimaryScreen.WorkingArea.Width),
                        Math.Min(initial.Height,Screen.PrimaryScreen.WorkingArea.Height));
        if (check) { Opacity=0; ShowInTaskbar=false; }
        SetupStartup();
        Shown += Start;
        FormClosed += (s,e) => {
            if (started && !engine.HasExited) engine.StandardInput.Close();
        };
    }

    protected override void WndProc(ref Message message)
    {
        const int WM_DPICHANGED=0x02E0;
        if (message.Msg==WM_DPICHANGED) {
            uint dpi=(uint)(message.WParam.ToInt64() & 0xffff);
            var rect=(NativeRect)Marshal.PtrToStructure(message.LParam,typeof(NativeRect));
            MinimumSize=ScaleSize(800,560,dpi);
            if (WindowState==FormWindowState.Normal)
                Bounds=Rectangle.FromLTRB(rect.Left,rect.Top,rect.Right,rect.Bottom);
        }
        base.WndProc(ref message);
    }

    [StructLayout(LayoutKind.Sequential)]
    struct NativeRect { public int Left, Top, Right, Bottom; }

    async void Start(object sender, EventArgs e)
    {
        try {
            if (!File.Exists(Path.Combine(Cache,"library.js")) || !File.Exists(Path.Combine(Cache,"paths.json"))) {
                if (!await VerifyEnvironment() || IsDisposed) return;
            }
            ShowProgress("正在启动曲库服务…", 1, "正在加载音频、视频和图像处理组件");
#if LITE
            engine.StartInfo = new ProcessStartInfo("python.exe", "-B -X utf8 engine.pyz") {
#else
            engine.StartInfo = new ProcessStartInfo(Path.Combine(Root,"runtime","engine.exe")) {
#endif
                WorkingDirectory=Root, UseShellExecute=false, CreateNoWindow=true,
                RedirectStandardInput=true, RedirectStandardOutput=true, RedirectStandardError=true
            };
            engine.StartInfo.EnvironmentVariables["PYTHONUTF8"]="1";
            engine.ErrorDataReceived += (s,err) => {
                if (err.Data!=null) {
                    try { File.AppendAllText(Path.Combine(Cache,"engine.log"),err.Data+Environment.NewLine); }
                    catch (IOException) {}
                }
            };
            started=engine.Start();
            engine.BeginErrorReadLine();
            string line;
            while ((line=await engine.StandardOutput.ReadLineAsync())!=null) {
                if (IsDisposed) return;
                if (line.StartsWith("PROGRESS ")) ReadProgress(line);
                if (line=="CANCEL") { Close(); return; }
                if (line.StartsWith("READY ")) break;
            }
            if (IsDisposed) return;
            if (line==null) throw new Exception("本地服务启动失败，请查看 .cache\\engine.log");
            DrainOutput();
            ShowProgress("正在加载播放器界面…", 98, "正在准备歌曲列表、封面和播放控件");
            view=new WebView2 { Dock=DockStyle.Fill, DefaultBackgroundColor=BackColor, Visible=false };
            Controls.Add(view);
            splash.BringToFront();
            using (var reader=new StreamReader(Assembly.GetExecutingAssembly().GetManifestResourceStream("ui")))
                ui=Encoding.UTF8.GetBytes(reader.ReadToEnd().Replace("__BRIDGE_URL__",line.Substring(6)));
            var env=await CoreWebView2Environment.CreateAsync(null,Path.Combine(Cache,"WebView2"));
            await view.EnsureCoreWebView2Async(env);
            var core=view.CoreWebView2;
            core.Settings.AreDefaultContextMenusEnabled=false;
            core.Settings.AreDevToolsEnabled=false;
            core.Settings.AreBrowserAcceleratorKeysEnabled=false;
            core.Settings.IsStatusBarEnabled=false;
            core.Settings.IsWebMessageEnabled=false;
            core.Settings.AreHostObjectsAllowed=false;
            core.Settings.IsZoomControlEnabled=false;
            // Keep file: media access and the existing relative cache URLs.
            // The document is served from the assembly, never from the disk.
            core.AddWebResourceRequestedFilter(Page,CoreWebView2WebResourceContext.Document);
            core.WebResourceRequested += (s,r) => {
                if (new Uri(r.Request.Uri)==new Uri(Page))
                    r.Response=env.CreateWebResourceResponse(new MemoryStream(ui,false),200,"OK","Content-Type: text/html; charset=utf-8\r\nCache-Control: no-store");
            };
            core.NavigationStarting += (s,n) => { n.Cancel=new Uri(n.Uri)!=new Uri(Page); };
            core.NewWindowRequested += (s,n) => {
                n.Handled=true;
                Uri uri;
                if (Uri.TryCreate(n.Uri,UriKind.Absolute,out uri) && uri.Scheme=="https" && uri.Host=="osu.ppy.sh")
                    Process.Start(new ProcessStartInfo(uri.AbsoluteUri){UseShellExecute=true});
            };
            core.ContainsFullScreenElementChanged += (s,n) => SetFullscreen(core.ContainsFullScreenElement);
            core.NavigationCompleted += async (s,n) => {
                if (!n.IsSuccess) { Fail("界面加载失败 "+n.WebErrorStatus); return; }
                if (!splash.IsDisposed) {
                    ShowProgress("播放器已就绪", 100);
                    view.Visible=true;
                    splash.Dispose();
                }
                Text="osu!player";
                view.Focus();
                if (check) await Check();
            };
            core.Navigate(Page);
        } catch (Exception ex) { if (!IsDisposed) Fail(ex.ToString()); }
    }

    async void DrainOutput()
    {
        try { while (await engine.StandardOutput.ReadLineAsync().ConfigureAwait(false)!=null) {} }
        catch (IOException) {}
    }

    async Task Check()
    {
        try {
            string result="";
            for (int i=0;i<48;i++) {
                await Task.Delay(250);
                result=await view.ExecuteScriptAsync(@"(()=>{
                    const rows=document.querySelectorAll('#space .row');
                    const images=Array.from(document.querySelectorAll('#space img'));
                    const image=images.some(i=>i.src.startsWith('blob:') && i.naturalWidth>0);
                    const audio=document.querySelector('audio')?.readyState;
                    const service=window.videoBridge?.session.readyState;
                    return {count:window.osuLibrary?.songs.length,rows:rows.length,audio,service,image,
                        dpr:devicePixelRatio,viewport:[innerWidth,innerHeight],
                        screenPixels:[screen.width*devicePixelRatio,screen.height*devicePixelRatio],
                        ready:!!(rows.length && service===1 && audio && (!images.length || image))};
                })()");
                if (result.Contains("\"ready\":true")) break;
            }
            result=result.TrimEnd('}')+",\"dpi\":"+GetDpiForWindow(Handle)+
                ",\"clientPixels\":["+view.ClientSize.Width+","+view.ClientSize.Height+"]}";
            File.WriteAllText(Path.Combine(Cache,"check.json"),result);
            Environment.ExitCode=result.Contains("\"ready\":true")?0:2;
            Close();
        } catch (Exception ex) { Fail(ex.ToString()); }
    }

    void Fail(string message)
    {
        Environment.ExitCode=1;
        if (check) File.WriteAllText(Path.Combine(Cache,"check.json"),message);
        else MessageBox.Show(this,message,"osu!player");
        Close();
    }
}
