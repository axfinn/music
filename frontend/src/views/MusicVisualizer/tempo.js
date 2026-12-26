// 节奏估计 —— 给「随机歌词特效」判断这首歌是快歌还是慢歌。
//
// 为什么自己写:
//   歌词特效的随机池要按节奏收窄(快歌抽跳动/心跳/弹幕,慢歌抽星轨/丝绸波/段落),
//   只需要一个粗粒度 fast/slow 标签,不需要精确 BPM。引入 Web Audio 节拍库
//   (web-audio-beat-detector 等)要整段解码音频,代价太大;这里只要一串 onset 时间戳。
//
// 职责边界(2026-11-25 收窄):
//   本文件只保留**纯函数**(从拍点序列估 BPM / 分快慢)。
//   采样拍点这件事统一由 beat.js 的 createBeatDetector 做 —— 以前这里还有第二套
//   采样器(120ms 定时器 + 自己的阈值),和 drive.js 各写一遍、判断还不一样。
//   现在页面直接读 beat detector 的 bpm/confidence。
//
// 思路:
//   1. onset 间隔落在 0.25~1.25s(48~240BPM)的才算拍,取中位数得 BPM;
//   2. 把 BPM 折进 48~240,消掉半拍/双倍误判;
//   3. 间隔数量 + 离散度给置信度,不够稳就返回 tempo=''(随机走全池)。
//
// 纯函数单独导出,便于 vitest 用合成拍点测。

const MIN_INTERVAL = 0.25     // 有效拍间隔下限(240BPM)
const MAX_INTERVAL = 1.25     // 有效拍间隔上限(48BPM)
// 折回边界必须和有效间隔区间对齐(60/1.25=48, 60/0.25=240),否则会把
// 72BPM 这种真实慢歌(间隔 0.83s,本来完全有效)翻倍成 144 的快歌。
const BPM_MIN = 48
const BPM_MAX = 240
const CONF_MIN = 0.4          // 低于这个置信度不按节奏挑池

const clamp01 = v => (v < 0 ? 0 : v > 1 ? 1 : v)

/**
 * 从一串 onset 时间戳估 BPM。时间单位秒,须单调递增。
 * @returns {{bpm:number, confidence:number}} bpm=0 表示数据不够
 */
export function estimateBpm(times) {
  if (!Array.isArray(times) || times.length < 4) return { bpm: 0, confidence: 0 }
  const gaps = []
  for (let i = 1; i < times.length; i++) {
    const g = times[i] - times[i - 1]
    if (Number.isFinite(g) && g >= MIN_INTERVAL && g <= MAX_INTERVAL) gaps.push(g)
  }
  if (gaps.length < 3) return { bpm: 0, confidence: 0 }

  const sorted = [...gaps].sort((a, b) => a - b)
  const median = sorted[sorted.length >> 1]
  let bpm = 60 / median
  // 半拍/漏拍会让 BPM 落在常见区间外,倍频折回来(140 的半拍 280 → 140;70 的双拍 → 140)
  while (bpm < BPM_MIN) bpm *= 2
  while (bpm > BPM_MAX) bpm /= 2

  // 离散度:间隔越整齐,越可能是稳定的拍子而不是随机的鼓点
  let dev = 0
  for (const g of gaps) dev += Math.abs(g - median)
  const spread = dev / gaps.length / median
  const confidence = clamp01(gaps.length / 8) * clamp01(1 - spread * 2.4)
  return { bpm: Math.round(bpm), confidence: clamp01(confidence) }
}

/** BPM → 快/慢标签。置信度不足或拿不到 BPM 时返回 ''(随机走全池)。 */
export function classifyTempo(bpm, confidence = 1) {
  if (!Number.isFinite(bpm) || bpm <= 0 || confidence < CONF_MIN) return ''
  if (bpm >= 124) return 'fast'
  if (bpm <= 96) return 'slow'
  return ''
}

/** 从对齐的拍点序列直接算标签,测试用 */
export function tempoFromOnsets(times) {
  const { bpm, confidence } = estimateBpm(times)
  return { bpm, confidence, tempo: classifyTempo(bpm, confidence) }
}
