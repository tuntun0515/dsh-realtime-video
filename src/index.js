/**
 * dsh-realtime-video — real-time video viewing sessions for DSH.
 *
 * ffmpeg is started with -re, so it decodes at the video's native pace and
 * writes 1 fps JPEGs. video_next({seconds}) actually waits that many seconds
 * and returns a 3x3 contact sheet of the interval just watched, plus the
 * current frame path. Nothing is pre-scanned ahead: the model sees the video
 * in viewing order, at human pace.
 */
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync, mkdirSync, readdirSync, copyFileSync, statSync, readFileSync, writeFileSync } from 'node:fs';
import { join, basename, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const name = 'dsh-realtime-video';
export const inject = ['tools'];
const execFileAsync = promisify(execFile);
// asr.py ships inside this package, so resolve it next to the package root
// instead of pointing at one machine's working copy.
const PKG_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const DEFAULTS = {
  enabled: true,
  ffmpeg: 'ffmpeg',
  ffprobe: 'ffprobe',
  workDir: 'E:\\快点阅读\\work\\realtime-video',
  defaultSeconds: 6,
  maxSeconds: 30,
  python: 'C:\\Users\\周怡璇\\AppData\\Local\\Programs\\Python\\Python314\\python.exe',
  asrScript: join(PKG_ROOT, 'asr.py'),
  asrModel: 'small',
  maxRecordSeconds: 1200,
  vwPython: 'C:\\Users\\周怡璇\\AppData\\Local\\Programs\\Python\\Python314\\python.exe',
  vwScript: 'C:\\Users\\周怡璇\\.dsh\\skills\\video-watch-plus\\vendor\\vw.py',
  audioProbeScript: 'C:\\Users\\周怡璇\\.dsh\\skills\\video-watch-plus\\scripts\\audio_probe.py',
};
const sessions = new Map();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function probeDuration(cfg, path) {
  try {
    const { stdout } = await execFileAsync(cfg.ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', path], { timeout: 15000, windowsHide: true });
    const n = Number(String(stdout).trim());
    return Number.isFinite(n) ? n : 0;
  } catch { return 0; }
}

function framesOf(dir) {
  return readdirSync(dir).filter((f) => /^frame-\d+\.jpg$/.test(f)).sort();
}

async function contactSheet(cfg, dir, files, tag) {
  if (!files.length) return null;
  const chosen = files.slice(-9);
  const tmp = join(dir, `_sheet_${tag}`);
  mkdirSync(tmp, { recursive: true });
  chosen.forEach((f, i) => copyFileSync(join(dir, f), join(tmp, `s-${String(i + 1).padStart(3, '0')}.jpg`)));
  const out = join(dir, `sheet-${tag}.png`);
  const vf = 'scale=320:180:force_original_aspect_ratio=decrease,pad=320:180:(ow-iw)/2:(oh-ih)/2,tile=3x3:padding=4:margin=4';
  await execFileAsync(cfg.ffmpeg, ['-y', '-hide_banner', '-loglevel', 'error', '-framerate', '1', '-i', join(tmp, 's-%03d.jpg'), '-vf', vf, '-frames:v', '1', out], { timeout: 30000, windowsHide: true });
  return out;
}

export function apply(ctx, rawConfig = {}) {
  const cfg = { ...DEFAULTS, ...(rawConfig || {}) };
  if (cfg.enabled === false) return;
  function makeStudyBrief(dirPath) {
    const dir = String(dirPath || '');
    const tpath = join(dir, 'transcript.json');
    if (!existsSync(tpath)) return { ok: false, state: 'missing_transcript', error: 'transcript.json not found in ' + dir };
    let t; try { t = JSON.parse(readFileSync(tpath, 'utf8')); } catch (e) { return { ok: false, state: 'bad_transcript', error: String(e?.message || e) }; }
    if (!t.ok) return { ok: false, state: 'transcript_not_ok', error: t.error || 'transcript not ok' };
    const segs = t.segments || [];
    const segMd = segs.slice(0, 500).map(s => `- [${Number(s.start).toFixed(2)}–${Number(s.end).toFixed(2)}] ${s.text}`).join('\n');
    const evPath = join(dir, 'evidence.json');
    const ev = existsSync(evPath) ? (() => { try { return JSON.parse(readFileSync(evPath, 'utf8')); } catch { return null; } })() : null;
    const artifacts = ev?.artifacts || {};
    const lines = [
      '# 直播/视频学习简报（自动汇总，不是知识结论）',
      '',
      `- 目录：${dir}`,
      `- 音频时长：${t.duration}s｜转写字数：${t.chars}｜覆盖：${t.coverage}｜partial：${!!t.partial}`,
      `- 警告：${(t.warnings || []).join('；') || '无'}`,
      '',
      '## 第一步：音频转写（先读全文，不要只看摘要）',
      t.txt_path ? `- 全文：${t.txt_path}` : '- 全文：未生成',
      segMd || '（无转写片段：可能是无人声/静音，不能当读完）',
      '',
      '## 第二步：画面互证（按需补看）',
      `- 总览：${artifacts.overview_dir || '未生成'}`,
      `- 关键帧：${artifacts.keyframes_dir || '未生成'}`,
      `- 时间轴：${artifacts.probe_timeline || '未生成'}`,
      `- 声学判型：${artifacts.audio_probe || '未生成'}`,
      '',
      '## 第三步：必须人工/AI 复核的项',
      '- ASR 有同音错字；关键数字/人名/术语要回看画面或重复听。',
      '- coverage<0.9 或 warnings 非空：不能称“整段读完”。',
      '- repeated_texts 只是提醒（歌词/口号也会重复），不是幻觉结论。',
      '- 本文件只汇总证据，不替你编学习结论。',
    ];
    const out = join(dir, 'study-brief.md');
    writeFileSync(out, lines.join('\n'), 'utf8');
    return { ok: true, state: 'study_brief', path: out, transcript_segments: segs.length, coverage: t.coverage, partial: !!t.partial, has_overview: !!artifacts.overview_dir, has_keyframes: !!artifacts.keyframes_dir, has_probe: !!artifacts.probe_timeline, has_audio_probe: !!artifacts.audio_probe };
  }
  // 插件重载/重启后，旧会话的 ffmpeg 可能成为孤儿；只清理命令行包含本工作目录的 ffmpeg。
  try {
    if (process.platform === 'win32') {
      const wd = String(cfg.workDir || '').replace(/'/g, "''");
      const script = `Get-CimInstance Win32_Process -Filter "Name='ffmpeg.exe'" | Where-Object { $_.CommandLine -like '*${wd}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;
      const p = spawn('powershell', ['-NoProfile', '-Command', script], { windowsHide: true, stdio: 'ignore' });
      p.on('error', () => {});
      p.unref();
    }
  } catch { /* never break plugin load */ }

  const schema = {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['open', 'next', 'status', 'close', 'list', 'close_all', 'health', 'transcribe', 'overview', 'probe', 'seq', 'audio_probe', 'keyframes', 'evidence', 'study_brief'] },
      path: { type: 'string', description: 'local video file OR live stream URL (http/https/.m3u8/rtmp), used by action=open' },
      session_id: { type: 'string', description: 'session returned by action=open; used by next/status/close' },
      seconds: { type: 'number', description: 'seconds to watch before returning; default 6, max 30' },
      start: { type: 'number', description: 'optional start offset in seconds, used by action=open (watch from this point in real time)' },
      frames: { type: 'number', description: 'overview only: keyframe count 4..36 (default 25)' },
      cols: { type: 'number', description: 'overview only: grid columns 2..8 (default 5)' },
      times: { type: 'string', description: 'seq only: comma-separated timestamps, e.g. "3.2,3.7,4.2"' },
      threshold: { type: 'number', description: 'keyframes only: scene-change threshold 0.1..0.9 (default 0.3)' },
      session_dir: { type: 'string', description: 'study_brief only: completed session directory containing transcript.json' },
    },
    required: ['action'],
    additionalProperties: false,
  };

  const tool = {
    name: 'video_watch',
    description: 'Open a local video OR live stream and watch it in real time: open starts native-pace decoding and (for live URLs) auto-records to a local file; next waits actual seconds and returns a 3x3 contact sheet of the just-watched interval plus current frame; transcribe extracts audio and runs local ASR into txt/json; overview uses video-watch-plus vw.py grid to build a keyframe overview; status/close/list/close_all manage sessions; health checks ffmpeg/ffprobe/python/asr. No pre-scan, no publishing.',
    parameters: schema,
    output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => [{ type: 'text', text: JSON.stringify(v).slice(0, 12000) }] },
    async execute(args = {}) {
      const action = String(args.action || '');
      if (action === 'health') {
        const check = async (bin) => {
          try {
            const { stdout } = await execFileAsync(bin, ['-version'], { timeout: 8000, windowsHide: true });
            return { ok: true, version: String(stdout || '').split('\n')[0].slice(0, 120) };
          } catch (e) {
            return { ok: false, error: String(e?.message || e).slice(0, 200) };
          }
        };
        return { ok: true, state: 'ok', action, ffmpeg: await check(cfg.ffmpeg), ffprobe: await check(cfg.ffprobe), pythonPath: cfg.python, pythonExists: existsSync(cfg.python), asrScript: cfg.asrScript, asrExists: existsSync(cfg.asrScript), workDir: cfg.workDir };
      }
      if (action === 'list') {
        return { ok: true, state: 'ok', action, sessions: [...sessions.values()].map(s => ({ session_id: s.id, file: s.file, ended: !!s.ended, video_position_seconds: Math.round(((s.startSec || 0) + (Date.now() - s.start) / 1000) * 10) / 10, frames_written: framesOf(s.dir).length, last_contact_sheet: s.lastSheet || null })) };
      }
      if (action === 'close_all') {
        const ids = [...sessions.keys()];
        for (const s of sessions.values()) { try { s.proc.kill('SIGTERM'); } catch {} try { s.recorder && s.recorder.kill('SIGTERM'); } catch {} }
        sessions.clear();
        return { ok: true, state: 'closed_all', action, closed: ids };
      }
      if (action === 'open') {
        const file = String(args.path || args.source || '').trim();
        const isUrl = /^https?:\/\//i.test(file) || /^rtmp/i.test(file);
        const isLive = /^rtmp/i.test(file) || /\.m3u8(\?|$)/i.test(file) || /live\.bilibili\.com/i.test(file);
        if (!file || (!isLive && !isUrl && !existsSync(file))) return { ok: false, state: 'missing_file', error: 'action=open requires an existing local file or a network URL' };
        const id = 'vw-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
        const dir = join(cfg.workDir, id);
        mkdirSync(dir, { recursive: true });
        let sourceFile = file;
        let downloaded = null;
        if (isUrl && !isLive) {
          try {
            const outTpl = join(dir, 'source.%(ext)s');
            await execFileAsync(cfg.python, ['-m', 'yt_dlp', '--no-playlist', '--referer', 'https://www.bilibili.com/', '-f', 'bv*[height<=720]+ba/b', '--merge-output-format', 'mp4', '-o', outTpl, file], { timeout: 20 * 60 * 1000, maxBuffer: 16 * 1024 * 1024, windowsHide: true });
            const candidate = join(dir, 'source.mp4');
            if (existsSync(candidate)) { sourceFile = candidate; downloaded = candidate; }
            else {
              const hit = readdirSync(dir).find(f => /^source\.(mp4|mkv|webm|mov)$/i.test(f));
              if (hit) { sourceFile = join(dir, hit); downloaded = sourceFile; }
            }
            if (!downloaded) throw new Error('yt-dlp finished but no source.* media found');
          } catch (e) {
            return { ok: false, state: 'download_error', error: String(e?.stderr || e?.stdout || e?.message || e).slice(0, 2500) };
          }
        }
        const fullDuration = isLive ? 0 : await probeDuration(cfg, sourceFile);
        const startSec = isLive ? 0 : Math.max(0, Math.min(Number(args.start) || 0, fullDuration || 0));
        const duration = Math.max(0, (fullDuration || 0) - startSec);
        const ssArgs = startSec > 0 ? ['-ss', String(startSec)] : [];
        const recPath = isLive ? join(dir, 'recording.ts') : file;
        let liveStream = file;
        if (isLive && !/^rtmp/i.test(file) && !/\.m3u8(\?|$)/i.test(file)) {
          try {
            const { stdout } = await execFileAsync(cfg.python, ['-m', 'yt_dlp', '--no-playlist', '-g', '-f', 'best', '--referer', 'https://live.bilibili.com/', file], { timeout: 60000, maxBuffer: 4 * 1024 * 1024, windowsHide: true });
            liveStream = String(stdout || '').split(/\s+/).find(x => /^https?:/i.test(x)) || '';
            if (!liveStream) throw new Error('yt-dlp returned no live stream URL');
          } catch (e) {
            return { ok: false, state: 'live_resolve_error', error: String(e?.stderr || e?.stdout || e?.message || e).slice(0, 2000) };
          }
        }
        let recorder = null;
        let recordErr = '';
        if (isLive) {
          recorder = spawn(cfg.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-i', liveStream, '-t', String(cfg.maxRecordSeconds || 1200), '-c', 'copy', '-f', 'mpegts', recPath], { windowsHide: true });
          recorder.stderr.on('data', (b) => { recordErr = (recordErr + String(b)).slice(-2000); });
        }
        const viewerArgs = ['-hide_banner', '-loglevel', 'error', ...ssArgs, '-re', ...(isLive ? ['-t', String(cfg.maxRecordSeconds || 1200)] : []), '-i', isLive ? liveStream : sourceFile, '-vf', 'fps=1', '-q:v', '3', '-threads', '1', join(dir, 'frame-%06d.jpg')];
        const proc = spawn(cfg.ffmpeg, viewerArgs, { windowsHide: true });
        proc.stderr.on('data', () => {});
        proc.on('exit', () => { const s = sessions.get(id); if (s) s.ended = true; });
        const recForSession = isLive ? recPath : (downloaded || sourceFile);
        sessions.set(id, { id, file: sourceFile, sourceUrl: isUrl ? file : null, live: isLive, dir, recordingPath: recForSession, recorder, recordErr, duration, start: Date.now(), startSec, proc, lastCount: 0, ended: false });
        return { ok: true, state: 'watching', session_id: id, file: sourceFile, source_url: isUrl ? file : null, downloaded: !!downloaded, live: isLive, start_seconds: startSec, duration_seconds: Math.round(duration * 10) / 10, recording_path: recForSession, max_record_seconds: cfg.maxRecordSeconds || 1200, auto_recorded: isLive, note: downloaded ? '网络视频已用 yt-dlp 下载到本地，再按原生速度观看；可 transcribe/overview。' : (isLive ? '直播已开始观看，并在后台录制到 recording_path；达到 max_record_seconds 自动停，可调用 transcribe。' : '本地视频按原生速度观看；文件本身就是录制源，可调用 transcribe。') };
      }
      const id = String(args.session_id || args.session || '').trim();
      const s = sessions.get(id);
      if (action === 'study_brief') return makeStudyBrief(args.session_dir || (s && s.dir));
      if (!s) return { ok: false, state: 'no_session', error: 'no active session; call action=open first' };
      if (action === 'status') {
        return { ok: true, state: s.ended ? 'ended' : 'watching', session_id: id, live: !!s.live, elapsed_seconds: Math.round((Date.now() - s.start) / 10) / 100, video_position_seconds: Math.round(((s.startSec || 0) + (Date.now() - s.start) / 1000) * 10) / 10, duration_seconds: s.live ? null : Math.round(s.duration * 10) / 10, frames_written: framesOf(s.dir).length, last_contact_sheet: s.lastSheet || null, recording_path: s.recordingPath || null, recording_bytes: s.recordingPath && existsSync(s.recordingPath) ? statSync(s.recordingPath).size : 0, recording_error: s.recordErr || null, transcript_path: s.transcriptPath || null };
      }
      if (action === 'close') {
        try { s.proc.kill('SIGTERM'); } catch {}
        try { s.recorder && s.recorder.kill('SIGTERM'); } catch {}
        sessions.delete(id);
        return { ok: true, state: 'closed', session_id: id, frames_written: framesOf(s.dir).length };
      }
      if (action === 'transcribe') {
        const media = s.recordingPath || s.file;
        if (!media || !existsSync(media)) return { ok: false, state: 'missing_recording', error: 'no recording file yet; live recording may still be starting' };
        if (!existsSync(cfg.asrScript)) return { ok: false, state: 'asr_missing', error: 'asr.py not found: ' + cfg.asrScript };
        const outJson = join(s.dir, 'transcript.json');
        try {
          const { stdout, stderr } = await execFileAsync(cfg.python, ['-X', 'utf8', cfg.asrScript, media, outJson, String(cfg.asrModel || 'small')], { timeout: 30 * 60 * 1000, maxBuffer: 16 * 1024 * 1024, windowsHide: true });
          let data = null; try { data = JSON.parse(String(stdout || '').trim()); } catch {}
          // 大段转写摘要里含 source 等非 JSON 安全的 NaN 时，清掉再返回。
          if (!data || !data.ok) return { ok: false, state: 'asr_error', error: (data && data.error) || String(stderr || stdout || '').slice(0, 2000) };
          s.transcriptPath = data.txt_path;
          const cov = Number(data.coverage) || 0;
          const durSec = Number(data.duration) || 0;
          const extraWarnings = [];
          if (durSec >= 120 && cov > 0 && cov < 0.9) extraWarnings.push(`转写覆盖 ${Math.round(cov * 100)}%（${Math.round((Number(data.covered_seconds) || 0))}/${Math.round(durSec)}s），不能当整段读完`);
          const allWarnings = [...(data.warnings || []).map(String), ...extraWarnings];
          const repeatedFlag = !!(data.repeated_text_flag ?? data.suspected_hallucination);
          if (durSec >= 120 && (Number(data.chars) || 0) === 0) allWarnings.push('转写 0 字：可能全场无清晰人声/声音太小，也可能是静音或 ASR 失败；不能当“读完了”。');
          return { ok: true, state: 'transcribed', session_id: id, live: !!s.live, media, model: data.model, duration_seconds: durSec, chars: Number(data.chars) || 0, coverage: cov, partial: !!data.partial || extraWarnings.length > 0, warnings: allWarnings, repeated_texts: (data.repeated_texts || []).map(String), repeated_text_flag: repeatedFlag, suspected_hallucination: false, segments: (data.segments || []).slice(0, 8).map(x => ({ start: Number(x.start) || 0, end: Number(x.end) || 0, text: String(x.text || '') })), segment_count: data.segments ? data.segments.length : 0, txt_path: data.txt_path, json_path: data.json_path, note: '先读 txt/json 全文，再用 next 的画面互证；coverage<0.9 或 warnings 非空时不能当整段读完；重复文本需复核，不直接判幻觉；ASR 有错字。' };
        } catch (e) {
          return { ok: false, state: 'asr_error', error: String(e?.stderr || e?.stdout || e?.message || e).slice(0, 2500) };
        }
      }
      if (action === 'overview') {
        const media = s.recordingPath || s.file;
        if (!media || !existsSync(media)) return { ok: false, state: 'missing_recording', error: 'no recording file yet' };
        if (!existsSync(cfg.vwScript)) return { ok: false, state: 'vw_missing', error: 'video-watch-plus vw.py not found: ' + cfg.vwScript };
        const outDir = join(s.dir, 'overview');
        mkdirSync(outDir, { recursive: true });
        const frames = Math.max(4, Math.min(36, Number(args.frames) || 25));
        const cols = Math.max(2, Math.min(8, Number(args.cols) || 5));
        try {
          const { stdout, stderr } = await execFileAsync(cfg.vwPython, [cfg.vwScript, 'grid', '--media', media, '--frames', String(frames), '--cols', String(cols), '--out', outDir], { timeout: 10 * 60 * 1000, maxBuffer: 8 * 1024 * 1024, windowsHide: true });
          const files = readdirSync(outDir).filter(f => /\.(png|jpg|jpeg)$/i.test(f)).map(f => join(outDir, f));
          return { ok: true, state: 'overview', session_id: id, media, frames, cols, out_dir: outDir, images: files, note: '先读总览图看结构，再用 next/seq 补细节；小字要裁切放大。', warning: String(stderr || '').slice(0, 1000) };
        } catch (e) {
          return { ok: false, state: 'vw_error', error: String(e?.stderr || e?.stdout || e?.message || e).slice(0, 2500) };
        }
      }
      if (action === 'probe') {
        const media = s.recordingPath || s.file;
        if (!media || !existsSync(media)) return { ok: false, state: 'missing_recording', error: 'no recording file yet' };
        const outDir = join(s.dir, 'probe');
        mkdirSync(outDir, { recursive: true });
        try {
          const { stdout, stderr } = await execFileAsync(cfg.vwPython, [cfg.vwScript, 'probe', media, '--out', outDir], { timeout: 10 * 60 * 1000, maxBuffer: 8 * 1024 * 1024, windowsHide: true });
          const files = readdirSync(outDir).map(f => join(outDir, f));
          return { ok: true, state: 'probed', session_id: id, media, out_dir: outDir, files, output: String(stdout || '').slice(0, 2000), warning: String(stderr || '').slice(0, 1000), note: '先看时间轴/切点，再按需 seq/read；时间只信 manifest。' };
        } catch (e) {
          return { ok: false, state: 'probe_error', error: String(e?.stderr || e?.stdout || e?.message || e).slice(0, 2500) };
        }
      }
      if (action === 'seq') {
        const media = s.recordingPath || s.file;
        const times = String(args.times || '').trim();
        if (!times) return { ok: false, state: 'missing_times', error: 'action=seq requires times, e.g. "3.2,3.7,4.2"' };
        const outDir = join(s.dir, 'seq-' + Date.now().toString(36));
        mkdirSync(outDir, { recursive: true });
        try {
          const { stdout, stderr } = await execFileAsync(cfg.vwPython, [cfg.vwScript, 'seq', '--media', media, '--times', times, '--out', outDir], { timeout: 10 * 60 * 1000, maxBuffer: 8 * 1024 * 1024, windowsHide: true });
          const files = readdirSync(outDir).filter(f => /\.(png|jpg|jpeg)$/i.test(f)).map(f => join(outDir, f));
          return { ok: true, state: 'seq', session_id: id, media, times, out_dir: outDir, images: files, warning: String(stderr || '').slice(0, 1000), note: '按帧号顺序读动作链；小字要 read 裁切放大。' };
        } catch (e) {
          return { ok: false, state: 'seq_error', error: String(e?.stderr || e?.stdout || e?.message || e).slice(0, 2500) };
        }
      }
      if (action === 'audio_probe') {
        const media = s.recordingPath || s.file;
        const outJson = join(s.dir, 'audio_probe.json');
        try {
          const { stdout, stderr } = await execFileAsync(cfg.vwPython, [cfg.audioProbeScript, media, '--json', outJson], { timeout: 10 * 60 * 1000, maxBuffer: 8 * 1024 * 1024, windowsHide: true });
          let data = null; try { data = JSON.parse(readFileSync(outJson, 'utf8')); } catch {}
          return { ok: true, state: 'audio_probed', session_id: id, media, path: outJson, data, output: String(stdout || '').slice(0, 1500), warning: String(stderr || '').slice(0, 1000), note: '先声学判断有没有人声；纯音乐不要强转写。' };
        } catch (e) {
          return { ok: false, state: 'audio_probe_error', error: String(e?.stderr || e?.stdout || e?.message || e).slice(0, 2500) };
        }
      }
      if (action === 'keyframes') {
        const media = s.recordingPath || s.file;
        const outDir = join(s.dir, 'keyframes');
        mkdirSync(outDir, { recursive: true });
        const th = Math.max(0.1, Math.min(0.9, Number(args.threshold) || 0.3));
        try {
          const { stderr } = await execFileAsync(cfg.ffmpeg, ['-y', '-hide_banner', '-loglevel', 'info', '-i', media, '-vf', `select='gt(scene,${th})',showinfo`, '-fps_mode', 'vfr', join(outDir, 'kf-%04d.jpg')], { timeout: 20 * 60 * 1000, maxBuffer: 16 * 1024 * 1024, windowsHide: true });
          const images = readdirSync(outDir).filter(f => /^kf-\d+\.jpg$/i.test(f)).sort().map(f => join(outDir, f));
          const times = [...String(stderr || '').matchAll(/pts_time:([0-9.]+)/g)].map(m => Number(m[1]));
          return { ok: true, state: 'keyframes', session_id: id, media, threshold: th, out_dir: outDir, images, times, count: images.length, note: '只保留画面真正变化的关键帧；小字仍要 read 裁切放大。' };
        } catch (e) {
          return { ok: false, state: 'keyframes_error', error: String(e?.stderr || e?.stdout || e?.message || e).slice(0, 2500) };
        }
      }
      if (action === 'evidence') {
        const media = s.recordingPath || s.file;
        const path = join(s.dir, 'evidence.json');
        const readIf = (p) => { try { return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null; } catch { return null; } };
        const transcript = readIf(join(s.dir, 'transcript.json'));
        const probe = readIf(join(s.dir, 'probe', 'timeline.json'));
        const audio = readIf(join(s.dir, 'audio_probe.json'));
        const payload = {
          generatedAt: new Date().toISOString(),
          session: id,
          source: s.sourceUrl || media,
          recording: media,
          live: !!s.live,
          artifacts: {
            transcript: transcript ? join(s.dir, 'transcript.json') : null,
            probe_timeline: probe ? join(s.dir, 'probe', 'timeline.json') : null,
            audio_probe: audio ? join(s.dir, 'audio_probe.json') : null,
            overview_dir: existsSync(join(s.dir, 'overview')) ? join(s.dir, 'overview') : null,
            keyframes_dir: existsSync(join(s.dir, 'keyframes')) ? join(s.dir, 'keyframes') : null,
          },
          transcript_segments: transcript?.segments || [],
          audio_verdict: audio?.verdict || null,
          probe_summary: probe ? { duration: probe.duration, cuts: probe.cuts ? probe.cuts.length : undefined, frozen: probe.frozen ? probe.frozen.length : undefined } : null,
          note: '证据表只汇总已有转写/声学/时间轴/关键帧；没有对应文件就留 null，不补编。',
        };
        try { writeFileSync(path, JSON.stringify(payload, null, 2), 'utf8'); return { ok: true, state: 'evidence', session_id: id, path, payload }; } catch (e) { return { ok: false, state: 'evidence_error', error: String(e?.message || e) }; }
      }
      if (action === 'next') {
        const sec = Math.max(1, Math.min(Number(args.seconds || cfg.defaultSeconds), Number(cfg.maxSeconds)));
        const before = framesOf(s.dir);
        const targetAt = s.live ? Date.now() + sec * 1000 : Math.min((Date.now() - s.start) + sec * 1000, s.duration * 1000);
        while (Date.now() - s.start < targetAt && !s.ended) await sleep(Math.min(500, targetAt - (Date.now() - s.start)));
        const files = framesOf(s.dir);
        const fresh = files.slice(s.lastCount);
        s.lastCount = files.length;
        const tag = String(s.lastCount).padStart(6, '0');
        const sheet = await contactSheet(cfg, s.dir, fresh.length ? fresh : files.slice(-1), tag);
        s.lastSheet = sheet;
        return {
          ok: true,
          state: fresh.length ? 'watched_segment' : (s.ended ? 'ended' : 'no_new_frames'),
          session_id: id,
          interval_seconds: sec,
          video_position_seconds: Math.round((((s.startSec || 0) + (Date.now() - s.start) / 1000)) * 10) / 10,
          frames_in_interval: fresh.length,
          contact_sheet_path: sheet,
          current_frame_path: files.length ? join(s.dir, files[files.length - 1]) : null,
          note: 'Contact sheet contains the newly watched interval in chronological order (up to 9 frames). Read the sheet with read_image; do not infer unseen content.',
        };
      }
      return { ok: false, state: 'bad_action', error: 'action must be open|next|status|close|list|close_all|health' };
    },
  };
  ctx.tools.register(tool);
}
