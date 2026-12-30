# osu!player · Windows

把 osu!stable 和 osu!lazer 里的歌曲整理成一个本地音乐库。你可以按歌曲挑选谱面版本、把游戏收藏夹导成歌单，也可以全屏看视频、故事板和 Standard 谱面自动演示。听本地音乐无需登录或打开游戏。

**[下载 Windows x64 v1.1.5](https://github.com/czy430/osuplayer/releases/download/v1.1.5/osu-player-win-x64.zip)** · [本版更新](docs/releases/v1.1.5.md) · [使用指南](docs/guide.md) · [Android 客户端](https://github.com/czy430/osuplayerapp)

## 第一次运行

1. 在 Windows x64 上准备 .NET Framework 4.8、[WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/)、[Python 3.11 或更高版本](https://www.python.org/downloads/windows/)（含 Tcl/Tk）和 [FFmpeg](https://ffmpeg.org/download.html)。确保命令行能找到 `python`、`ffmpeg` 和 `ffprobe`。
2. 在 PowerShell 安装精简版依赖。使用与播放器相同的 Python 环境。

   ```powershell
   python -m pip install "aiohttp>=3.10,<4" "opencv-python>=4.10,<5" "pywin32>=306" "rosu-pp-py==4.0.2" "cryptography>=43"
   ```

3. 将压缩包完整解压到可写目录。让 `osu! player.exe`、`engine.pyz` 和三个 DLL 保持在一起。双击 EXE，按启动检查提示完成建库。
4. 如果未自动找到游戏，选择 stable 的 `Songs`，或包含 `client.realm` 和 `files` 的 lazer 数据目录。安装包不含歌曲。
5. 按 **/** 搜索，单击查看歌曲信息，双击播放。浏览停止 5 秒后列表会回到正在播放的歌曲。

## 选择播放方式

| 想做什么 | 操作 |
| --- | --- |
| 整理常听歌曲 | 点红心收藏，右键加入歌单。在歌单面板导入 stable 的 [collection.db](docs/guide.md#导入-osustable-收藏夹) |
| 切换音乐版本 | 在歌曲详情中选择同曲的不同音频和难度背景。支持按歌名、歌手、BPM 或时长排序 |
| 调整速度与音高 | 使用 DT、NC、HT、DC 或 0.5×～2× 自定义速度。普通播放的设置与 Auto 分开 |
| 看背景、视频和故事板 | **I** 进入 Cinema 并保持当前进度。详情里的 MV 按钮从头播放，退出行为可配置 |
| 看 Standard 自动演示 | **A** 进入 Auto，选择难度和 Mod。可使用自己的皮肤，查看[演示与跳转](docs/guide.md#演示与跳转) |

更多功能见[曲库与播放](docs/guide.md#曲库与播放)、[谱面浏览](docs/guide.md#谱面浏览)、[视频超分辨率](docs/guide.md#视频超分辨率)和[快捷键](docs/guide.md#快捷键)。

## 让手机独立访问曲库

1. 安装 [Android v0.3.5](https://github.com/czy430/osuplayerapp/releases/tag/v0.3.5)。让两端连接同一个可信局域网或 VPN。
2. 在 **设置 → 手机** 选择电脑的 IPv4。默认端口为 `17832`。只想临时使用可点「开启服务」，退出播放器时服务会停止。
3. 希望关闭桌面窗口后继续听歌，勾选 **登录 Windows 后自动启动**。服务会立即独立运行，以后在当前用户登录时启动。电脑需要保持开机、联网且不休眠。
4. 首次在手机输入地址和 16 位证书指纹，在电脑核对 8 位设备编号后允许。不要将服务直接暴露到公网。详见[配对与授权](docs/guide.md#手机服务模式)。

两端独立控制播放。后台服务读取桌面最近一次扫描的曲库，自动加载更新的索引和电脑歌单。手机可以读取电脑歌单，手机本地歌单不回写电脑。网络较晚就绪时服务每 5 秒重试。

## 更新与故障排查

- **更新或移动目录前**，若已启用自启，先在原播放器中点「停止并取消自启」。退出程序，备份并保留同目录的 `.cache`，替换五个程序文件，再按需启用自启。保留原目录有助于沿用 WebView2 的歌单、收藏和设置。
- **无法启动**，在 EXE 目录运行 `python -B -X utf8 engine.pyz --diagnose`，并检查 `.cache/engine.log`。更多问题见[故障排查](docs/guide.md#故障排查)。
- **请勿分享个人缓存**。`.cache` 含本地路径、授权记录、手机服务证书私钥和用户数据。

## 开发与构建

桌面外壳在 [desktop/](desktop/)，曲库、手机服务和媒体处理在 [backend/](backend/)，播放界面在 [web/](web/)。安装依赖后可用 [osu-player.cmd](osu-player.cmd) 启动浏览器开发版。构建前先停止输出目录中正在运行的播放器和手机服务。

```powershell
python -m pip install -r requirements.txt pywebview==6.2.1
python -B desktop/build.py --lite --zip
```

生成 `dist/osu-player-win-x64.zip`。完整便携版构建、测试环境和目录结构见[开发与维护](docs/development.md)。
