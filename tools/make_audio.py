import asyncio
import html
import json
import re
import string
import subprocess
import sys
from pathlib import Path

import edge_tts

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8")

ROOT = Path(__file__).resolve().parent.parent
INDEX_HTML = ROOT / "index.html"
AUDIO_ZH_DIR = ROOT / "audio" / "zh"
AUDIO_EN_DIR = ROOT / "audio" / "en"
CHECK_HTML = ROOT / "tools" / "audio_check.html"

ZH_VOICE = "zh-TW-HsiaoChenNeural"
ZH_RATE = "-5%"
EN_VOICE = "en-US-JennyNeural"
EN_RATE = "-15%"

ZH_MIN_DUR = 0.25
ZH_MAX_DUR = 3.5
EN_MIN_DUR = 0.4
EN_MAX_DUR = 2.5

TRIM_FILTER_ZH = (
    "silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.03,"
    "areverse,"
    "silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.12,"
    "areverse"
)
TRIM_FILTER_EN = (
    "silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.03,"
    "areverse,"
    "silenceremove=start_periods=1:start_threshold=-55dB:start_silence=0.15,"
    "areverse"
)


def parse_zh_from_index(index_path: Path) -> dict[str, str]:
    src = index_path.read_text(encoding="utf-8")
    m = re.search(r"const\s+ZH\s*=\s*\{([\s\S]*?)\n\};", src)
    if not m:
        raise RuntimeError("無法從 index.html 解析 const ZH = {...}")
    body = m.group(1)
    pairs = re.findall(r'([A-Za-z0-9_]+)\s*:\s*"((?:\\.|[^"\\])*)"', body)
    if not pairs:
        raise RuntimeError("ZH 區塊未解析出任何條目")
    zh = {}
    for key, val in pairs:
        zh[key] = json.loads(f'"{val}"')
    return zh


def probe_duration(file_path: Path) -> float | None:
    try:
        res = subprocess.run(
            [
                "ffprobe",
                "-v",
                "error",
                "-show_entries",
                "format=duration",
                "-of",
                "default=noprint_wrappers=1:nokey=1",
                str(file_path),
            ],
            capture_output=True,
            text=True,
            check=True,
        )
        return float(res.stdout.strip())
    except Exception:
        return None


async def synthesize_once(text: str, voice: str, rate: str, out_path: Path) -> None:
    comm = edge_tts.Communicate(text=text, voice=voice, rate=rate)
    await comm.save(str(out_path))


def trim_audio(raw_path: Path, out_path: Path, trim_filter: str) -> None:
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-i",
            str(raw_path),
            "-af",
            trim_filter,
            "-ac",
            "1",
            "-b:a",
            "48k",
            str(out_path),
        ],
        check=True,
        capture_output=True,
        text=True,
    )


async def generate_one(
    sem: asyncio.Semaphore,
    tag: str,
    text: str,
    voice: str,
    rate: str,
    out_path: Path,
    trim_filter: str,
    min_dur: float,
    max_dur: float,
) -> dict:
    async with sem:
        out_path.parent.mkdir(parents=True, exist_ok=True)
        raw_path = out_path.with_suffix(".raw.mp3")
        last_err = None
        dur = None
        for attempt in (1, 2):
            try:
                await synthesize_once(text, voice, rate, raw_path)
                trim_audio(raw_path, out_path, trim_filter)
                dur = probe_duration(out_path)
                if dur is not None and min_dur <= dur <= max_dur:
                    status = "OK" if attempt == 1 else "OK(retry)"
                    print(f"[{status}] {tag:<22} -> {out_path.relative_to(ROOT)} ({dur:.3f}s) | {text}")
                    return {
                        "tag": tag,
                        "text": text,
                        "path": out_path,
                        "duration": dur,
                        "ok": True,
                        "attempt": attempt,
                    }
                last_err = f"duration={dur}s out of [{min_dur}, {max_dur}]"
            except Exception as exc:
                last_err = str(exc)
            finally:
                raw_path.unlink(missing_ok=True)
            print(f"[RETRY {attempt}] {tag}: {last_err}")

        print(f"[FAIL] {tag:<22} -> {out_path.relative_to(ROOT)} ({last_err}) | {text}")
        return {
            "tag": tag,
            "text": text,
            "path": out_path,
            "duration": dur,
            "ok": False,
            "error": last_err,
        }


def build_audio_check_html(en_items: list[dict], zh_items: list[dict]) -> str:
    def row_html(item: dict) -> str:
        rel = "../" + item["path"].relative_to(ROOT).as_posix()
        dur_str = f"{item['duration']:.2f}s" if item["duration"] is not None else "ERR"
        status_cls = "ok" if item["ok"] else "fail"
        return (
            f'<div class="item {status_cls}">'
            f'<button class="play" type="button" data-src="{html.escape(rel)}">▶ 播放</button>'
            f'<code class="id">{html.escape(item["tag"])}</code>'
            f'<span class="txt">{html.escape(item["text"])}</span>'
            f'<span class="dur">{dur_str}</span>'
            f"</div>"
        )

    en_rows = "\n".join(row_html(x) for x in en_items)
    zh_rows = "\n".join(row_html(x) for x in zh_items)
    total = len(en_items) + len(zh_items)
    return f"""<!doctype html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>ABC 寫字本 — 語音檔檢查 (audio_check)</title>
<style>
  body {{ font-family: "Noto Sans TC", "Microsoft JhengHei", sans-serif; background: #EAF2EF; color: #1E2B37; margin: 0; padding: 24px 16px 48px; }}
  .wrap {{ max-width: 960px; margin: 0 auto; }}
  h1 {{ margin: 0 0 8px; font-size: 28px; }}
  .meta {{ color: #56666F; margin: 0 0 20px; font-size: 15px; }}
  .toolbar {{ display: flex; gap: 10px; margin-bottom: 20px; flex-wrap: wrap; align-items: center; }}
  .btn {{ background: #EE7A16; color: #fff; border: 0; border-radius: 10px; padding: 8px 16px; font-weight: 700; cursor: pointer; font-size: 15px; }}
  .btn.sec {{ background: #1E2B37; }}
  h2 {{ margin: 24px 0 10px; font-size: 20px; border-bottom: 2px solid #DCE8E4; padding-bottom: 6px; }}
  .grid {{ display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 10px; }}
  .item {{ background: #fff; border-radius: 12px; padding: 10px 12px; display: flex; align-items: center; gap: 10px; box-shadow: 0 2px 8px rgba(30,43,55,.08); }}
  .item.fail {{ outline: 2px solid #D3443A; background: #fff5f5; }}
  .item.playing {{ outline: 2px solid #EE7A16; }}
  .play {{ background: #11806F; color: #fff; border: 0; border-radius: 8px; padding: 6px 10px; cursor: pointer; font-weight: 700; font-size: 14px; flex: none; }}
  .play:hover {{ opacity: .9; }}
  .id {{ font-family: ui-monospace, Consolas, monospace; font-size: 13px; background: #EAF2EF; padding: 2px 6px; border-radius: 6px; flex: none; }}
  .txt {{ font-weight: 700; font-size: 16px; flex: 1; min-width: 0; overflow-wrap: anywhere; }}
  .dur {{ font-size: 13px; color: #56666F; flex: none; }}
</style>
</head>
<body>
<div class="wrap">
  <h1>ABC 寫字本 — 語音檔檢查</h1>
  <p class="meta">共 {total} 個語音檔（英文 {len(en_items)} 個：{EN_VOICE}, {EN_RATE}；中文 {len(zh_items)} 個：{ZH_VOICE}, {ZH_RATE}）。點擊任一播放鍵試聽。</p>
  <div class="toolbar">
    <button class="btn" id="playAllEn" type="button">依序播放 Big A–Z &amp; Small a–z</button>
    <button class="btn sec" id="stopBtn" type="button">停止播放</button>
    <span id="nowPlaying" class="meta" style="margin:0"></span>
  </div>
  <h2>英文字母名稱 (audio/en/big_A～big_Z, small_a～small_z)</h2>
  <div class="grid" id="enGrid">
{en_rows}
  </div>
  <h2>中文口訣與提示 (audio/zh/&lt;id&gt;.mp3)</h2>
  <div class="grid" id="zhGrid">
{zh_rows}
  </div>
</div>
<script>
(() => {{
  let curAudio = null;
  let curRow = null;
  let queueCancel = false;
  const nowEl = document.getElementById("nowPlaying");

  function stopCurrent() {{
    queueCancel = true;
    if (curAudio) {{
      curAudio.pause();
      curAudio.currentTime = 0;
      curAudio = null;
    }}
    if (curRow) {{
      curRow.classList.remove("playing");
      curRow = null;
    }}
    nowEl.textContent = "";
  }}

  function playRow(row) {{
    return new Promise((resolve) => {{
      const btn = row.querySelector(".play");
      const src = btn.dataset.src;
      const id = row.querySelector(".id").textContent;
      const txt = row.querySelector(".txt").textContent;
      if (curAudio) {{ curAudio.pause(); curAudio = null; }}
      if (curRow) curRow.classList.remove("playing");
      const audio = new Audio(src);
      curAudio = audio;
      curRow = row;
      row.classList.add("playing");
      nowEl.textContent = `播放中：${{id}} (${{txt}})`;
      const finish = () => {{
        if (curRow === row) row.classList.remove("playing");
        if (curAudio === audio) curAudio = null;
        resolve();
      }};
      audio.onended = finish;
      audio.onerror = finish;
      audio.play().catch(finish);
    }});
  }}

  document.addEventListener("click", (e) => {{
    const btn = e.target.closest(".play");
    if (!btn) return;
    stopCurrent();
    queueCancel = false;
    playRow(btn.closest(".item"));
  }});

  document.getElementById("stopBtn").addEventListener("click", stopCurrent);

  document.getElementById("playAllEn").addEventListener("click", async () => {{
    stopCurrent();
    queueCancel = false;
    const rows = [...document.querySelectorAll("#enGrid .item")];
    for (const row of rows) {{
      if (queueCancel) break;
      await playRow(row);
      if (queueCancel) break;
      await new Promise((r) => setTimeout(r, 150));
    }}
    if (!queueCancel) nowEl.textContent = "52 個字母播放完畢";
  }});
}})();
</script>
</body>
</html>
"""


def cleanup_old_en_files() -> int:
    removed = 0
    for ch in string.ascii_uppercase:
        old_path = AUDIO_EN_DIR / f"{ch}.mp3"
        if old_path.exists():
            old_path.unlink()
            removed += 1
    return removed


async def main() -> int:
    en_only = "--en-only" in sys.argv[1:]
    zh_map = parse_zh_from_index(INDEX_HTML)
    print(f"從 index.html 解析到 ZH 共 {len(zh_map)} 條")

    removed = cleanup_old_en_files()
    if removed:
        print(f"已刪除舊版單字母英文語音檔: {removed} 個")

    sem = asyncio.Semaphore(3)

    if en_only:
        zh_results = []
        for key, text in zh_map.items():
            p = AUDIO_ZH_DIR / f"{key}.mp3"
            dur = probe_duration(p)
            zh_results.append({
                "tag": f"zh:{key}",
                "text": text,
                "path": p,
                "duration": dur,
                "ok": dur is not None and ZH_MIN_DUR <= dur <= ZH_MAX_DUR,
            })
        print(f"沿用既有中文語音檔: {len(zh_results)} 個 (--en-only)")
    else:
        zh_tasks = [
            generate_one(
                sem, f"zh:{key}", text, ZH_VOICE, ZH_RATE,
                AUDIO_ZH_DIR / f"{key}.mp3", TRIM_FILTER_ZH, ZH_MIN_DUR, ZH_MAX_DUR
            )
            for key, text in zh_map.items()
        ]
        zh_results = await asyncio.gather(*zh_tasks)

    en_specs = [
        (f"en:{ch} (big_{ch})", f"Big {ch}.", AUDIO_EN_DIR / f"big_{ch}.mp3")
        for ch in string.ascii_uppercase
    ] + [
        (f"en:{ch} (small_{ch})", f"Small {ch.upper()}.", AUDIO_EN_DIR / f"small_{ch}.mp3")
        for ch in string.ascii_lowercase
    ]
    en_tasks = [
        generate_one(
            sem, tag, text, EN_VOICE, EN_RATE, out_path,
            TRIM_FILTER_EN, EN_MIN_DUR, EN_MAX_DUR
        )
        for tag, text, out_path in en_specs
    ]
    en_results = await asyncio.gather(*en_tasks)

    CHECK_HTML.write_text(build_audio_check_html(en_results, zh_results), encoding="utf-8")
    print(f"\n已產生檢查頁面: {CHECK_HTML}")

    failures = [r for r in (zh_results + en_results) if not r["ok"]]
    print(f"\n語音檔總計: {len(zh_results) + len(en_results)} 個 (中文 {len(zh_results)} + 英文 {len(en_results)})")
    print(f"失敗數: {len(failures)}")
    if failures:
        for f in failures:
            print(f"  FAILED: {f['tag']} ({f.get('error')})")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
