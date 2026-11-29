const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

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

// 2. 檢查 audio/zh/ 與 audio/en/ 檔案存在與長度 (0.2 ~ 4.0 秒)
console.log('--- 2. 語音檔存在與秒數檢查 (0.20s ~ 4.00s) ---');
const zhDir = path.join(rootDir, 'audio', 'zh');
const enDir = path.join(rootDir, 'audio', 'en');
const zhIds = Object.keys(ZH);
const enIds = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

let fileOk = 0;
let fileFail = 0;

console.log(`[中文 audio/zh/*.mp3 共 ${zhIds.length} 個]`);
for (const id of zhIds) {
  const fp = path.join(zhDir, `${id}.mp3`);
  if (!fs.existsSync(fp)) {
    console.log(`  [FAIL] audio/zh/${id}.mp3 -> 檔案不存在`);
    fileFail++;
    errors++;
    continue;
  }
  const dur = getDuration(fp);
  const ok = Number.isFinite(dur) && dur >= 0.2 && dur <= 4.0;
  if (ok) fileOk++; else { fileFail++; errors++; }
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] audio/zh/${id}.mp3 : ${dur.toFixed(3)}s (${ZH[id]})`);
}

console.log(`\n[英文 audio/en/*.mp3 共 ${enIds.length} 個]`);
for (const ch of enIds) {
  const fp = path.join(enDir, `${ch}.mp3`);
  if (!fs.existsSync(fp)) {
    console.log(`  [FAIL] audio/en/${ch}.mp3 -> 檔案不存在`);
    fileFail++;
    errors++;
    continue;
  }
  const dur = getDuration(fp);
  const ok = Number.isFinite(dur) && dur >= 0.2 && dur <= 4.0;
  if (ok) fileOk++; else { fileFail++; errors++; }
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] audio/en/${ch}.mp3 : ${dur.toFixed(3)}s (${ch}.)`);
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
