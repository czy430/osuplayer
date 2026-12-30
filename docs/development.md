# 开发与维护

[项目首页](../README.md) · [使用指南](guide.md)

## 项目结构

| 位置 | 职责 |
| --- | --- |
| [desktop/](../desktop/) | Windows 桌面窗口、打包入口和本地服务生命周期 |
| [osu-player.cmd](../osu-player.cmd) | 浏览器开发版的双击启动入口 |
| [backend/mobile_service.py](../backend/mobile_service.py) | 当前用户登录自启、后台进程管理与歌单快照 |
| [backend/video_bridge.py](../backend/video_bridge.py) | 本机服务、WebSocket 消息、视频解码和页面启动 |
| [backend/mobile.py](../backend/mobile.py) · [web/mobile.js](../web/mobile.js) | 桌面端控制配对与撤销，按需启动独立的 HTTPS 只读服务 |
| [backend/paths.py](../backend/paths.py) · [library.py](../backend/library.py) · [mv_index.py](../backend/mv_index.py) | 定位目录、扫描谱面、建立曲库和 Storyboard 索引 |
| [backend/imports.py](../backend/imports.py) | 导入本地包、切换目录、完整扫描和任务进度 |
| [backend/collections_db.py](../backend/collections_db.py) · [web/playlists.js](../web/playlists.js) | 读取 stable 收藏夹、按谱面 MD5 匹配歌曲、显示未匹配明细和管理本地歌单 |
| [backend/catalogue.py](../backend/catalogue.py) · [credentials.py](../backend/credentials.py) | 官网元数据、OAuth 授权及 Windows 凭据管理 |
| [index.html](../index.html) · [web/](../web/) | 桌面构建内嵌的页面模板、曲库与版本选择、倍速、谱面浏览、MV 及 Storyboard |
| [player.js](../web/player.js) · [immersion.js](../web/immersion.js) · [mv.js](../web/mv.js) | 播放队列、快捷键、Cinema 模式切换和 MV 画面生命周期 |
| [backend/auto.py](../backend/auto.py) · [web/auto.js](../web/auto.js) · [web/auto-mods.js](../web/auto-mods.js) · [web/auto-render.js](../web/auto-render.js) | 仅列出并演示 Standard 难度，按需读取皮肤和音效，按音频时钟调度击打 |
| [backend/ratings.py](../backend/ratings.py) · [web/auto-hud.js](../web/auto-hud.js) | 读取本地星级与计算缺失记录，绘制 Auto 计分、连击、准确率和血条 |
| [web/motion.js](../web/motion.js) · [web/style.css](../web/style.css) | 导航、可见歌曲行、歌单调序、控件和弹窗过渡。遵循系统减少动态效果设置，与歌曲滚动和 MV 时间轴分别处理 |
| [web/sr/](../web/sr/) · [tools/train_sr.py](../tools/train_sr.py) | WebGL 2 超分、两套随附权重和可选的离线训练工具 |
| [tests/](../tests/) | Python 后端测试、Node.js 前端测试及独立诊断脚本 |

## 维护时需要了解的行为

**独立 MV**　进入时保存原歌曲、时间和暂停状态，临时版本只在 MV 内生效。退出时按 mvReturn 恢复原曲或提交当前版本。

**Cinema 模式**　歌曲队列由 player.js 的 step 控制。独立 MV 通过 MV.visible() 接管切歌。Cinema 模式调用 MV.background() 复用画面，MV.visible() 仍返回 false。进入和退出时不替换音源。切歌、快速重新进入和切回独立 MV 时需要取消旧画面和延迟清理任务。

**启动与刷新**　主入口先调用 library.ensure_index，再启动本机服务。首次运行、索引缺失、索引版本或目录不匹配时执行完整扫描。常规启动检查索引中的音频路径，包括被隐藏的重复副本。发现缺失时自动重扫，仍然存在的相同副本通过 formerCopies 接收旧 ID 的收藏和歌单引用。写入索引前再次检查路径，扫描期间文件消失时重试一次，重试失败则保留上次索引。每条音频记录的 hasStandard 标记控制 Auto 入口，后端列举难度和播放时也会检查谱面模式。直接打开 HTML 不会启动后台服务。设置中的重新扫描、目录更改和两处导入按钮共用一个任务，避免同一服务重复写索引。

**版本与安装状态**　曲库按音频路径保留记录，通过 versionOf 关联同曲版本。列表合并展示，详情选择实际音频。安装状态优先读取 BeatmapSetID，缺失时回退到目录开头的数字。刷新后需同步谱面浏览的安装状态。正在播放的音频仍存在时，尽量保持原版本和进度。

**官网和导入**　官网入口只负责浏览和跳转。匿名访问支持上架列表与谱面集详情，关键词查询使用 OAuth public 权限。真实授权依赖用户自己的应用凭据。自动化测试模拟令牌响应。导入从用户选定的本地目录读取文件，校验后在临时目录处理，完成后再将新谱面集放入 Songs。已安装目录保持不变。仅在曲库成功更新并收录新目录后删除对应源包，删除前重新核对文件标识、大小和修改时间。「保留源文件」选项通过 scan-keep 指令跳过清理。

**视频与超分**　音频是播放时钟。原生视频或解码帧位于 Storyboard 下层，超分仅作用于视频。WebGL 着色器和训练脚本需保持权重排列、相位顺序与亮度重建公式一致。修改后请同步检查 WebGL 像素测试和抽样对比脚本。测试的画质指标不能替代实际显卡上的帧率测试。

兼容视频通道使用 ffprobe 读取源帧率，前后端按同一帧率换算音频时间和帧号，最高 60 帧/秒。探测失败或使用稀疏时间戳 AVI 解码器时回退到 30 帧/秒。Auto 和故事板按窗口刷新节奏更新，静止画面复用上一帧。验证性能时应分别记录窗口刷新、画布重绘和视频实际出帧次数。

## 本机数据

- 歌单以名称和有序歌曲 ID 数组存入 localStorage 的 `playlists`。首次导入收藏夹时生成 `.cache/collection-map.json`，更换谱面目录或重建曲库后会重新匹配。即使某个谱面集没有可播放的歌曲，也要检查其中的谱面以解释未匹配原因。
- .cache/paths.json 保存自定义目录，library.js 和 durations.json 保存曲库与时长，mv/ 保存压缩的 Storyboard 指令。
- .cache/thumbs/ 保存歌曲栏专用的 JPEG 缩略图。后台按原图地址、大小和修改时间复用缓存，先处理可见行，再预加载其余图片。详情和全屏背景仍用原图。
- .cache/decoder.js 包含运行期连接信息。不要将 .cache、OAuth 凭据、个人媒体或测试用谱面提交到仓库。
- 本机服务只监听 127.0.0.1。关闭页面后服务会等待约两分钟，并让进行中的导入或扫描结束。
- Android 服务默认关闭。桌面管理请求通过本机 WebSocket 转发。登录自启按安装路径在当前用户的 Run 键下登记，启动器用 --mobile-service 启动独立进程。后台进程使用目录锁防止重复启动，管理端口仅绑定回环地址并验证临时令牌。启用时绑定用户指定的 IPv4，生成曲库快照，提供音频分段读取、画面和 Standard 演示数据。证书私钥和授权摘要保存在 `.cache/mobile/`，请勿分享、提交或打包。手机通过证书指纹识别电脑。测试用 `python -B -m unittest tests.test_mobile`，只在回环地址和临时目录操作。

## 构建 Windows x64 桌面版

在 Windows x64 上使用带 tkinter 的 Python 3.12、.NET Framework 4.8、WebView2 运行时以及 PATH 中的 FFmpeg 和 FFprobe。构建脚本从 pywebview 取用 WebView2 的托管程序集和 x64 加载器，宿主直接使用 WinForms。

```powershell
python -m venv .venv-desktop
.\.venv-desktop\Scripts\python.exe -m pip install -r requirements.txt pyinstaller==6.22.3 pywebview==6.2.1
.\.venv-desktop\Scripts\python.exe desktop/build.py --zip
```

在 `dist/osu-player` 中运行 `osu! player.exe`。可加 `--check` 对已有曲库进行隐藏窗口自检，结果写入该目录的 `.cache/check.json`。桌面窗口直接从 EXE 读取界面资源，服务通过标准输出报告本次连接地址，关闭窗口后结束服务。仅修改前端或窗口代码时可用 `--ui-only` 复用已构建的服务。完整包输出为 `dist/osu-player-full-win-x64.zip`。ZIP 不打包个人缓存。

桌面版通过 `desktop/Player.manifest` 启用 PerMonitorV2。窗口初始尺寸按系统 DPI 换算，WebView2 自行处理页面缩放。自检中的 `viewport` 为 CSS 像素，乘以 `dpr` 后应与 `clientPixels` 相差不超过一个像素。在 4K、150% 缩放的主屏上，预期为 144 DPI、1.5 倍像素比。Storyboard 按显示区域的物理像素绘制，保留 16∶9 比例，分辨率范围为 720p 至 4K。

首次建库由 [Startup.cs](../desktop/Startup.cs) 显示原生检查页。精简版调用 `python -B -X utf8 engine.pyz --diagnose`，返回码 0 表示通过，1 表示缺少必要依赖，2 表示可选组件有警告。服务启动时通过标准输出传递 PROGRESS 阶段、完成数和总数。无索引时运行 `--check` 可在 .cache 查看 dependencies.txt 和 startup-check.log。

## 精简版

Release 使用 `python -B desktop/build.py --lite --zip`。程序仍从 `dist/osu-player/osu! player.exe` 启动。压缩包为 `dist/osu-player-win-x64.zip`，只含 EXE、三个 WebView2 接口 DLL 和压缩的 Python 后端 `engine.pyz`。桌面界面和曲库服务均已打包，修改后端或界面后，先在原目录停止后台服务并退出桌面播放器，再执行同一构建命令。

运行时需要系统 .NET Framework 4.8、WebView2 运行时和 PATH 上的 `python.exe`（3.11 或更高版本，带 tkinter）、`ffmpeg.exe`、`ffprobe.exe`。用该 Python 执行 `python -m pip install -r requirements.txt` 安装后端依赖。全新构建时另需 `pywebview==6.2.1` 提供三个 DLL，已有输出目录可复用它们。精简版不需要 PyInstaller。

更新时保留 `.cache`，其中有目录设置、用户配置和可再生成的曲库缓存。切换构建类型时，完整便携版和精简版共用输出目录，构建脚本不会主动删除旧运行库。精简版验证通过后，可移除旧版的 `runtime`。完整便携版构建命令仍按上节执行。

## 开发与测试

窗口动画回归时，依次检查普通窗口、最大化、全屏、退出全屏和还原，再从普通窗口直接往返全屏。桌面宿主在切换边框期间暂停停靠布局，前端只在视口尺寸变化时触发过渡。检查歌曲栏复用已有行、预选位置保持稳定，开启系统减少动态效果时不播放缩放动画。

在项目根目录执行。测试使用本机曲库，需要先生成索引。JavaScript 测试使用 Node.js 22，播放控制与绘制测试使用模拟的浏览器接口。部分用例依赖特定本地谱面。

```powershell
python -B -m unittest discover -s tests -v
node --test "tests/test-*.cjs"
```

运行 `python -m tests.compare_sr` 可在本地 MV 抽样帧上对比两档超分。测试将亮度降采样后重建，与原始帧比较并输出平均 PSNR，不保存视频帧。运行 `python tests/check_webgl.py` 可使用 Edge 对合成图案做逐像素验证。若要用合成样本重新训练高质量模型，安装 PyTorch 后运行 `python tools/train_sr.py --hq`。

如需逐个检查曲库内 AVI、FLV 和 M4V 的首帧解码，可另行运行 `python -m tests.test_video_bridge`。测试会读取本地视频，不写出转换文件。

普通播放速度与音高由 web/speed.js 保存。Auto 使用 setAuto 临时接管音频，包括元数据重新加载时的速度应用，退出时传入 null。Mod 星级请求通过 modStars 批量提交实际四维、镜像方向、HD、FL 和时钟倍率。backend/ratings.py 按谱面校验和及参数缓存，不再对已调整的四维重复套用 HR、EZ。

### lazer 数据源

[backend/lazer.py](../backend/lazer.py) 使用游戏安装目录中的 Realm 和 CoreCLR，在短生命周期子进程中只读打开 client.realm 的临时副本。参考 [ppy 文件存储说明](https://github.com/ppy/osu/wiki/User-file-storage)。目录选择仅用于读取数据，不从所选目录加载动态库。首次建库自动检测目录，也可以在设置中手动更改。

索引通过 library.js 统一替换。找不到 lazer 目录时不加载 Realm。链接目录的 .links 记录文件标识，以便移除过期链接。测试使用隔离的谱面目录、数据库副本和缓存，不在日常播放器中切换此选项。
