const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const rootDir = path.resolve(__dirname, '..');
const indexPath = path.join(rootDir, 'index.html');
const src = fs.readFileSync(indexPath, 'utf8');

function extractConst(name) {
  const re = new RegExp(`const\\s+${name}\\s*=\\s*(\\{[\\s\\S]*?\\n\\});`);
  const m = src.match(re);
  if (!m) throw new Error(`找不到 const ${name}`);
  return new Function(`return ${m[1]};`)();
}

const LET = extractConst('LET');
const ZH = extractConst('ZH');
const CHANT = extractConst('CHANT');

function getDuration(filePath) {
  const out = execFileSync('ffprobe', [
    '-v', 'error',
    '-show_entries', 'format=duration',
    '-of', 'default=noprint_wrappers=1:nokey=1',
    filePath
  ], { encoding: 'utf8' });
  return parseFloat(out.trim());
}

function measureSilence(filePath, totalDur) {
  const res = spawnSync('ffmpeg', [
    '-hide_banner',
    '-i', filePath,
    '-af', 'silencedetect=n=-40dB:d=0.05',
    '-f', 'null', '-'
  ], { encoding: 'utf8' });
  const lines = (res.stderr || '').split(/\r?\n/);
  const intervals = [];
  let curStart = null;
  for (const line of lines) {
    const ms = line.match(/silence_start:\s*([\d.-]+)/);
    if (ms) curStart = parseFloat(ms[1]);
    const me = line.match(/silence_end:\s*([\d.]+)\s*\|\s*silence_duration:\s*([\d.]+)/);
    if (me) {
      intervals.push({ start: curStart !== null ? curStart : 0, end: parseFloat(me[1]), dur: parseFloat(me[2]) });
      curStart = null;
    }
  }
  const leadIv = intervals.find((iv) => iv.start <= 0.02);
  const lead = leadIv ? leadIv.end : 0;
  let trail = 0;
  if (curStart !== null) {
    trail = Math.max(0, totalDur - curStart);
  } else if (intervals.length > 0) {
    const last = intervals[intervals.length - 1];
    if (Math.abs(last.end - totalDur) <= 0.05) trail = last.dur;
  }
  return { lead, trail };
}

console.log('========================================');
console.log('ABC 寫字本 — 語音與口訣自動測試 (test_audio.js)');
console.log('========================================\n');

let errors = 0;

// 1. CHANT 每個字母口訣數量等於筆畫數量（52 個字母）
console.log('--- 1. CHANT 口訣數量 vs LET 筆畫數量 (52 字母) ---');
const letKeys = Object.keys(LET);
const chantKeys = Object.keys(CHANT);
if (letKeys.length !== 52 || chantKeys.length !== 52) {
  console.log(`[FAIL] 字母數異常: LET=${letKeys.length}, CHANT=${chantKeys.length}`);
  errors++;
}
let chantCountOk = 0;
let zhRefErrors = 0;
for (const ch of letKeys) {
  const strokes = LET[ch].s.length;
  const words = CHANT[ch];
  if (!Array.isArray(words) || words.length !== strokes) {
    console.log(`[FAIL] ${ch}: CHANT=${words ? words.length : 'missing'}, strokes=${strokes}`);
    errors++;
    continue;
  }
  chantCountOk++;
  for (const id of words) {
    if (!Object.prototype.hasOwnProperty.call(ZH, id)) {
      console.log(`[FAIL] ${ch} 用到未定義於 ZH 的 id: ${id}`);
      zhRefErrors++;
      errors++;
    }
  }
}
console.log(`[PASS] 口訣數量與筆畫數一致: ${chantCountOk} / ${letKeys.length} 字母`);
console.log(`[${zhRefErrors === 0 ? 'PASS' : 'FAIL'}] CHANT 用到的所有 id 皆存在於 ZH 裡 (錯誤: ${zhRefErrors})\n`);

// 2. 檢查 audio/zh/ 與 audio/en/ 檔案存在、長度 (0.25 ~ 3.50 秒) 與前後空白 (開頭 <= 0.08s, 結尾 <= 0.20s)
console.log('--- 2. 語音檔存在、總長與前後空白檢查 (總長 0.25~3.50s, 開頭 <= 0.08s, 結尾 <= 0.20s) ---');
const zhDir = path.join(rootDir, 'audio', 'zh');
const enDir = path.join(rootDir, 'audio', 'en');
const zhIds = Object.keys(ZH);
const enIds = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

let fileOk = 0;
let fileFail = 0;

function checkAudioFile(relPath, fullPath, label) {
  if (!fs.existsSync(fullPath)) {
    console.log(`  [FAIL] ${relPath} -> 檔案不存在`);
    fileFail++;
    errors++;
    return;
  }
  const dur = getDuration(fullPath);
  const { lead, trail } = measureSilence(fullPath, dur);
  const durOk = Number.isFinite(dur) && dur >= 0.25 && dur <= 3.5;
  const leadOk = lead <= 0.08;
  const trailOk = trail <= 0.2;
  const ok = durOk && leadOk && trailOk;
  if (ok) fileOk++; else { fileFail++; errors++; }
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${relPath} : 總長 ${dur.toFixed(3)}s | 開頭空白 ${lead.toFixed(3)}s | 結尾空白 ${trail.toFixed(3)}s (${label})`);
}

console.log(`[中文 audio/zh/*.mp3 共 ${zhIds.length} 個]`);
for (const id of zhIds) {
  checkAudioFile(`audio/zh/${id}.mp3`, path.join(zhDir, `${id}.mp3`), ZH[id]);
}

console.log(`\n[英文 audio/en/*.mp3 共 ${enIds.length} 個]`);
for (const ch of enIds) {
  checkAudioFile(`audio/en/${ch}.mp3`, path.join(enDir, `${ch}.mp3`), `${ch}.`);
}

console.log('\n========================================');
console.log(`檢查字母數: ${chantCountOk} / 52`);
console.log(`語音檔通過: ${fileOk} / ${zhIds.length + enIds.length}`);
console.log(`語音檔失敗: ${fileFail}`);
console.log(`總錯誤數:   ${errors}`);
console.log('----------------------------------------');
if (errors === 0) {
  console.log('RESULT: ALL PASS');
  process.exit(0);
} else {
  console.log('RESULT: FAIL');
  process.exit(1);
}
