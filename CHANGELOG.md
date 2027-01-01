# Changelog

## 0.22.1 — 2027-01-01
- 修插件发布成 Git 依赖后 `asr.py` 丢失：把 `asr.py` 加进 `files`，默认 `asrScript` 改为按包根目录解析（不再写死 `E:\\快点阅读\\插件\\dsh-realtime-video\\asr.py`）。

## 0.22.0 — 2026-12-23
- 修网络视频 `recording_path` 仍指向 URL：非直播下载后应指向本地 `source.mp4`，否则 transcribe/evidence 读不到。

## 0.21.0 — 2026-12-23
- 修网络视频 open 被 `missing_file` 拒绝：非直播网络 URL 允许走 yt-dlp 下载，不再要求本地已存在。

## 0.20.0 — 2026-12-23
- 新增 `study_brief`：把 transcript + evidence + 覆盖/警告汇总成 study-brief.md（先音频全文，再画面互证清单，不编学习结论）。

## 0.19.0 — 2026-12-23
- 修正重复文本误判：不再自动 `suspected_hallucination=true`；改为 `repeated_text_flag` + warning（需复核），因为歌词/口号会合法重复。

## 0.18.0 — 2026-12-23
- 修 transcribe 返回 coverage=0：asr.py stdout 未输出 coverage/warnings，插件只读了 stdout。
- asr.py 现在输出 coverage/covered_seconds/partial/warnings/repeated_texts；coverage clamp≤1（末段略超时不>100%）。

## 0.17.0 — 2026-12-23
- 长直播转写 0 字时补 warning：可能无清晰人声/声音太小/静音/ASR失败，不能当“读完”。

## 0.16.0 — 2026-12-23
- transcribe 对长音频（≥120s）且覆盖<90% 时强制 `partial=true` 并补 warning；覆盖长直播 99.8% 的案例已实测。

## 0.15.0 — 2026-12-23
- transcribe 返回字段全部显式 Number/String 化，修“invalid output: not lossless JSON”。
- ASR helper 增加静音检测；直播音频全静音时明确报错。

## 0.14.0 — 2026-12-23
- ASR 先验静音：录音 rms/peak 为 0 时直接报 `audio track is silent`，不把空转写当“读完”。
- transcribe 返回的 segments 只保留 {start,end,text}，避免非 JSON 安全字段导致工具输出无效。

## 0.13.0 — 2026-12-23
- 直播 viewer 也加 `-re` 原生限速；修复 previous 2s next 却写入1811帧（缓冲被快放）的问题。

## 0.12.0 — 2026-12-22
- 插件加载时清理命令行包含本 workDir 的孤儿 ffmpeg（Windows CIM），防止重载后直播录制继续写盘。

## 0.11.0 — 2026-12-22
- 直播录制加 `maxRecordSeconds`（默认1200秒）上限，防止孤儿进程/长时间直播把磁盘写爆。

## 0.10.0 — 2026-12-22
- `live.bilibili.com` 页面按直播处理：先 yt-dlp -g 解析真实流，再录制/取帧。

## 0.9.0 — 2026-12-22
- 新增 `keyframes`：ffmpeg scene 阈值只留变化帧，返回图片与 pts 时间。
- 新增 `evidence`：汇总 transcript/probe/audio_probe/overview/keyframes 成 evidence.json。

## 0.8.0 — 2026-12-22
- 新增 `probe`（vw.py 全片时间轴/切点/运动/静音）、`seq`（按时间点动作链）、`audio_probe`（先判有没有人声）。
- 复用本机 video-watch-plus skill，不重装冲突插件。

## 0.7.0 — 2026-12-22
- `open` 支持网络视频：普通 http(s) 页面/直链用 yt-dlp 下载到 local source.mp4，再观看；直播仍走录制。
- 返回 source_url/downloaded；下载失败明确报错。

## 0.6.0 — 2026-12-22
- ASR 返回 coverage/partial/repeated_texts/warnings：覆盖<90% 或重复句≥3 次时明确警告。
- 依据 Obsidian 第二大脑视频的三个坑：长播客只读一部分、纯音乐幻觉、转写≠读完。

## 0.5.0 — 2026-12-22
- 新增 `overview`：调用 video-watch-plus 的 `vw.py grid`，生成关键帧总览图（frames/cols）。
- 配置 `vwPython`/`vwScript`，默认指向本机已就绪的 skill。

## 0.4.0 — 2026-12-22
- `open` 支持直播 URL（http/https/.m3u8/rtmp）；直播自动后台录制 `recording.ts`。
- 新增 `transcribe`：本地 faster-whisper 先转音频到 txt/json，再结合画面。
- `status` 返回 recording_path/bytes/error/transcript_path；health 增加 python/asr 检查。
- 明确：录制/ASR 降低遗漏，但不保证零遗漏；ASR 有错字。

## 0.3.0 — 2026-12-22
- 新增 `list`（活跃会话）、`close_all`（清理全部会话）、`health`（ffmpeg/ffprobe 检查）。
- 不预扫描、不改变按真实时间观看的语义。

## 2026-12-22 — 维护记录
- 视频观看会话接口核对；本次无代码变更。



## 0.2.0 — 2026-12-20
- `open` now accepts optional `start` (seconds) and plays from that offset at native pace (`ffmpeg -ss` + `-re`), so long courses can be reviewed from a chapter/timestamp without watching the whole prefix.
- `status`/`next` report video_position_seconds including the start offset.

## 0.1.0 — 2026-12-20
- 新建独立公开仓库与 DSH 插件。
- `video_watch`：open/next/status/close；ffmpeg -re 原生速度，next 真实等待指定秒数并生成刚看区间的 3x3 contact sheet。
- 无预扫描、无帧数报告替代观看；返回 contact_sheet_path 供 read_image 使用。
