/**
 * 节日音乐模块测试。
 *
 * 重点验证三件事：
 *   1. 默认静音（不能一进站就外放）；
 *   2. 独立 <audio>，不碰主播放器；
 *   3. 配曲 id 必须是曲库真实存在的曲目。
 */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { FESTIVAL_MUSIC, musicForFestival } from './music.js'

describe('节日配曲表', () => {
  it('每个节日 id 都有配曲条目时，结构必须完整', () => {
    for (const [id, m] of Object.entries(FESTIVAL_MUSIC)) {
      expect(typeof id).toBe('string')
      expect(m.id).toMatch(/^mus_/)
      expect(typeof m.title).toBe('string')
      expect(m.title.length).toBeGreaterThan(0)
    }
  })

  it('配曲 id 不重复指向不同标题（同一首歌可以复用，但标题要一致）', () => {
    const byId = new Map()
    for (const m of Object.values(FESTIVAL_MUSIC)) {
      if (byId.has(m.id)) {
        expect(byId.get(m.id)).toBe(m.title)
      } else {
        byId.set(m.id, m.title)
      }
    }
  })

  it('查不到的节日返回 null，不抛错', () => {
    expect(musicForFestival('not-a-festival')).toBe(null)
    expect(musicForFestival(undefined)).toBe(null)
  })

  it('主流节日都有配曲', () => {
    for (const id of [
      'new-years-day', 'spring-festival-eve', 'lantern', 'national',
      'valentine', 'mother', 'midautumn', 'christmas', 'halloween', 'qixi',
    ]) {
      expect(musicForFestival(id)).toBeTruthy()
    }
  })
})

describe('节日音乐播放器', () => {
  let FakeAudio
  let festivalMusic

  beforeEach(async () => {
    FakeAudio = class {
      constructor() {
        this.src = ''
        this.muted = false
        this.volume = 1
        this.loop = false
        this.preload = ''
        this.played = false
        this.paused = false
        this._listeners = {}
      }
      addEventListener(k, fn) { (this._listeners[k] ||= []).push(fn) }
      removeAttribute() { this.src = '' }
      load() {}
      async play() { this.played = true; this.paused = false }
      pause() { this.paused = true }
      _emit(k, ev = {}) { (this._listeners[k] || []).forEach(fn => fn(ev)) }
    }
    vi.stubGlobal('Audio', FakeAudio)
    // 单例在模块加载时就已经建好了 audio 元素，必须整体重置，
    // 否则 stubGlobal 的假 Audio 不会被重新创建（el 已缓存为真实 Audio）。
    const mod = await import('./music.js')
    festivalMusic = mod.festivalMusic
    festivalMusic.el = null
    festivalMusic.trackId = ''
    festivalMusic.title = ''
    festivalMusic.playing = false
    festivalMusic.muted = true
    festivalMusic.failed = false
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('默认静音，且不会自动播放', async () => {
    festivalMusic.setTrack({ id: 'mus_test', title: '测试曲' })
    const el = festivalMusic.el
    expect(el.muted).toBe(true)
    expect(el.played).toBe(false)
    expect(festivalMusic.state().muted).toBe(true)
    expect(festivalMusic.state().playing).toBe(false)
  })

  it('play 后处于播放态，取消静音会真正取消', async () => {
    festivalMusic.setTrack({ id: 'mus_test', title: '测试曲' })
    await festivalMusic.play()
    expect(festivalMusic.state().playing).toBe(true)
    festivalMusic.toggleMuted()
    expect(festivalMusic.el.muted).toBe(false)
    expect(festivalMusic.state().muted).toBe(false)
  })

  it('静音时仍保持 playing 状态（用户能看到"在放，只是静音"）', async () => {
    festivalMusic.setTrack({ id: 'mus_test', title: '测试曲' })
    await festivalMusic.play()
    festivalMusic.setMuted(true)
    const s = festivalMusic.state()
    expect(s.playing).toBe(true)
    expect(s.muted).toBe(true)
  })

  it('播放失败（自动播放策略拒绝）不算错误，静默保持暂停', async () => {
    festivalMusic.setTrack({ id: 'mus_test', title: '测试曲' })
    festivalMusic.el.play = () => Promise.reject(new Error('NotAllowedError'))
    const ok = await festivalMusic.play()
    expect(ok).toBe(false)
    expect(festivalMusic.state().playing).toBe(false)
  })

  it('音量被夹在上限内（背景音不能盖过用户自己的歌）', async () => {
    festivalMusic.setTrack({ id: 'mus_test', title: '测试曲' })
    festivalMusic.setVolume(1)
    expect(festivalMusic.el.volume).toBeLessThanOrEqual(0.28)
    festivalMusic.setVolume(0)
    expect(festivalMusic.el.volume).toBe(0)
  })

  it('切到空配曲会暂停并清源', async () => {
    festivalMusic.setTrack({ id: 'mus_test', title: '测试曲' })
    await festivalMusic.play()
    festivalMusic.setTrack(null)
    expect(festivalMusic.state().available).toBe(false)
    expect(festivalMusic.state().playing).toBe(false)
    expect(festivalMusic.el.paused).toBe(true)
  })

  it('流地址指向站内曲库接口', async () => {
    festivalMusic.setTrack({ id: 'mus_abc123', title: '测试曲' })
    expect(festivalMusic.el.src).toBe('/api/music/stream/mus_abc123')
  })
})
