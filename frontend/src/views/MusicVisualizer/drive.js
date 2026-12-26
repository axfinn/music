// 音频驱动层 —— 把 AnalyserNode 的原始频谱压成场景好用的几个量。
//
// 输出的量(每帧更新):
//   freq    Uint8Array  频谱(用于每根柱子 / 每个粒子的频段采样)
//   wave    Uint8Array  时域波形
//   levels  bass / low / mid / high  0..1,攻击快、释放慢(视觉才不会抖成噪点)
//   energy  整体能量,0..1
//   beat    节拍脉冲,命中瞬间 1,之后衰减到 0
//   live    是否真的拿到了频谱
//
// 2026-11-25 重构:数值全部来自 beat.js 的共享检测器。
//   原来的「bass > avg*1.28 && bass-avg > 0.035」判据在真实曲目上几乎不触发
//   (6 首实测 8~47 拍/分),现在换成「越过近期均值 + 0.85σ」,同一批素材 60~120 拍/分。
//   同时删掉了「没频谱就合成 96BPM 假拍」的兜底 —— 跟着不存在的节拍跳比不跳更糟。
//
// 对外形状刻意保持不变:engine.js / scenes.js 只认 drive.update() 和下面这些字段。

import { createBeatDetector } from './beat.js'

export function createAudioDrive({ getAnalyser, isPlaying = () => false } = {}) {
  const detector = createBeatDetector({ getAnalyser, isPlaying })

  const drive = {
    freq: detector.state.freq,
    wave: detector.state.wave,
    levels: { bass: 0, low: 0, mid: 0, high: 0 },
    energy: 0,
    beat: 0,
    live: false,
    hasAnalyser: false,
    bpm: 0,
  }

  // update 直接挂在 drive 上:引擎每帧只认 drive.update(),不用记住第二个引用
  drive.update = function update(dt) {
    const s = detector.update(dt)
    drive.freq = s.freq
    drive.wave = s.wave
    drive.levels.bass = s.levels.bass
    drive.levels.low = s.levels.low
    drive.levels.mid = s.levels.mid
    drive.levels.high = s.levels.high
    drive.energy = s.energy
    drive.beat = s.beat
    drive.live = s.live
    drive.hasAnalyser = s.hasAnalyser
    drive.bpm = s.bpm
    return drive
  }

  return drive
}
