# osu!player

osu!player 是一款 Windows 桌面音乐播放器，自动识别本机的 [osu!stable 和 osu!lazer 曲库](docs/guide.md#本地目录)。你可以按歌曲浏览谱面、导入收藏夹、观看 MV，或用自己的皮肤观看 Standard 谱面的自动演示。本地听歌无需启动游戏、登录或联网。

**[下载 v1.1.4 · Windows x64](https://github.com/czy430/osuplayer/releases/download/v1.1.4/osu-player-win-x64.zip)** · [更新说明](docs/releases/v1.1.4.md) · [使用指南](docs/guide.md) · [开发与构建](docs/development.md)

## 选择播放方式

想用手机听电脑里的歌曲？安装 [Android v0.3.2](https://github.com/czy430/osuplayerapp/releases/tag/v0.3.2)，在桌面端打开「设置 → 手机」，按[配对指南](docs/guide.md#手机服务模式)连接。两端可以同时播放不同歌曲。

| 想做什么 | 入口 | 播放行为 |
| --- | --- | --- |
| 听歌、管理歌单 | 主界面 | 单击查看详情，双击播放。停止浏览 5 秒后回到当前歌曲 |
| 隐藏控件、欣赏背景 | **I** 进入 Cinema | 保留当前进度和播放队列，可优先显示 MV |
| 从头看一部 MV | 歌曲详情的 MV 按钮 | 暂停原歌曲，退出时按设置恢复原歌曲或保留当前进度 |
| 观看谱面自动演示 | **A** 进入 Auto | 选择 Standard 难度后从头演示，退出时保留播放进度 |

**升级至 v1.1.4**　先退出播放器，保留原目录中的 `.cache`，再替换压缩包内的五个程序文件。从 v1.0.0 升级时会重新扫描曲库，以识别各音频版本可用的 Standard 难度。已有用户可补装 `rosu-pp-py==4.0.2`，用于离线计算星级。

## 第一次运行

下载 `osu-player-win-x64.zip` 并完整解压到有写入权限的目录。压缩包包含 `osu! player.exe`、三个 WebView2 DLL 和 `engine.pyz`。请把这五个文件放在一起。播放器复用系统运行库，歌曲和谱面由你自己提供。

### 准备运行环境

| 组件 | 用途与要求 |
| --- | --- |
| Windows x64、.NET Framework 4.8 | 运行桌面窗口。若 EXE 无法打开，先检查系统是否已安装 .NET Framework 4.8。 |
| [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) | 显示播放器界面。随包 DLL 仍需要系统安装 WebView2 运行时。 |
| [Python 3.11 或更高版本](https://www.python.org/downloads/windows/) | 使用带 Tcl/Tk 的 Windows 安装包，将 `python.exe` 加入 PATH。 |
| [FFmpeg 和 FFprobe](https://ffmpeg.org/download.html) | 用于媒体处理和读取时长。将包含两个 EXE 的目录加入 PATH。 |
| aiohttp、opencv-python | 本机服务、联网查询及媒体处理。版本要求见下方命令。 |
| rosu-pp-py 4.0.2 | 计算 Mod 星级时必需，也可离线补算缺少数据库记录的原始星级。 |
| cryptography 43 或更高版本 | 手机服务用于创建配对证书。 |
| pywin32 | 可选，用于在 Windows 凭据管理器中保存官网授权信息。 |

在 PowerShell 中安装 Python 依赖。请使用播放器能从 PATH 找到的同一个 Python。

```powershell
python -m pip install "aiohttp>=3.10,<4" "opencv-python>=4.10,<5" "pywin32>=306" "rosu-pp-py==4.0.2" "cryptography>=43"
```

### 建立曲库，播放第一首歌

1. 双击 **osu! player.exe**。首次建库会显示依赖检查结果。缺少组件时按提示安装并重新检查，改动 PATH 后请重启播放器。
2. 程序自动查找曲库。需要手动指定时，可选择 stable 的 **Songs** 文件夹或包含 **client.realm** 和 **files** 的 lazer 数据目录。
3. 等待扫描、整理版本和读取时长。各阶段分别统计文件夹或音频记录，同曲合并后列表数量可能更少。下次启动会复用索引。
4. 按 **/** 输入歌名、歌手、来源、难度或标签，按 **Esc** 保留筛选结果，单击歌曲预览详情，双击播放。也可以按 **F2** 随机挑选，按 **Enter** 确认。

## 听歌与管理曲库

- **选歌与版本**　只收录谱面指定的主音频，排除打击音效。同曲合并展示，详情可切换原始音频版本和难度背景。支持按歌名、歌手、罗马音、BPM 和时长排序。在设置中勾选「以原歌曲显示歌曲信息」显示原名，取消后显示罗马音。
- **浏览与预选**　右侧歌曲栏按需显示缩略图，后台预加载其余图片。滚轮浏览或键盘预选期间音乐继续播放。停止操作 5 秒后列表平滑回中，手动切歌会结束预选。系统启用减少动态效果时会简化过渡。
- **播放与变速**　支持循环、随机、进度跳转和音量调整。可选 DT、NC、HT、DC，或在 0.5× 至 2× 间调整速度。可保持原调，也可用半音滑块联动速度，BPM 随之更新。 与 Auto 的速度和音高设置相互独立。
- **收藏与歌单**　用红心收藏，或右键歌曲加入一个或多个歌单。支持新建、改名、调整顺序和删除。打开歌单不会打断当前播放，点击「播放全部」从第一首开始。删除歌单不影响音频文件。
- **导入游戏收藏夹**　在「歌单」中点击「导入 osu! 收藏夹」，选择或自动查找 `collection.db`，预览后导入。按谱面 MD5 匹配，同曲多个难度只保留首次出现的位置。未匹配项可展开查看原因。导入结果是本地副本，后续编辑不会写回游戏。[查看匹配规则](docs/guide.md#导入-osustable-收藏夹)

## 画面与 MV

**Cinema 模式**保留播放进度、暂停状态和歌曲队列。按 **I** 隐藏控件，默认显示背景。在设置中开启「Cinema 模式优先播放 MV」后，当前版本有 MV 时播放对应画面，否则仍显示背景。

**独立 MV** 从头播放，进入时暂停原歌曲。默认退出后恢复原歌曲的版本、进度和播放状态。也可在「设置 → 退出 MV 时」选择保留最后观看的歌曲和进度。MV 实时渲染视频和 Storyboard，跟随音频时钟暂停和跳转。上一部和下一部会跳过纯音频歌曲。单击画面暂停或继续，双击切换全屏。部分依赖游戏判定的演出可能与游戏内不同。

支持高 DPI 桌面显示。视频超分默认关闭，支持自动、普通 2× 和高质量 2×，需要 WebGL 2。模型随程序提供，正常播放无需 PyTorch。遇到卡顿可降低档位或关闭超分。

## Auto 自动演示

Auto 仅支持 osu!standard。按 **A** 或点击歌曲详情中的 **Auto**，选择当前音频版本对应的 Standard 难度。没有 Standard 难度时隐藏按钮并停用快捷键，歌曲仍可正常播放。

选择难度和 Mod 后点击 **开始演示**，也可以双击难度直接开始。支持 Hard Rock、Easy、Hidden、Flashlight、Mirror、Double Time 和 Half Time。HR / EZ 可调整 CS、AR、HP、OD，DT / HT 可调整速度和是否随速变调。

选取 Mod 后，列表按当前组合、四维和速度重新计算星级并排序，悬停可查看原星级。Mod 星级需要本地安装 rosu-pp-py。

原始星级优先读取 osu!.db，缺失时使用本地计算，最后才查询官网。列表按星级升序排列，悬停可查看来源。分数、连击、准确率和血条跟随所选皮肤。按 Shift + Tab 切换 HUD，空格跳过前奏或暂停，左右方向键跳转，Alt + ↑ / ↓ 调节击打音量，Esc 返回。演示不写入成绩。

在「设置 → Auto」中可跟随 osu!stable 当前皮肤或选择本地皮肤文件夹。可忽略谱面自带的皮肤、固定光标，并分别选择物件配色与音效来源。音乐和音效音量分别乘以主音量。故事板和背景视频可单独开启。详见[自动演示说明](docs/guide.md#auto-自动演示)。

## 浏览与导入谱面

「谱面浏览」可查看近期上架谱面，按谱面集 ID 或官网链接查询详情，查看安装状态并播放本地版本。关键词搜索需[配置 osu! OAuth](docs/guide.md#保存官网连接)。联网查询会向 osu! 官网请求数据和封面。需要下载时可从详情进入官网。

**希望保留下载的 `.osz`？请在导入前打开「设置 → 曲库 → 保留源文件」。** 默认情况下，本次新安装且已成功收录的源包会被删除。重复、失败、处理中发生变化或索引更新失败的包会保留。

在设置中指定下载目录，再从「设置」或「谱面浏览」点击「检测并导入」。每次只检查下载目录顶层一次，两个入口共享保留选项。导入会在 Songs 中创建新目录，跳过已安装的谱面集，不修改 `osu!.db`。启动时会检查已收录的音频路径，发现失效路径会自动重扫。手动添加歌曲或修改谱面后，请在设置中重新扫描。

## 常用快捷键

| 按键 | 操作 |
| --- | --- |
| /、Esc | 聚焦搜索框、退出输入并保留筛选 |
| ↑ / ↓ | 上下预选，支持首尾循环 |
| F2、Shift + F2 | 从当前列表随机预选、回看随机历史 |
| Enter 或空格 | 确认预选。没有预选时，空格切换播放和暂停 |
| ← / → | 后退或前进 5 秒 |
| Ctrl + ← / → | 上一首或下一首，在独立 MV 中切换影片 |
| Ctrl + ↑ / ↓ | 音量增减 5 个百分点 |
| A、Alt + ↑ / ↓ | 选择 Auto 难度、调节击打音效音量 |
| I | 进入或退出 Cinema 模式 |
| F11、F | 切换整个播放器全屏、切换 MV 全屏 |
| Shift + Tab | 在 Auto 中显示或隐藏 HUD |
| Esc | 按当前界面退出 Auto、Cinema、全屏或从 MV 返回曲库 |

## 数据、更新与排查

- **升级前**退出程序，备份并保留 EXE 旁的 `.cache`，再一起替换五个程序文件。该目录包含曲库索引、路径、缩略图和 WebView2 用户数据。直接删除可能丢失歌单、红心和偏好。浏览器开发版和桌面版分别保存这些数据。
- **启动失败**时，确认已完整解压并且目录可写。在 EXE 所在目录执行 `python -B -X utf8 engine.pyz --diagnose` 检查 Python 组件，另用 `ffmpeg -version` 和 `ffprobe -version` 检查 PATH。服务日志位于 `.cache/engine.log`。
- **歌曲缺失或画面异常**时，先查看[故障排查](docs/guide.md#故障排查)。不要将个人曲库、缓存或 OAuth 密钥提交到仓库。

## 从源码运行和构建

在上述 Windows 环境中打开项目根目录，执行以下命令构建与 Release 同类型的压缩包。

```powershell
python -m pip install -r requirements.txt pywebview==6.2.1
python -B desktop/build.py --lite --zip
```

程序输出到 `dist/osu-player/`，压缩包为 `dist/osu-player-win-x64.zip`。pywebview 仅用于提供构建所需的 DLL。修改界面或后端后需要重新打包。

调试界面时可双击 [osu-player.cmd](osu-player.cmd) 或运行 `python -m backend.video_bridge`，由本机服务打开浏览器。[index.html](index.html) 同时是桌面编译使用的模板，单独打开它无法启动后端。随包携带 Python 和 FFmpeg 的完整构建、项目结构及回归测试见[开发与维护](docs/development.md)。
