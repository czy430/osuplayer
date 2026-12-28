using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Win32;

sealed partial class Player
{
    readonly Panel splash=new Panel { Dock=DockStyle.Fill };
    sealed class StartupCard : Panel
    {
        public string Phase="正在启动播放器…", Detail="正在准备本地曲库";
        public int Value;
        public StartupCard()
        {
            DoubleBuffered=true;
            ResizeRedraw=true;
            BackColor=Color.FromArgb(38,30,46);
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            double scale=GetDpiForWindow(Handle)/96.0;
            Func<int,int> px=x=>(int)Math.Round(x*scale);
            int x0=px(28), w=ClientSize.Width-2*x0;
            if(w<=0)return;
            Color pink=Color.FromArgb(255,117,172);
            var flags=TextFormatFlags.VerticalCenter|TextFormatFlags.SingleLine|TextFormatFlags.NoPadding|
                      TextFormatFlags.EndEllipsis|TextFormatFlags.NoPrefix;
            var g=e.Graphics;
            using(var logo=new Font("Segoe UI",px(27),FontStyle.Bold|FontStyle.Italic,GraphicsUnit.Pixel))
            using(var heading=new Font("Microsoft YaHei UI",px(18),FontStyle.Bold,GraphicsUnit.Pixel))
            using(var caption=new Font("Microsoft YaHei UI",px(14),FontStyle.Regular,GraphicsUnit.Pixel))
            using(var track=new SolidBrush(Color.FromArgb(78,62,88)))
            using(var fill=new SolidBrush(pink)){
                TextRenderer.DrawText(g,"osu!player",logo,new Rectangle(x0,px(16),w,px(42)),pink,flags);
                TextRenderer.DrawText(g,Phase,heading,new Rectangle(x0,px(67),w-px(70),px(32)),Color.White,flags);
                if(Value>0)TextRenderer.DrawText(g,Value+"%",heading,new Rectangle(x0,px(67),w,px(32)),pink,flags|TextFormatFlags.Right);
                g.FillRectangle(track,x0,px(112),w,px(6));
                g.FillRectangle(fill,x0,px(112),w*Value/100,px(6));
                TextRenderer.DrawText(g,Detail,caption,new Rectangle(x0,px(128),w,px(32)),Color.FromArgb(217,202,225),flags);
            }
        }
    }

    readonly StartupCard card=new StartupCard();
    readonly RichTextBox report=new RichTextBox();
    readonly Button retry=new Button(), proceed=new Button();
    bool expanded;

    void LayoutStartup()
    {
        double scale=GetDpiForWindow(Handle)/96.0;
        Func<int,int> px=x=>(int)Math.Round(x*scale);
        int w=Math.Min(px(expanded?710:570),splash.Width-px(40));
        int h=Math.Min(px(expanded?510:180),splash.Height-px(20));
        if(w<=0||h<=0)return;
        card.SetBounds((splash.Width-w)/2,(splash.Height-h)/2,w,h);
        report.SetBounds(px(28),px(170),w-px(56),Math.Max(0,h-px(240)));
        retry.SetBounds(px(28),h-px(56),px(126),px(38));
        proceed.SetBounds(px(168),h-px(56),px(170),px(38));
    }

    void SetupStartup()
    {
        Controls.Add(splash);
        splash.Controls.Add(card);
        report.Visible=false;
        report.DetectUrls=false;
        report.ReadOnly=true;
        report.BorderStyle=BorderStyle.None;
        report.ScrollBars=RichTextBoxScrollBars.Vertical;
        report.Font=new Font("Microsoft YaHei UI",10);
        report.BackColor=card.BackColor;
        report.ForeColor=Color.FromArgb(220,211,230);
        report.TabStop=false;
        retry.Text="重新检查";
        proceed.Text="开始建立曲库";
        foreach (var b in new[]{retry,proceed}) {
            b.FlatStyle=FlatStyle.Flat;
            b.FlatAppearance.BorderSize=0;
            b.Font=new Font("Microsoft YaHei UI",10);
            b.ForeColor=Color.White;
            b.BackColor=b==retry?Color.FromArgb(76,58,86):Color.FromArgb(190,51,111);
            b.Visible=false;
        }
        card.Controls.AddRange(new Control[]{report,retry,proceed});
        splash.Resize+=(s,e)=>LayoutStartup();
        LayoutStartup();
    }

    void ShowProgress(string text,int value,string detail="正在准备本地曲库和播放组件")
    {
        card.Phase=text;
        card.Detail=detail;
        card.Value=value;
        card.AccessibleName=text+" "+detail;
        card.Refresh();
        Text="osu!player  ·  "+text;
        if(check)File.AppendAllText(Path.Combine(Cache,"startup-check.log"),text+Environment.NewLine);
    }

    void ReadProgress(string line)
    {
        string[] parts=line.Split(' ');
        int done,total;
        if(parts.Length!=4||!int.TryParse(parts[2],out done)||!int.TryParse(parts[3],out total))return;
        int pct=total>0?(int)(100.0*done/total):0;
        string count=done.ToString("N0")+" / "+total.ToString("N0");
        switch(parts[1]){
            case "locate": ShowProgress("正在查找谱面目录…",3,"请选择 stable 的 Songs 目录或 lazer 的数据目录");break;
            case "maps": ShowProgress("扫描谱面集    "+count,5+pct*55/100,"正在读取谱面、背景和 Storyboard");break;
            case "versions": ShowProgress("整理歌曲版本    "+count,60+pct/10,"正在合并同一首歌的不同音频版本");break;
            case "duration": ShowProgress("读取音频时长    "+count,70+pct/4,"首次建立大型曲库可能需要几分钟");break;
            case "save": ShowProgress("正在保存曲库索引…",95);break;
            case "cached": ShowProgress("正在读取已有曲库…",45,"已找到本地索引，正在载入歌曲和媒体信息");break;
            case "service": ShowProgress("正在连接本地服务…",97,"正在初始化封面缩略图和视频解码服务");break;
        }
    }

    static int Probe(string exe,string args,out string output)
    {
        output="";
        try {
            var start=new ProcessStartInfo(exe,args) {
                WorkingDirectory=Root,CreateNoWindow=true,UseShellExecute=false,
                RedirectStandardOutput=true,RedirectStandardError=true,StandardOutputEncoding=Encoding.UTF8
            };
            using(var p=Process.Start(start)){
                var stdout=p.StandardOutput.ReadToEndAsync();
                var stderr=p.StandardError.ReadToEndAsync();
                if(!p.WaitForExit(20000)){p.Kill();return -1;}
                output=stdout.Result.Trim();
                if(p.ExitCode!=0&&output.Length==0)output=stderr.Result.Trim();
                return p.ExitCode;
            }
        }catch(Exception){return -1;}
    }

    static int Inspect(StringBuilder lines)
    {
        int release=Convert.ToInt32(Registry.GetValue(@"HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\NET Framework Setup\NDP\v4\Full","Release",0));
        bool ok=release>=528040, warning=false;
        lines.AppendLine(ok?"通过  .NET Framework 4.8 或更新版本":"请安装 Microsoft .NET Framework 4.8。");
        try {
            string version=CoreWebView2Environment.GetAvailableBrowserVersionString();
            if(String.IsNullOrEmpty(version))throw new InvalidOperationException();
            lines.AppendLine("通过  WebView2 Runtime "+version);
        }catch(Exception){
            ok=false;
            lines.AppendLine("请安装 Microsoft Edge WebView2 常青版运行时 (x64)。");
        }
        string output;
#if LITE
        if(!File.Exists(Path.Combine(Root,"engine.pyz"))){
            ok=false;
            lines.AppendLine("缺少 engine.pyz，请完整解压精简版。");
        }else{
            int result=Probe("python.exe","-B -X utf8 engine.pyz --diagnose",out output);
            if(!output.StartsWith("Python ")){
                ok=false;
                lines.AppendLine("无法运行 Python 3.11+。请安装 64 位 Python，勾选 Add Python to PATH，并确认 engine.pyz 完整。");
                lines.AppendLine("安装时启用 Tcl/Tk，重启终端后执行");
                lines.AppendLine("python -m pip install \"aiohttp>=3.10,<4\" \"opencv-python>=4.10,<5\" \"pywin32>=306\"");
            }else{
                lines.AppendLine(output);
                if(result==2)warning=true;
                else if(result!=0)ok=false;
            }
        }
        string bin="";
#else
        string bin=Path.Combine(Root,"runtime");
        bool packaged=File.Exists(Path.Combine(bin,"engine.exe"));
        lines.AppendLine(packaged?"已内置  Python 与曲库服务":"缺少 runtime 目录中的 engine.exe，请完整解压便携版。");
        ok=ok&&packaged;
#endif
        foreach(string tool in new[]{"ffmpeg","ffprobe"}){
            if(Probe(Path.Combine(bin,tool+".exe"),"-version",out output)==0&&output.StartsWith(tool+" version")){
                lines.AppendLine("通过  "+tool);
            }else{
                warning=true;
                lines.AppendLine("缺少 "+tool+"，影响"+(tool=="ffmpeg"?"部分 MV 解码。":"音频时长索引。"));
                lines.AppendLine(bin==""?"请安装 FFmpeg 并将 bin 目录加入 PATH，重启播放器。":"请重新解压完整 runtime 目录。");
            }
        }
        return !ok?1:warning?2:0;
    }

    async Task<bool> VerifyEnvironment()
    {
        while(!IsDisposed){
            expanded=false;
            report.Visible=false;
            LayoutStartup();
            ShowProgress("首次启动 · 正在检查运行环境…",0,"正在检查 .NET、WebView2、曲库服务和音视频工具");
            var lines=new StringBuilder();
            int status=await Task.Run(()=>Inspect(lines));
            if(IsDisposed)return false;
            expanded=true;
            LayoutStartup();
            report.Text=lines.ToString();
            report.Visible=true;
            report.SelectionStart=0;
            report.ScrollToCaret();
            if(check){
                File.WriteAllText(Path.Combine(Cache,"dependencies.txt"),report.Text);
                if(status==1)throw new Exception(report.Text);
                return true;
            }
            if(status==0)return true;
            ShowProgress(status==1?"缺少必要组件 · 修复后请重新检查":"部分功能受限 · 可以继续启动",0,"请查看下方的检查结果和安装建议");
            retry.Visible=true;
            proceed.Visible=status==2;
            var choice=new TaskCompletionSource<bool>();
            EventHandler again=(s,e)=>choice.TrySetResult(false), next=(s,e)=>choice.TrySetResult(true);
            retry.Click+=again;
            proceed.Click+=next;
            bool go=await choice.Task;
            retry.Click-=again;
            proceed.Click-=next;
            retry.Visible=proceed.Visible=false;
            if(go){
                expanded=false;
                report.Visible=false;
                LayoutStartup();
                return true;
            }
        }
        return false;
    }
}
