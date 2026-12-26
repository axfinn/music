/**
 * 节日音乐：给每个节日配一首"经典曲目"，可播放 / 可静音。
 *
 * 设计原则（都是踩过坑才定下来的）：
 *
 * 1) **绝对不碰主播放器**。
 *    节日音乐是环境音，必须用**独立的 <audio> 元素**。
 *    主播放器 useMediaPlayer 里的 audioEl 一旦被 createMediaElementSource
 *    接管，声音就走 WebAudio 图；如果节日音乐去共用它，会跟用户正在听的歌
 *    抢同一条链路，用户听歌时突然被节日音乐顶掉 —— 极差体验。
 *
 * 2) **默认静音**。
 *    用户来听歌的，不能一进站就外放。默认 muted=true，
 *    只有用户主动点"播放"才出声。
 *
 * 3) **浏览器自动播放策略**。
 *    没有用户手势时 play() 会被拒（NotAllowedError）。
 *    所以音乐必须由用户点击触发，不能在 onMounted 里自动播。
 *
 * 4) **音量克制**。
 *    节日音乐是背景音，默认音量 0.25，不盖过用户自己的歌。
 *
 * 5) **曲目来自站内曲库**，用 /api/music/stream/:id 拉流，
 *    不引入外部音源 —— 站点是自托管开源项目，不能依赖第三方 CDN。
 *    曲目 id 来自曲库真实数据（见 FESTIVAL_MUSIC 注释）。
 */

/** 节日 → 曲目 id（站内曲库真实 id）。找不到曲目就不放音乐，绝不报错。 */
export const FESTIVAL_MUSIC = {
  // 春节 / 除夕 / 元宵 / 小年：新年好、恭喜发财
  'new-years-day': { id: 'mus_e1e39208a41d', title: '新年到' },
  'spring-festival-eve': { id: 'mus_cde4e2681c47', title: '恭喜发财' },
  'lantern': { id: 'mus_cde4e2681c47', title: '恭喜发财' },
  'xiaonian': { id: 'mus_95b3949399a4', title: '好日子' },
  'newyear': { id: 'mus_95b3949399a4', title: '好日子' },
  'newyear-eve': { id: 'mus_10829f9baf1b', title: '烟花易冷' },
  'newyear2': { id: 'mus_95b3949399a4', title: '好日子' },

  // 元旦
  'national': { id: 'mus_d640c5b248d4', title: '掌声响起' },

  // 情人节
  'valentine': { id: 'mus_1ad3c1d81a07', title: '情人' },

  // 妇女节 / 母亲节
  'girls': { id: 'mus_8c07a382e139', title: "妈妈的娜鲁娃" },
  'mother': { id: 'mus_301636ce5494', title: '摇篮曲' },

  // 植树节 / 立春 / 清明 / 立夏
  'arbor': { id: 'mus_c078ec07aaab', title: '追梦赤子心' },
  'lichun': { id: 'mus_95cfd5a8cd88', title: '稻香' },
  'qingming': { id: 'mus_78c911cc1011', title: '清明雨上' },
  'lixia': { id: 'mus_95cfd5a8cd88', title: '稻香' },

  // 愚人节 / 儿童节
  'april-fool': { id: 'mus_c078ec07aaab', title: '追梦赤子心' },
  'childrens': { id: 'mus_5992976f8cf9', title: '小跳蛙' },
  'childrens2': { id: 'mus_5992976f8cf9', title: '小跳蛙' },

  // 端午
  'dragon-boat': { id: 'mus_95cfd5a8cd88', title: '稻香' },

  // 七夕
  'qixi': { id: 'mus_aa8c872aa819', title: '七夕' },

  // 中秋
  'midautumn': { id: 'mus_484c45e6cbee', title: '月圆花好' },

  // 重阳 / 立秋
  'chongyang': { id: 'mus_5a2e13a9e060', title: '菊花台' },
  'liqiu': { id: 'mus_5a2e13a9e060', title: '菊花台' },

  // 万圣节
  'halloween': { id: 'mus_c14dcc4cd2e4', title: '万圣节的一个传说' },

  // 圣诞 / 平安夜 / 跨年
  'christmas-eve': { id: 'mus_c2f494c067cc', title: '圣诞歌' },
  'christmas': { id: 'mus_9d02c0807303', title: '圣诞星' },

  // 腊八 / 立冬 / 冬至
  'laba-festival': { id: 'mus_35a505c4bd56', title: '断桥残雪' },
  'lidong': { id: 'mus_5af375529440', title: '冬日来信' },
  'dongzhi': { id: 'mus_35a505c4bd56', title: '断桥残雪' },

  // 劳动节 / 青年节 / 其它
  'labour': { id: 'mus_c078ec07aaab', title: '追梦赤子心' },
  'youth': { id: 'mus_c078ec07aaab', title: '追梦赤子心' },
  'singles': { id: 'mus_5734ffaa9e3e', title: '雪龙吟' },
  'stpatrick': { id: 'mus_95cfd5a8cd88', title: '稻香' },
  'easter': { id: 'mus_4d126a5a2407', title: '童话' },
  'zhongyuan': { id: 'mus_484c45e6cbee', title: '月圆花好' },
  'longtaitou': { id: 'mus_95b3949399a4', title: '好日子' },
}

/** 节日音乐音量上限（背景音，不能盖过用户自己的歌）。 */
const MAX_VOLUME = 0.28

/** 曲库流地址。 */
function streamUrl(id) {
  return `/api/music/stream/${encodeURIComponent(id)}`
}

/**
 * 节日音乐播放器（单例）。
 *
 * 独立 <audio>，与主播放器完全隔离。
 */
class FestivalMusic {
  constructor() {
    this.el = null
    this.trackId = ''
    this.title = ''
    this.playing = false
    this.muted = true
    this.volume = MAX_VOLUME
    this.failed = false
    this._onEnded = null
    this._onState = null
  }

  _ensure() {
    if (this.el) return this.el
    // 不依赖 window：SSR / node 测试环境下 window 可能不存在，
    // 但 Audio 构造器存在时照样能用（浏览器里 Audio 是全局的）。
    if (typeof Audio === 'undefined') return null
    this.el = new Audio()
    this.el.preload = 'none'
    // 默认静音：用户来听歌，不能一进站就外放。
    this.el.muted = true
    this.el.volume = this.volume
    this.el.loop = true
    this.el.addEventListener('ended', () => {
      this.playing = false
      this._emit()
    })
    this.el.addEventListener('error', () => {
      // 曲目文件缺失/格式不支持：静默放弃，不能在控制台刷错。
      this.failed = true
      this.playing = false
      this._emit()
    })
    return this.el
  }

  _emit() {
    if (typeof this._onState === 'function') this._onState()
  }

  /** 当前状态快照（给 Vue 渲染用）。 */
  state() {
    return {
      available: !!this.trackId,
      playing: this.playing,
      muted: this.muted,
      title: this.title,
      trackId: this.trackId,
      failed: this.failed,
    }
  }

  /**
   * 切换节日。
   * @param {{id: string, title: string}|null} music
   */
  setTrack(music) {
    const id = music?.id || ''
    if (id === this.trackId) return
    this.trackId = id
    this.title = music?.title || ''
    this.failed = false
    this.playing = false
    const el = this._ensure()
    if (!el) return
    if (!id) {
      el.pause()
      el.removeAttribute('src')
      el.load()
      this._emit()
      return
    }
    el.src = streamUrl(id)
    el.load()
    this._emit()
  }

  /**
   * 播放（必须由用户手势触发，否则浏览器会拒绝）。
   * @returns {Promise<boolean>} 是否真的开始播了
   */
  async play() {
    const el = this._ensure()
    if (!el || !this.trackId || this.failed) return false
    try {
      await el.play()
      this.playing = true
      this.failed = false
      this._emit()
      return true
    } catch {
      // 自动播放策略拒绝（没有用户手势）—— 不算错误，静默保持暂停。
      this.playing = false
      this._emit()
      return false
    }
  }

  pause() {
    const el = this._ensure()
    if (!el) return
    el.pause()
    this.playing = false
    this._emit()
  }

  toggle() {
    if (this.playing) {
      this.pause()
      return Promise.resolve(false)
    }
    return this.play()
  }

  /** 静音开关。静音时保留 playing 状态（用户能看到"在放，只是静音"）。 */
  setMuted(muted) {
    this.muted = !!muted
    const el = this._ensure()
    if (el) el.muted = this.muted
    this._emit()
  }

  toggleMuted() {
    this.setMuted(!this.muted)
    return this.muted
  }

  /** 设置音量（自动夹在上限内）。 */
  setVolume(v) {
    const n = Math.min(MAX_VOLUME, Math.max(0, Number(v) || 0))
    this.volume = n
    const el = this._ensure()
    if (el) el.volume = n
    this._emit()
  }

  /** 订阅状态变化。 */
  onState(fn) {
    this._onState = fn
  }

  /** 停止并释放（离开页面时用）。 */
  stop() {
    const el = this.el
    if (el) {
      el.pause()
      el.removeAttribute('src')
      el.load()
    }
    this.playing = false
    this._emit()
  }
}

/** 全局单例。 */
export const festivalMusic = new FestivalMusic()

/**
 * 按节日 id 取配曲。
 * @param {string} festId
 */
export function musicForFestival(festId) {
  return FESTIVAL_MUSIC[festId] || null
}
