import { describe, it, expect } from 'vitest'
import { createBeatDetector, onsetStat } from './beat.js'

// 造一个只会「按固定 BPM 敲一下」的假 analyser。
// 这条测试就是旧实现的回归钉:2026-11-25 之前同一份数据("120BPM 的鼓点")
// 只判出 10 拍/分 —— 阈值要求能量比近 40 帧均值高 28%,dB 归一化之后永远达不到。
// 拍点判据走的是时域 RMS,所以波形要给出真实的"平铺 + 鼓点"结构。
const SAMPLE_RATE = 48000
const FFT = 2048
const BINS = FFT / 2

function fakeAnalyser({ bpm = 120, kick = 0.06, base = 30, peak = 110, silent = false, freqBase = 120, freqPeak = 230 }) {
  const freq = new Uint8Array(BINS)
  const wave = new Uint8Array(FFT)
  let t = 0
  const gap = 60 / bpm
  const inKick = () => !silent && (t % gap) < kick
  return {
    frequencyBinCount: BINS,
    fftSize: FFT,
    context: { sampleRate: SAMPLE_RATE },
    getByteFrequencyData(out) {
      const v = silent ? 0 : inKick() ? freqPeak : freqBase
      out.fill(0)
      // ≤180Hz 前几个 bin 就是检测器取的低频段
      for (let i = 1; i <= 8; i++) out[i] = v
      return freq
    },
    getByteTimeDomainData(out) {
      // 60Hz 正弦铺底,鼓点时幅度拉大 —— RMS 会跟着跳
      const amp = silent ? 0 : inKick() ? peak : base
      const w = 2 * Math.PI * 62 / SAMPLE_RATE
      for (let i = 0; i < out.length; i++) out[i] = 128 + Math.round(amp * Math.sin(w * i))
      return wave
    },
    advance(dt) { t += dt },
  }
}

function run(detector, an, seconds, fps = 60) {
  const dt = 1 / fps
  for (let i = 0; i < seconds * fps; i++) {
    an?.advance(dt)
    detector.update(dt)
  }
}

describe('共享节拍检测器', () => {
  it('120BPM 的鼓点要判出约 120 拍/分', () => {
    const an = fakeAnalyser({ bpm: 120 })
    const d = createBeatDetector({ getAnalyser: () => an, isPlaying: () => true })
    run(d, an, 30)
    // 30 秒 120BPM ≈ 60 拍;允许 ±15% 的漏/多判
    expect(d.state.beats).toBeGreaterThan(45)
    expect(d.state.beats).toBeLessThan(75)
    expect(d.state.bpm).toBeGreaterThan(100)
    expect(d.state.bpm).toBeLessThan(145)
  })

  it('慢歌 72BPM 不会被判成快歌', () => {
    const an = fakeAnalyser({ bpm: 72, kick: 0.09 })
    const d = createBeatDetector({ getAnalyser: () => an, isPlaying: () => true })
    run(d, an, 40)
    expect(d.state.beats).toBeGreaterThan(30)
    expect(d.state.beats).toBeLessThan(60)
  })

  it('完全没有 analyser 时不造拍子(不再合成 96BPM 假拍)', () => {
    const d = createBeatDetector({ getAnalyser: () => null, isPlaying: () => true })
    for (let i = 0; i < 60 * 10; i++) d.update(1 / 60)
    expect(d.state.beats).toBe(0)
    expect(d.state.beat).toBe(0)
    expect(d.state.live).toBe(false)
  })

  it('静音段(有 analyser 但全为 0)不造拍子', () => {
    const an = fakeAnalyser({ silent: true })
    const d = createBeatDetector({ getAnalyser: () => an, isPlaying: () => true })
    run(d, an, 10)
    expect(d.state.beats).toBe(0)
    expect(d.state.live).toBe(false)
  })

  it('暂停后恢复不拿旧均值误判', () => {
    const an = fakeAnalyser({ bpm: 120 })
    const d = createBeatDetector({ getAnalyser: () => an, isPlaying: () => true })
    run(d, an, 5)
    const before = d.state.beats
    an.advance(3) // 模拟暂停期间时间跳走
    d.update(1 / 60)
    expect(d.state.beats - before).toBeLessThanOrEqual(1)
  })

  it('onsetStat 给出均值和标准差', () => {
    const { avg, sd } = onsetStat([0.2, 0.4, 0.6])
    expect(avg).toBeCloseTo(0.4, 5)
    expect(sd).toBeCloseTo(Math.sqrt(0.08 / 3), 5)
    expect(onsetStat([]).avg).toBe(0)
  })
})
