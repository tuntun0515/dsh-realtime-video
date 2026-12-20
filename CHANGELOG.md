# Changelog

## 0.2.0 — 2026-12-20
- `open` now accepts optional `start` (seconds) and plays from that offset at native pace (`ffmpeg -ss` + `-re`), so long courses can be reviewed from a chapter/timestamp without watching the whole prefix.
- `status`/`next` report video_position_seconds including the start offset.

## 0.1.0 — 2026-12-20
- 新建独立公开仓库与 DSH 插件。
- `video_watch`：open/next/status/close；ffmpeg -re 原生速度，next 真实等待指定秒数并生成刚看区间的 3x3 contact sheet。
- 无预扫描、无帧数报告替代观看；返回 contact_sheet_path 供 read_image 使用。
