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
import { existsSync, mkdirSync, readdirSync, copyFileSync, statSync } from 'node:fs';
import { join, basename, extname } from 'node:path';

export const name = 'dsh-realtime-video';
export const inject = ['tools'];
const execFileAsync = promisify(execFile);
const DEFAULTS = {
  enabled: true,
  ffmpeg: 'ffmpeg',
  ffprobe: 'ffprobe',
  workDir: 'E:\\快点阅读\\work\\realtime-video',
  defaultSeconds: 6,
  maxSeconds: 30,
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

  const schema = {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['open', 'next', 'status', 'close'] },
      path: { type: 'string', description: 'absolute video file path, used by action=open' },
      session_id: { type: 'string', description: 'session returned by action=open; used by next/status/close' },
      seconds: { type: 'number', description: 'seconds to watch before returning; default 6, max 30' },
      start: { type: 'number', description: 'optional start offset in seconds, used by action=open (watch from this point in real time)' },
    },
    required: ['action'],
    additionalProperties: false,
  };

  const tool = {
    name: 'video_watch',
    description: 'Open a video and watch it in real time: open starts native-pace decoding; next waits actual seconds and returns a 3x3 contact sheet of the just-watched interval plus current frame; status/close manage the session. No pre-scan, no publishing.',
    parameters: schema,
    output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => [{ type: 'text', text: JSON.stringify(v).slice(0, 12000) }] },
    async execute(args = {}) {
      const action = String(args.action || '');
      if (action === 'open') {
        const file = String(args.path || '').trim();
        if (!file || !existsSync(file)) return { ok: false, state: 'missing_file', error: 'action=open requires an existing absolute video path' };
        const id = 'vw-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
        const dir = join(cfg.workDir, id);
        mkdirSync(dir, { recursive: true });
        const fullDuration = await probeDuration(cfg, file);
        const startSec = Math.max(0, Math.min(Number(args.start) || 0, fullDuration || 0));
        const duration = Math.max(0, (fullDuration || 0) - startSec);
        const ssArgs = startSec > 0 ? ['-ss', String(startSec)] : [];
        const proc = spawn(cfg.ffmpeg, ['-hide_banner', '-loglevel', 'error', ...ssArgs, '-re', '-i', file, '-vf', 'fps=1', '-q:v', '3', '-threads', '1', join(dir, 'frame-%06d.jpg')], { windowsHide: true });
        proc.stderr.on('data', () => {});
        proc.on('exit', () => { const s = sessions.get(id); if (s) s.ended = true; });
        sessions.set(id, { id, file, dir, duration, start: Date.now(), startSec, proc, lastCount: 0, ended: false });
        return { ok: true, state: 'watching', session_id: id, file, start_seconds: startSec, duration_seconds: Math.round(duration * 10) / 10, note: 'ffmpeg is playing at native pace from the requested offset; call next to watch a segment.' };
      }
      const id = String(args.session_id || args.session || '').trim();
      const s = sessions.get(id);
      if (!s) return { ok: false, state: 'no_session', error: 'no active session; call action=open first' };
      if (action === 'status') {
        return { ok: true, state: s.ended ? 'ended' : 'watching', session_id: id, elapsed_seconds: Math.round((Date.now() - s.start) / 10) / 100, video_position_seconds: Math.round(((s.startSec || 0) + (Date.now() - s.start) / 1000) * 10) / 10, duration_seconds: Math.round(s.duration * 10) / 10, frames_written: framesOf(s.dir).length, last_contact_sheet: s.lastSheet || null };
      }
      if (action === 'close') {
        try { s.proc.kill('SIGTERM'); } catch {}
        sessions.delete(id);
        return { ok: true, state: 'closed', session_id: id, frames_written: framesOf(s.dir).length };
      }
      if (action === 'next') {
        const sec = Math.max(1, Math.min(Number(args.seconds || cfg.defaultSeconds), Number(cfg.maxSeconds)));
        const before = framesOf(s.dir);
        const targetAt = Math.min((Date.now() - s.start) + sec * 1000, s.duration * 1000);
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
      return { ok: false, state: 'bad_action', error: 'action must be open|next|status|close' };
    },
  };
  ctx.tools.register(tool);
}
