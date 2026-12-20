# dsh-realtime-video

DSH 插件：**按原生速度看视频**，不是先扫完视频再报“看了 N 帧”。

`video_watch`：
- `open`：启动 `ffmpeg -re`，视频按原始播放速度解码，每秒写一张 JPEG；可选 `start`（秒）从指定时间点开始看，适合长课按章节复习，无需等前面的内容。
- `next({seconds})`：真实等待 N 秒（默认 6，最多 30），返回这段时间**按顺序**的 3x3 contact sheet + 当前帧路径。没有预读；模型看到的就是刚看过的片段。
- `status` / `close`：查看/关闭会话。

contact sheet 用 `read_image` 看；画面里的字以小图为准，别凭低分辨率图猜字。插件不宣称能替代整段音频转写；音频另行用 ASR。

## 设计边界
- 无预扫描、无跳跃补帧：next 只取“已经按真实时间播过去”的帧。
- 不自动发布、不联网；只读本地视频。
- 视频路径必须是本地存在的文件；ffmpeg/ffprobe 必须可用。

## 安装
- 独立仓库：`https://github.com/tuntun0515/dsh-realtime-video`（公开，含 CHANGELOG）。
- DSH 侧用 `plugin_manager install_bundle` 指向本目录，或 Plugins → Add plugin。

## 配置
`cordis.patch.yml`：`ffmpeg`、`ffprobe`、`workDir`、`defaultSeconds`、`maxSeconds`。

## 更新记录
见 [CHANGELOG.md](./CHANGELOG.md)。
