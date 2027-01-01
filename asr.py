#!/usr/bin/env python3
"""Local ASR helper for dsh-realtime-video.

Usage: python asr.py <media> <out.json> [model]
Extracts 16k mono wav with ffmpeg, transcribes with faster-whisper, writes
out.json + out.txt, prints a compact JSON result on stdout.
"""
import json
import os
import subprocess
import sys
import wave

def main():
    if len(sys.argv) < 3:
        print(json.dumps({"ok": False, "error": "usage: asr.py <media> <out.json> [model]"}))
        return 2
    media, out_json = sys.argv[1], sys.argv[2]
    model_name = sys.argv[3] if len(sys.argv) > 3 and sys.argv[3] else "small"
    if not os.path.exists(media):
        print(json.dumps({"ok": False, "error": "media not found: " + media}))
        return 2
    out_txt = os.path.splitext(out_json)[0] + ".txt"
    wav = os.path.splitext(out_json)[0] + ".16k.wav"
    os.makedirs(os.path.dirname(out_json) or ".", exist_ok=True)
    try:
        subprocess.run([
            "ffmpeg", "-y", "-v", "error", "-i", media,
            "-vn", "-ac", "1", "-ar", "16000", "-f", "wav", wav,
        ], check=True)
    except Exception as e:
        print(json.dumps({"ok": False, "error": "ffmpeg extract failed: " + str(e)}))
        return 1
    try:
        from faster_whisper import WhisperModel
        import numpy as np
        w = wave.open(wav, "rb")
        x = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768.0
        w.close()
        rms = float(np.sqrt((x * x).mean())) if len(x) else 0.0
        peak = float(np.abs(x).max()) if len(x) else 0.0
        if rms < 1e-5 or peak < 1e-4:
            payload = {
                "ok": False, "error": "audio track is silent (rms=%.2g peak=%.2g): recorder may have missed the audio stream; no ASR done" % (rms, peak),
                "media": media, "model": model_name, "duration": len(x) / 16000.0,
                "rms": rms, "peak": peak, "segments": [], "chars": 0,
            }
            print(json.dumps(payload, ensure_ascii=False))
            return 1
        model = WhisperModel(model_name, device="cpu", compute_type="int8", cpu_threads=12)
        segs, info = model.transcribe(
            x, language="zh", beam_size=1, best_of=1,
            vad_filter=True, vad_parameters=dict(min_silence_duration_ms=500),
            condition_on_previous_text=True,
        )
        rows = []
        lines = []
        for s in segs:
            t = s.text.strip()
            if not t:
                continue
            rows.append({"start": round(s.start, 2), "end": round(s.end, 2), "text": t})
            lines.append("[%07.2f-%07.2f] %s" % (s.start, s.end, t))
        payload = {
            "ok": True,
            "media": media,
            "model": model_name,
            "duration": len(x) / 16000.0,
            "segments": rows,
            "chars": sum(len(r["text"]) for r in rows),
            "covered_seconds": round(rows[-1]["end"], 2) if rows else 0,
            "coverage": round(min(1.0, rows[-1]["end"] / (len(x) / 16000.0)), 4) if rows and len(x) > 0 else 0,
            "partial": bool(rows and len(x) > 0 and min(1.0, rows[-1]["end"] / (len(x) / 16000.0)) < 0.9),
            "txt_path": out_txt,
            "json_path": out_json,
        }
        # 纯音乐/无人声时 Whisper 可能编出重复模板句；重复 ≥3 次只标疑似，不直接判死。
        from collections import Counter
        counts = Counter(r["text"] for r in rows)
        repeated = [t for t, n in counts.items() if n >= 3]
        payload["repeated_texts"] = repeated[:5]
        payload["repeated_text_flag"] = bool(repeated)
        payload["suspected_hallucination"] = False
        payload["warnings"] = []
        if payload["partial"]:
            payload["warnings"].append("转写只覆盖到 %.0f%%，不能当整段读完。" % (payload["coverage"] * 100))
        if repeated:
            payload["warnings"].append("有重复文本 ≥3 次：可能是真重复(歌词/口号)，也可能是纯音乐幻觉；需回看/听/audio_probe，不能仅凭重复判幻觉。")
        with open(out_json, "w", encoding="utf-8") as f:
            json.dump(payload, f, ensure_ascii=False, indent=1)
        with open(out_txt, "w", encoding="utf-8") as f:
            f.write("\n".join(lines))
        print(json.dumps({k: payload[k] for k in ("ok", "model", "duration", "chars", "covered_seconds", "coverage", "partial", "warnings", "repeated_texts", "suspected_hallucination", "txt_path", "json_path", "segments")}, ensure_ascii=False))
        return 0
    except Exception as e:
        print(json.dumps({"ok": False, "error": "transcribe failed: " + str(e)}))
        return 1

if __name__ == "__main__":
    sys.exit(main())
