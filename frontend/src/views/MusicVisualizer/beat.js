// 共享节拍检测器 —— 全站唯一的一份 onset(拍点)逻辑。
//
// 为什么要有这个文件(2026-11-25):
//   之前 drive.js / lyricfx.js / physicsfx.js / tempo.js 各写一套判定,阈值都是
//   「bass > avg * 1.28 && bass - avg > 0.035」这种固定相对值。用真曲目离线复刻
//   整条管线(48k PCM → 2048 点 FFT → getByteFrequencyData 的 -92/-14dB 映射 →
//   analyser 的 EMA 0.8 → 平滑与阈值)实测:6 首真实曲目只命中 8~47 拍/分,
//   连一个 120BPM 的合成鼓点都只有 10 拍/分。于是 uBeat 恒为 0 —— 逐字跳、爆聚、
//   心跳、丝绸波冲击波、拼歌名的节拍编排全都不动,只有 Butterchurn 自己那套在跟拍。
//   根因是相对阈值太高:dB 归一化 + 对 bins 求均值之后,鼓点的瞬时跳变只剩 10~18%,
//   永远够不到 22~28%。
//
// 判据:越过「近期均值 + k·标准差」就算一拍。
//   · 安静段落 σ 小 → 门槛低,鼓点照样能过;
//   · 压缩很凶的曲子 σ 大 → 门槛自动抬高,不会疯狂误爆。
//
// 为什么要用**时域 RMS** 而不是频谱低频(2026-11-25 二次修正):
//   第一版用 bins 1..7 的 dB 均值当能量,阈值改成自适应后在合成鼓点上很准
//   (120BPM → 110 拍/分),但真实曲目只有 20~44 拍/分、间隔 1.3~3.4s —— 明显太稀。
//   原因是 getByteFrequencyData 的 dB 压缩 + 对几个 bin 取均值把鼓点糊平了。
//   换成 getByteTimeDomainData 算 RMS(宽带、线性、不受 smoothing/dB 影响)后,
//   同样是自适应阈值,7 首真实曲目 66~141 拍/分、中位间隔 0.45~0.68s —— 这才像歌。
//   频谱那一路仍然保留,只用于 levels(bass/mid/high)给画面配色和呼吸用。
//
// 两条不能退回去的约定:
//   1. 拿不到频谱时**不再合成固定 96BPM 的假拍**。以前 getAnalyser() 在 AudioContext
//      非 running 时返回 null,页面就按 96BPM 跳,用户看到的是"画面在动但完全不合拍"。
//      现在没信号就是没拍(beat 保持 0),只有调用方显式给 synthBpm 才合成 —— 目前没人给。
//   2. 频段边界按 analyser 的真实采样率算。曲库音频是 48k,以前按 44.1k 硬编码,
//      所有频段边界偏 9%。
//
// 低频/中频/高频电平和 beat 脉冲的形态跟旧 drive.js 一致(攻击快、释放慢),
// 场景和字效不用改任何观感参数。

import { estimateBpm } from './tempo.js'

const HISTORY = 40          // ≈0.67s @60fps
const ATTACK = 20           // 电平:攻击快
const RELEASE = 4.2         // 电平:释放慢,画面不会抖成噪点
const MIN_GAP = 0.24        // 两拍最小间隔 = 上限 250BPM
const RMS_GAIN = 2.2        // 典型混音 rms≈0.1~0.3,乘上去才落在 0..1 的常用区间
const FLOOR_RMS = 0.06      // 低于这个电平不判定(安静段的底噪不算拍)
// 0.55σ:实测比 0.8σ 多出约 20% 的拍点(66→86 拍/分),合成鼓点仍是精确的 1 拍/次,
// 再低就会开始把镲片/气声也当拍子。
const SIGMA_K = 0.55
const MIN_DELTA = 0.014     // σ 趋近 0 时的绝对下限,防止平稳段疯狂误爆
const DROP = 0.03           // 电平从峰值回落这么多才重新武装(一个鼓点只算一拍)
const SILENCE_RESET = 0.5   // 连续无信号多久才丢掉拍点历史(秒)
const BPM_SPAN = 12         // 只用最近 12 拍估 BPM,切歌/变速后能快速跟上

const EMPTY_FREQ = new Uint8Array(1024)
const EMPTY_WAVE = new Uint8Array(2048)

const clamp01 = v => (v < 0 ? 0 : v > 1 ? 1 : v)

function bandAvg(arr, from, to) {
  const lo = Math.max(0, Math.min(arr.length - 1, from | 0))
  const hi = Math.max(lo + 1, Math.min(arr.length, to | 0))
  let sum = 0
  for (let i = lo; i < hi; i++) sum += arr[i]
  return sum / (hi - lo) / 255
}

/** 近期均值和标准差 —— 阈值完全由这两个数决定 */
export function onsetStat(history) {
  const n = Math.max(1, history.length)
  let avg = 0
  for (const v of history) avg += v
  avg /= n
  let sd = 0
  for (const v of history) sd += (v - avg) * (v - avg)
  sd = Math.sqrt(sd / n)
  return { avg, sd }
}

/**
 * @param {{
 *   getAnalyser?: () => AnalyserNode|null|undefined,
 *   isPlaying?: () => boolean,
 *   synthBpm?: number,   // >0 时,连 analyser 都没有才合成拍子(仅作最后兜底)
 * }} opts
 */
export function createBeatDetector({ getAnalyser, isPlaying = () => false, synthBpm = 0 } = {}) {
  const state = {
    freq: EMPTY_FREQ,
    wave: EMPTY_WAVE,
    levels: { bass: 0, low: 0, mid: 0, high: 0 },
    energy: 0,
    rms: 0,         // 时域 RMS(拍点判据用的就是它)
    beat: 0,        // 0→1 脉冲,命中瞬间 1 再线性衰减
    hit: false,     // 本帧是否新命中一拍
    live: false,    // 真的读到频谱(而不是没接管/静音)
    hasAnalyser: false,
    bpm: 0,
    confidence: 0,
    beats: 0,       // 累计拍数,切歌后可 reset()
  }

  const smooth = { bass: 0, low: 0, mid: 0, high: 0, energy: 0 }
  let rmsEnv = 0          // RMS 包络(攻击快 / 释放慢)
  let rmsHistory = []
  let onsets = []
  let t = 0
  let lastBeatAt = -10
  let beatCount = 0
  let synthPhase = 0
  // 「重新武装」闸门:命中后必须等 RMS 包络从峰值回落 DROP,才允许下一次命中。
  // 没有它,一个鼓点会被拆成两三拍:包络释放慢,在阈值之上待几百毫秒,
  // 冷却一到期就又判一次 —— 实测一首歌里一半命中是这种回声,估出来的 BPM 直接翻倍。
  let armed = true
  let peakSinceHit = 0
  let silentFor = 0

  function approach(cur, target, dt, rate) {
    const k = 1 - Math.exp(-dt * rate)
    return cur + (target - cur) * k
  }

  function reset() {
    rmsHistory = []
    onsets = []
    t = 0
    lastBeatAt = -10
    beatCount = 0
    armed = true
    peakSinceHit = 0
    silentFor = 0
    state.beat = 0
    state.hit = false
    state.bpm = 0
    state.confidence = 0
    state.beats = 0
  }

  function update(dt) {
    // dt 异常(切后台回来)时夹一下,避免一次跳变把画面甩飞
    const step = Math.min(Math.max(Number(dt) > 0 ? dt : 0.016, 0.001), 0.1)
    t += step

    const an = getAnalyser?.() || null
    state.hasAnalyser = !!an

    let bass = 0, low = 0, mid = 0, high = 0, energy = 0, rms = 0
    if (an) {
      if (state.freq.length !== an.frequencyBinCount) state.freq = new Uint8Array(an.frequencyBinCount)
      if (state.wave.length !== an.fftSize) state.wave = new Uint8Array(an.fftSize)
      an.getByteFrequencyData(state.freq)
      an.getByteTimeDomainData(state.wave)
      const n = state.freq.length
      const binHz = (an.context?.sampleRate || 44100) / (n * 2)
      const at = hz => Math.max(1, Math.min(n, Math.round(hz / binHz)))
      bass = bandAvg(state.freq, 1, at(160))
      low = bandAvg(state.freq, at(160), at(520))
      mid = bandAvg(state.freq, at(520), at(2000))
      high = bandAvg(state.freq, at(2000), at(9000))
      energy = bandAvg(state.freq, 1, Math.min(n, at(6000)))
      // 时域 RMS:Byte 以 128 为 0 点。这一路不吃 smoothingTimeConstant,
      // 也不做 dB 压缩,鼓点的瞬时变化保留得最完整 —— 拍点判定用它。
      let sumSq = 0
      const w = state.wave
      for (let i = 0; i < w.length; i++) {
        const v = (w[i] - 128) / 128
        sumSq += v * v
      }
      rms = Math.sqrt(sumSq / w.length)
      // 全是 0 → 图里没有信号(没接管 / 静音 / 暂停),不能当"安静的歌"处理
      state.live = energy > 0.006
    } else {
      state.live = false
    }

    if (!state.live) {
      if (synthBpm > 0 && isPlaying()) {
        // 只有「完全没有 analyser」才走这条(浏览器不支持 WebAudio)
        synthPhase += step * (synthBpm / 60)
        const env = Math.pow(1 - (synthPhase % 1), 2.6)
        const sway = Math.sin(synthPhase * Math.PI * 2) * 0.04
        bass = 0.3 + env * 0.52 + sway
        low = 0.24 + env * 0.34
        mid = 0.18 + env * 0.2
        high = 0.1 + env * 0.14
        energy = 0.24 + env * 0.4
      } else if (isPlaying()) {
        // 在播但没有信号(前奏 / 静音段 / 接管失败):给一层很低的底噪让画面还活着,
        // 但绝不造拍子 —— 跟着一个不存在的节拍跳比不跳更糟。
        bass = 0.055
        low = 0.045
        mid = 0.04
        high = 0.03
        energy = 0.05
      } else {
        // 没播:极缓的环境起伏,画面不静止也不抢戏
        const s = Math.sin(performance.now() * 0.0007)
        bass = 0.03 + s * 0.008
        low = 0.026
        mid = 0.022 + s * 0.004
        high = 0.016
        energy = 0.024
      }
    }

    smooth.bass = approach(smooth.bass, bass, step, bass > smooth.bass ? ATTACK : RELEASE)
    smooth.low = approach(smooth.low, low, step, low > smooth.low ? ATTACK : RELEASE)
    smooth.mid = approach(smooth.mid, mid, step, mid > smooth.mid ? ATTACK : RELEASE)
    smooth.high = approach(smooth.high, high, step, high > smooth.high ? ATTACK : RELEASE)
    smooth.energy = approach(smooth.energy, energy, step, energy > smooth.energy ? 14 : 3)

    state.levels.bass = clamp01(smooth.bass)
    state.levels.low = clamp01(smooth.low)
    state.levels.mid = clamp01(smooth.mid)
    state.levels.high = clamp01(smooth.high)
    state.energy = clamp01(smooth.energy)

    // ── 拍点(判据只看时域 RMS)──
    state.hit = false
    state.rms = rms
    if (state.live) {
      silentFor = 0
      const level = Math.min(1, rms * RMS_GAIN)
      rmsEnv = approach(rmsEnv, level, step, level > rmsEnv ? ATTACK : RELEASE)
      rmsHistory.push(rmsEnv)
      if (rmsHistory.length > HISTORY) rmsHistory.shift()
      const { avg, sd } = onsetStat(rmsHistory)
      const threshold = Math.max(MIN_DELTA, sd * SIGMA_K)
      // 包络从峰值回落 DROP 才重新武装 → 一个鼓点只算一拍
      if (!armed) {
        peakSinceHit = Math.max(peakSinceHit, rmsEnv)
        if (rmsEnv < peakSinceHit - DROP) {
          armed = true
          peakSinceHit = 0
        }
      }
      if (armed &&
          t - lastBeatAt >= MIN_GAP &&
          rmsEnv > FLOOR_RMS &&
          rmsEnv - avg > threshold) {
        state.hit = true
        armed = false
        peakSinceHit = rmsEnv
        lastBeatAt = t
        beatCount++
        onsets.push(t)
        if (onsets.length > BPM_SPAN) onsets.shift()
        if (onsets.length >= 4) {
          const est = estimateBpm(onsets)
          state.bpm = est.bpm
          state.confidence = est.confidence
        }
      }
    } else {
      // 短暂没信号(乐句间的空档、极静段)不能立刻丢历史 —— 一拍 0.75s 里夹 0.3s 静音
      // 很常见,每帧都清空的话 onsets 永远攒不到 4 个,BPM 恒为 0。
      // 只有真静了一阵(暂停 / 切歌 / 长空档)才当作重新开始。
      silentFor += step
      // 包络跟着自然回落,否则恢复播放时会拿一个虚高的旧包络去比
      rmsEnv = approach(rmsEnv, 0, step, RELEASE)
      if (silentFor > SILENCE_RESET) {
        if (rmsHistory.length) rmsHistory = []
        if (onsets.length) onsets = []
        rmsEnv = 0
        armed = true
        peakSinceHit = 0
        state.bpm = 0
        state.confidence = 0
      }
    }
    state.beats = beatCount
    state.beat = state.hit ? 1 : Math.max(0, state.beat - step * 2.8)

    return state
  }

  return { update, reset, get state() { return state } }
}
