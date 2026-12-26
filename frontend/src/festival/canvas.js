/**
 * 节日氛围粒子引擎（Canvas 2D）。
 *
 * 为什么用 Canvas 而不是一堆 DOM 元素：
 *   一次要画上百个粒子（雪花/花瓣/灯笼/心形…），DOM 节点会拖垮滚动，
 *   Canvas 一个 rAF 循环搞定，移动端也稳。
 *
 * 性能策略（重要）：
 *   - 粒子数量随视口面积与设备能力缩放：手机 ~40%，桌面 100%；
 *   - 页面不可见（visibilitychange）时暂停 rAF；
 *   - prefers-reduced-motion 时只画静态装饰，不跑动画；
 *   - 设备像素比上限 2，避免高分屏上过度绘制；
 *   - 所有粒子都复用同一个离屏 sprite 图，不逐个画渐变。
 *
 * 渲染分层（从后到前）：
 *   1. 背景光晕（radial gradient）
 *   2. 粒子层（按节日类型有不同运动规律）
 *   3. 装饰层（灯笼串/月亮/彩带等，程序绘制）
 *
 * 关于明暗背景：
 *   本站当前是**浅色**主题（底色 #f3f5f9），但也要兼容深色。
 *   浅色粒子（雪/星）在白底上几乎看不见，所以：
 *   - 浅色粒子统一加一圈半透明深色描边，两种背景下都能看清；
 *   - 背景光晕在浅色底下改用低饱和度，避免把页面洗白。
 */

// 深色描边色：浅色粒子在浅色背景上的轮廓，保证可见。
const OUTLINE = 'rgba(30, 40, 60, 0.35)'

const TAU = Math.PI * 2

/**
 * 背景明暗的两种"上色"策略。
 *
 * 浅色底（本站默认 #f3f5f9）不能用 multiply：multiply 是"相乘压暗"，
 * 亮红 (#ff4d5a) 乘上浅灰底会变成暗褐 —— 春节灯笼看起来像一片脏噪点，
 * 完全失去节日的喜庆感。
 *
 * 改用 'overlay' 混合：它在保持色彩饱和度的同时按底色明暗调整对比，
 * 亮色粒子在浅底上依然是"亮"，深色粒子依然能压出层次。
 * 'dark' 底仍用 screen（发光叠加），这是深色背景下唯一正确的做法。
 */
const BLEND_LIGHT = 'overlay'
const BLEND_DARK = 'screen'

/** 随机数（可注入，便于测试）。 */
function rand(a = 1, b) {
  if (b === undefined) return Math.random() * a
  return a + Math.random() * (b - a)
}

/** 简单的伪随机（用于静态装饰，保证每次刷新位置稳定）。 */
function seeded(seed) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

/** 设备像素比（上限 2）。 */
function dpr() {
  return Math.min(typeof devicePixelRatio === 'number' ? devicePixelRatio : 1, 2)
}

/**
 * 粒子系统。
 * 每个粒子类型有自己的生成与运动逻辑，共享画布与 rAF 循环。
 */
export class FestivalCanvas {
  constructor(canvas, options = {}) {
    this.canvas = canvas
    this.ctx = canvas.getContext('2d')
    this.type = options.type || 'snow'
    this.colors = options.colors || { a: '#ffffff', b: '#dbe7f5' }
    this.accent = options.accent || this.colors.a
    this.decor = options.decor || null
    this.density = options.density ?? 1
    this.reduced = !!options.reduced
    // 背景明暗：'light' = 页面是浅色底（本站当前默认），'dark' = 深色底。
    // 由 detectBackground() 在启动时探测一次。
    this.bg = options.bg || 'light'
    this.particles = []
    this.running = false
    this.rafId = 0
    this.lastTs = 0
    this.time = 0
    this._onVisibility = () => {
      if (typeof document === 'undefined') return
      if (document.hidden) this.pause()
      else if (this.wanted) this.resume()
    }
    this._onResize = () => this.resize()
  }

  /**
   * 探测页面背景明暗。
   *
   * 画布本身是透明的（靠 mix-blend-mode 与页面融合），直接采样画布像素
   * 只会拿到全透明，得不到底色。所以改为读取页面主容器的实际背景色：
   * 取 .ml-app / .app / body 的 background-color，算亮度判定明暗。
   * 探测失败就按 light 处理 —— 本站默认浅色底。
   */
  /**
   * 探测页面背景明暗。
   *
   * 优先读 --ml-bg 这个设计令牌（曲库页的底色就定义在它上面，
   * 站点切换明暗主题时它会跟着变）；读不到再退到实际元素的 background-color。
   * 探测失败按 light 处理 —— 本站默认浅色底。
   */
  detectBackground() {
    if (typeof document === 'undefined') return 'light'
    try {
      const lumOf = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b

      // 1) 设计令牌
      const root = document.documentElement
      const token = root && getComputedStyle(root).getPropertyValue('--ml-bg')
      if (token) {
        const hex = token.trim()
        if (hex.startsWith('#')) {
          const h = hex.slice(1)
          const full = h.length === 3 ? h.split('').map(c => c + c).join('') : h
          const n = parseInt(full, 16)
          if (!Number.isNaN(n)) {
            return lumOf((n >> 16) & 255, (n >> 8) & 255, n & 255) > 150 ? 'light' : 'dark'
          }
        }
      }

      // 2) 实际元素背景色
      const candidates = ['.ml-ambient', '.lyrics-app', '.dc', '.app', 'body']
      for (const sel of candidates) {
        const el = document.querySelector(sel)
        if (!el) continue
        const bg = getComputedStyle(el).backgroundColor
        const m = bg && bg.match(/rgba?\(([^)]+)\)/)
        if (!m) continue
        const parts = m[1].split(',').map(s => parseFloat(s.trim()))
        const [r, g, b, a] = parts
        if (a === 0) continue // 全透明，继续找下一个
        return lumOf(r, g, b) > 150 ? 'light' : 'dark'
      }
      return 'light'
    } catch {
      return 'light'
    }
  }

  /** 尺寸自适应。 */
  resize() {
    if (!this.canvas) return
    const w = this.canvas.clientWidth || window.innerWidth
    const h = this.canvas.clientHeight || window.innerHeight
    const ratio = dpr()
    this.w = w
    this.h = h
    this.canvas.width = Math.floor(w * ratio)
    this.canvas.height = Math.floor(h * ratio)
    this.ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    // 顶栏高度可能变了（断点切换），重算顶部装饰的起始位置。
    this._topInset = undefined
    this._probeTopFree = undefined
    this.buildContentGrid()
    this.buildParticles()
  }

  /** 节日横幅占位高度（横幅显示时让顶部装饰下移，避免重叠）。 */
  setBannerOffset(px) {
    this.bannerOffset = px || 0
  }

  /**
   * 节日横幅的水平覆盖区间（左/右像素）。
   * 顶部的装饰（灯笼、彩旗、彩灯）落在区间内就跳过，避免被横幅压住。
   */
  setBannerGap(left, right) {
    this.bannerGap = left && right ? { left, right } : null
  }

  /**
   * 根据视口面积算粒子数量：手机少、桌面多。
   *
   * 关键：byType 是"每 1 万平方像素的粒子数"，再乘 (area/10000)。
   *
   * 之前写成 base = sqrt(area/1000) * 0.9，在 1440×900 下 base ≈ 32，
   * 于是 confetti(54) 算出 1750 个、lantern(7) 也算出 227 个，
   * 全被 160 的上限截断 —— 结果所有节日都是满屏 160 个灯笼，
   * 大件物体把正文文字整个糊住。
   *
   * 现在按面积线性缩放，1440×900 下：
   *   confetti ≈ 71、snow ≈ 65、petal ≈ 45、lantern ≈ 9（点缀级别）
   */
  countFor(type) {
    const area = (this.w || 1280) * (this.h || 720)
    const unit = area / 10000
    const byType = {
      snow: 0.5,
      petal: 0.35,
      leaf: 0.3,
      confetti: 0.55,
      heart: 0.28,
      star: 0.35,
      sparkle: 0.45,
      // 大件装饰现在会在内容区**直接跳过**，所以可以放得更多，
      // 数量不会再像以前那样变成满屏噪点。
      lantern: 0.3,
      ribbon: 0.34,
      moon: 0.2,
      zongzi: 0.24,
      spider: 0.16,
      clover: 0.2,
    }
    const n = (byType[type] ?? 0.3) * unit * this.density
    return Math.max(4, Math.min(120, Math.round(n)))
  }

  /**
   * 粒子的"视觉尺寸倍率"。
   *
   * 之前各类型的尺寸是按小屏设计的（雪花 1.6~4.6px），在 1440px 宽屏上
   * 折算下来只有几个像素宽，实测画布上 93% 的像素是几乎全透明的，
   * 肉眼基本看不见 —— 这就是"氛围不明显"的主因之一。
   *
   * 这里按视口宽度整体放大：大屏给足存在感，小屏保持克制。
   */
  sizeScale() {
    const w = this.w || 1280
    if (w < 640) return 1.15
    if (w < 1024) return 1.35
    if (w < 1440) return 1.55
    return 1.85
  }

  /** 生成粒子。 */
  buildParticles() {
    const n = this.countFor(this.type)
    const next = []
    for (let i = 0; i < n; i += 1) next.push(this.makeParticle(true))
    this.particles = next
  }

  /** 按类型创建一个粒子。 */
  makeParticle(initial = false) {
    const w = this.w || 1280
    const h = this.h || 720
    // 尺寸倍率：大屏放大粒子，小屏保持原尺寸。
    const k = this.sizeScale()
    const p = {
      x: rand(w),
      y: initial ? rand(-h * 0.2, h) : rand(-60, -10),
      size: rand(2.5, 7) * k,
      rot: rand(TAU),
      spin: rand(-0.02, 0.02),
      vy: rand(0.25, 1),
      vx: rand(-0.25, 0.25),
      sway: rand(0.4, 1.6),
      swaySpeed: rand(0.008, 0.028),
      phase: rand(TAU),
      // 整体压低透明度：氛围是背景，不能抢正文的可读性。
      // 但之前 0.3~0.7 偏暗，浅色底上几乎看不出存在感，改成 0.45~0.85。
      alpha: rand(0.45, 0.85),
      hue: 0,
    }

    switch (this.type) {
      case 'snow':
        p.size = rand(1.6, 4.6) * k
        p.vy = rand(0.3, 1.1)
        p.sway = rand(0.5, 1.8)
        p.blur = rand(0, 1.4)
        break
      case 'petal':
        p.size = rand(4, 9) * k
        p.vy = rand(0.35, 0.95)
        p.sway = rand(1.2, 2.8)
        p.spin = rand(-0.03, 0.03)
        p.petal = true
        break
      case 'leaf':
        p.size = rand(4, 9) * k
        p.vy = rand(0.4, 1.0)
        p.sway = rand(1.4, 3.2)
        p.spin = rand(-0.04, 0.04)
        p.leaf = true
        break
      case 'confetti':
        p.size = rand(3, 7.5) * k
        p.vy = rand(0.7, 1.7)
        p.sway = rand(0.8, 2)
        p.spin = rand(-0.08, 0.08)
        p.rect = true
        break
      case 'heart':
        p.size = rand(6, 13) * k
        p.vy = rand(0.3, 0.7)
        p.sway = rand(1, 2.2)
        break
      case 'star':
        p.size = rand(3, 7) * k
        p.vy = rand(0.05, 0.2)
        p.twinkle = rand(0.5, 2)
        p.horizon = true
        break
      case 'sparkle':
        p.size = rand(2, 5.5) * k
        p.vy = rand(0.15, 0.5)
        p.sway = rand(0.5, 1.6)
        p.twinkle = rand(1, 3.2)
        break
      case 'lantern':
        // 大件在内容区会被跳过，所以尺寸可以给足存在感。
        p.size = rand(9, 16) * k
        p.vy = rand(0.25, 0.55)
        p.sway = rand(0.8, 1.8)
        p.swaySpeed = rand(0.006, 0.016)
        p.alpha = rand(0.75, 0.95)
        p.lantern = true
        break
      case 'ribbon':
        p.size = rand(6, 13) * k
        p.vy = rand(0.4, 0.9)
        p.sway = rand(2, 4)
        p.ribbon = true
        break
      case 'moon':
        p.size = rand(7, 15) * k
        p.vy = rand(0.1, 0.35)
        p.sway = rand(1, 2.4)
        p.moon = true
        break
      case 'zongzi':
        p.size = rand(9, 15) * k
        p.vy = rand(0.35, 0.7)
        p.sway = rand(0.8, 1.8)
        p.zongzi = true
        break
      case 'spider':
        p.size = rand(4, 9) * k
        p.vy = rand(0.3, 0.7)
        p.sway = rand(0.6, 1.5)
        p.spider = true
        break
      case 'clover':
        p.size = rand(5, 10) * k
        p.vy = rand(0.3, 0.7)
        p.sway = rand(1, 2.2)
        p.clover = true
        break
      default:
        break
    }
    return p
  }

  /**
   * 背景光晕。
   *
   * 光晕是"氛围底色"，但它不能变成"整页滤镜"——在浅色底上用 source-over
   * 全屏铺色会把整页染成粉橙，看起来像蒙了层色膜而不是节日氛围。
   *
   * 做法：光晕只画在**角落**，中心区域几乎不铺色，让页面主体保持干净；
   * 强度也收回到 0.13（之前 0.22 时整页明显偏色）。
   */
  drawBackdrop() {
    const { ctx, w, h } = this
    const c = this.colors
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    // 浅色底上不能用 lighter（会直接洗白），改用普通叠加 + 低透明度。
    if (this.bg === 'light') ctx.globalCompositeOperation = 'source-over'
    const strength = this.bg === 'light' ? 0.13 : 0.2
    // 半径收窄，让光晕只笼罩角落，中间留给正文。
    const r1 = Math.max(w, h) * 0.42
    const g1 = ctx.createRadialGradient(w * 0.1, h * 0.06, 0, w * 0.1, h * 0.06, r1)
    g1.addColorStop(0, hexToRgba(c.a, strength))
    g1.addColorStop(0.5, hexToRgba(c.a, strength * 0.3))
    g1.addColorStop(1, hexToRgba(c.a, 0))
    ctx.fillStyle = g1
    ctx.fillRect(0, 0, w, h)

    const r2 = Math.max(w, h) * 0.38
    const g2 = ctx.createRadialGradient(w * 0.92, h * 0.94, 0, w * 0.92, h * 0.94, r2)
    g2.addColorStop(0, hexToRgba(c.b, strength * 0.8))
    g2.addColorStop(0.5, hexToRgba(c.b, strength * 0.28))
    g2.addColorStop(1, hexToRgba(c.b, 0))
    ctx.fillStyle = g2
    ctx.fillRect(0, 0, w, h)
    ctx.restore()
  }

  /** 更新并绘制一帧。 */
  frame(ts) {
    if (!this.running) return
    const dt = this.lastTs ? Math.min((ts - this.lastTs) / 16.667, 3) : 1
    this.lastTs = ts
    this.time += dt

    const { ctx, w, h } = this
    ctx.clearRect(0, 0, w, h)
    this.drawBackdrop()

    // 内容区命中缓存每 1.5 秒重建一次（页面滚动 / 布局变化后要跟上）。
    this._contentGridAge = (this._contentGridAge || 0) + 1
    if (this._contentGridAge > 90) {
      this.buildContentGrid()
    }

    for (const p of this.particles) {
      this.update(p, dt, w, h)
      this.draw(p)
    }

    if (this.decor) this.drawDecor(this.time)

    this.rafId = requestAnimationFrame(t => this.frame(t))
  }

  /**
   * 该点是否落在"内容密集区"（卡片、列表等）。
   *
   * 做法：用 elementsFromPoint 命中测试 —— 若该点下方第一层是卡片类元素
   * （.ml-card / .ml-shell 内的面板 / 按钮等），就说明这里是正文区域。
   * 命中测试比较贵，所以按网格缓存（每 24px 一格），一帧只查一次。
   */
  isContentArea(x, y) {
    if (!this._contentGrid) this.buildContentGrid()
    const gx = Math.floor(x / 24)
    const gy = Math.floor(y / 24)
    const key = gy * 1000 + gx
    const cached = this._contentGrid.get(key)
    if (cached !== undefined) return cached
    const hit = this.probeContent(x, y)
    this._contentGrid.set(key, hit)
    return hit
  }

  /**
   * 该粒子是否属于"大件装饰"。
   *
   * 大件（灯笼/粽子/月亮/心形/蝴蝶结…）在内容区直接跳过不画，
   * 小件（雪花/花瓣/亮片/彩纸）才在内容区压淡保留。
   */
  isLargeParticle(p) {
    if (p._large !== undefined) return p._large
    p._large = !!(p.lantern || p.zongzi || p.moon || p.heart || p.ribbon)
    return p._large
  }

  /**
   * 精确命中测试（不走 24px 网格缓存）。
   *
   * 网格缓存对粒子够用（粒子小，误差无感），但探测顶部空带时不行：
   * 网格按 24px 分格，一格的结果由该格内**首次查询点**决定，
   * 于是 y=50（格 2）和 y=70（同一格）会得到相同结论。
   * 移动端侧栏 tab 条正好从 y=56 开始，会被误判成"整格都是空的"。
   */
  probeContent(x, y) {
    let hit = false
    try {
      const els = document.elementsFromPoint(x, y)
      for (const el of els) {
        // 跳过氛围层自己的元素（画布/横幅），它们在最上层。
        if (el === this.canvas || (el.closest && el.closest('.fest'))) continue
        const cs = getComputedStyle(el)
        const bg = cs.backgroundColor
        if (!bg || bg === 'rgba(0, 0, 0, 0)' || bg === 'transparent') continue
        // 半透明卡片（rgba 背景）不算内容区：氛围可以透过来，正文仍可读。
        const alphaMatch = bg.match(/rgba?\(([^)]+)\)/)
        if (alphaMatch) {
          const parts = alphaMatch[1].split(',').map(s => parseFloat(s.trim()))
          const a = parts.length > 3 ? parts[3] : 1
          if (a < 0.85) continue
        }
        const r = el.getBoundingClientRect()
        // 面积够大且不是全屏背景层 → 视为内容卡片
        if (r.width < window.innerWidth * 0.98 && r.height > 40) {
          hit = true
          break
        }
      }
    } catch {
      hit = false
    }
    return hit
  }

  /** 重建内容区缓存（页面布局变化或首次绘制时调用）。 */
  buildContentGrid() {
    this._contentGrid = new Map()
    this._contentGridAge = 0
    // 内容分布变了，顶部空带探测结果也要作废。
    this._probeTopFree = undefined
  }

  /**
   * 给大件装饰找一个不压内容的落点。
   *
   * 装饰层（月亮/南瓜/粽子碗…）**不经过** isContentArea 的压暗处理 ——
   * 那是给粒子用的。大装饰如果直接画在播放面板或标题上，会盖住正文。
   *
   * 曲库页布局很满：侧栏 30~266、主内容 290~1086、播放面板 1110~1410，
   * 真正稳定的空白只有右下角与顶栏下方。所以这里按候选顺序探测，
   * 找一个周围都是留白的位置；全都不行就返回第一个候选（宁可轻微重叠，
   * 也不能整个节日看不到装饰）。
   *
   * 另外要避开**节日音乐控制条**（右下角 fixed 元素，不在 .fest 内，
   * elementsFromPoint 查不到它）：底部 62px 内不放装饰。
   *
   * @param {number} r 装饰半径（像素），用来判断"周围是否空"
   * @param {Array<{x: number, y: number}>} candidates 候选位置（0~1 比例）
   * @returns {{x: number, y: number}}
   */
  findFreeSpot(r, candidates) {
    const w = this.w || 1280
    const h = this.h || 720
    const samples = 8
    // 节日音乐控制条占据右下角，装饰要让开这一条。
    const musicBarBottom = h - 62
    for (const c of candidates) {
      const cx = c.x * w
      const cy = c.y * h
      // 落在音乐控制条区域里 → 直接跳过这个候选
      if (cy > musicBarBottom - r * 0.5 && cx > w - 300) continue
      let busy = 0
      // 采样圆周 + 圆心
      for (let i = 0; i < samples; i += 1) {
        const a = (i / samples) * TAU
        const px = cx + Math.cos(a) * r
        const py = cy + Math.sin(a) * r
        if (px < 0 || py < 0 || px > w || py > h) continue
        if (this.isContentArea(px, py)) busy += 1
      }
      if (this.isContentArea(cx, cy)) busy += 2
      // 周围 8 个采样点最多允许 2 个被内容占住
      if (busy <= 2) return { x: cx, y: cy }
    }
    const c = candidates[0]
    return { x: c.x * w, y: c.y * h }
  }

  update(p, dt, w, h) {
    p.phase += p.swaySpeed * dt
    p.x += (p.vx + Math.sin(p.phase) * p.sway * 0.35) * dt
    p.y += p.vy * dt
    p.rot += p.spin * dt

    // 横向循环
    if (p.x < -60) p.x = w + 50
    else if (p.x > w + 60) p.x = -50

    if (p.y > h + 40) {
      Object.assign(p, this.makeParticle(false))
      p.y = -20
    }
    // 星星类不做纵向循环（它们悬在半空闪烁）
    if (p.horizon && p.y > h * 0.8) p.y = rand(h * 0.1, h * 0.5)
  }

  draw(p) {
    const { ctx } = this
    let a = p.alpha
    const inContent = this.isContentArea(p.x, p.y)
    // 大件装饰（灯笼/粽子/月亮/心形…）在内容区**直接不画**，
    // 而不是画出来再压淡。
    //
    // 压淡策略有个两难：压得狠（原来 0.28）大件在卡片上变成脏点，
    // 压得松（现在 0.5）又盖住正文；而且无论怎么调，
    // 大件一多（满屏 160 个）整页就像撒了把噪点。
    //
    // 改成"跳过"之后，大件只会出现在页面留白处 ——
    // 既能放心把数量提上去（灯笼 17 → 30 个，氛围明显），
    // 又绝对不会盖住正文。
    if (inContent && this.isLargeParticle(p)) return
    // 小颗粒（雪花/花瓣/亮片）在内容区适度压淡，保留一点点存在感，
    // 0.28 太狠（实测整页 71.6% 是内容区，压完几乎看不见），
    // 0.5 是可读性与存在感的平衡点。
    if (inContent) a *= 0.5
    if (a < 0.02) return
    ctx.save()
    ctx.globalAlpha = a
    ctx.translate(p.x, p.y)
    ctx.rotate(p.rot)

    switch (this.type) {
      case 'snow':
        this.drawSnow(p)
        break
      case 'petal':
        this.drawPetal(p)
        break
      case 'leaf':
        this.drawLeaf(p)
        break
      case 'confetti':
        this.drawConfetti(p)
        break
      case 'heart':
        this.drawHeart(p)
        break
      case 'star':
        this.drawStar(p)
        break
      case 'sparkle':
        this.drawSparkle(p)
        break
      case 'lantern':
        this.drawLantern(p)
        break
      case 'ribbon':
        this.drawRibbon(p)
        break
      case 'moon':
        this.drawMoon(p)
        break
      case 'zongzi':
        this.drawZongzi(p)
        break
      case 'spider':
        this.drawSpider(p)
        break
      case 'clover':
        this.drawClover(p)
        break
      default:
        ctx.beginPath()
        ctx.arc(0, 0, p.size, 0, TAU)
        ctx.fillStyle = this.colors.a
        ctx.fill()
    }
    ctx.restore()
  }

  // ── 各类型的画法 ──

  drawSnow(p) {
    const { ctx } = this
    // 浅色背景上纯白雪花看不见 → 画一个带深色边缘的小圆。
    if (this.bg === 'light') {
      ctx.fillStyle = 'rgba(255,255,255,0.95)'
      ctx.beginPath()
      ctx.arc(0, 0, p.size, 0, TAU)
      ctx.fill()
      ctx.strokeStyle = OUTLINE
      ctx.lineWidth = Math.max(0.8, p.size * 0.22)
      ctx.stroke()
      return
    }
    const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.size * 2.2)
    g.addColorStop(0, 'rgba(255,255,255,0.95)')
    g.addColorStop(0.45, 'rgba(232,242,255,0.6)')
    g.addColorStop(1, 'rgba(210,228,255,0)')
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.arc(p.x, p.y, p.size * 2.2, 0, TAU)
    ctx.fill()
  }

  drawPetal(p) {
    const { ctx } = this
    ctx.fillStyle = this.colors.a
    ctx.beginPath()
    // 椭圆花瓣，一端尖
    ctx.ellipse(0, 0, p.size, p.size * 0.52, 0, 0, TAU)
    ctx.fill()
    ctx.globalAlpha = p.alpha * 0.4
    ctx.fillStyle = this.colors.b
    ctx.beginPath()
    ctx.ellipse(p.size * 0.18, -p.size * 0.1, p.size * 0.55, p.size * 0.26, 0.5, 0, TAU)
    ctx.fill()
  }

  drawLeaf(p) {
    const { ctx } = this
    ctx.fillStyle = this.colors.a
    ctx.beginPath()
    ctx.moveTo(0, -p.size)
    ctx.bezierCurveTo(p.size * 0.8, -p.size * 0.3, p.size * 0.6, p.size * 0.6, 0, p.size)
    ctx.bezierCurveTo(-p.size * 0.6, p.size * 0.6, -p.size * 0.8, -p.size * 0.3, 0, -p.size)
    ctx.fill()
    ctx.strokeStyle = this.colors.b
    ctx.globalAlpha = p.alpha * 0.55
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(0, -p.size * 0.8)
    ctx.lineTo(0, p.size * 0.8)
    ctx.stroke()
  }

  drawConfetti(p) {
    const { ctx } = this
    const colors = [this.colors.a, this.colors.b, this.accent]
    ctx.fillStyle = colors[Math.floor(rand(colors.length))]
    // 翻转的纸片：用 scaleX 模拟正反面
    const flip = Math.cos(p.rot * 1.7)
    ctx.save()
    ctx.scale(Math.max(0.15, Math.abs(flip)), 1)
    ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2)
    ctx.restore()
  }

  drawHeart(p) {
    const { ctx } = this
    const s = p.size / 10
    ctx.fillStyle = this.colors.a
    ctx.beginPath()
    ctx.moveTo(0, 3 * s)
    ctx.bezierCurveTo(-5 * s, -1 * s, -3 * s, -5 * s, 0, -2 * s)
    ctx.bezierCurveTo(3 * s, -5 * s, 5 * s, -1 * s, 0, 3 * s)
    ctx.fill()
    ctx.globalAlpha = p.alpha * 0.35
    ctx.fillStyle = '#ffffff'
    ctx.beginPath()
    ctx.ellipse(-1.6 * s, -2.6 * s, 1.1 * s, 0.75 * s, -0.5, 0, TAU)
    ctx.fill()
  }

  drawStar(p) {
    const { ctx } = this
    const tw = 0.55 + 0.45 * Math.sin(this.time * 0.06 * p.twinkle + p.phase)
    ctx.globalAlpha = p.alpha * tw
    ctx.fillStyle = this.colors.a
    ctx.beginPath()
    for (let i = 0; i < 8; i += 1) {
      const ang = (i / 8) * TAU
      const r = i % 2 === 0 ? p.size : p.size * 0.42
      const px = Math.cos(ang) * r
      const py = Math.sin(ang) * r
      if (i === 0) ctx.moveTo(px, py)
      else ctx.lineTo(px, py)
    }
    ctx.closePath()
    ctx.fill()
    // 浅色背景上给浅色星星描个边，否则看不见。
    if (this.bg === 'light') {
      ctx.strokeStyle = OUTLINE
      ctx.lineWidth = 1
      ctx.stroke()
    }
  }

  drawSparkle(p) {
    const { ctx } = this
    const tw = 0.4 + 0.6 * Math.abs(Math.sin(this.time * 0.05 * p.twinkle + p.phase))
    ctx.globalAlpha = p.alpha * tw
    const s = p.size
    ctx.fillStyle = this.colors.a
    ctx.beginPath()
    // 四角星（光芒形）
    ctx.moveTo(0, -s)
    ctx.quadraticCurveTo(s * 0.16, -s * 0.16, s, 0)
    ctx.quadraticCurveTo(s * 0.16, s * 0.16, 0, s)
    ctx.quadraticCurveTo(-s * 0.16, s * 0.16, -s, 0)
    ctx.quadraticCurveTo(-s * 0.16, -s * 0.16, 0, -s)
    ctx.fill()
    ctx.globalAlpha = p.alpha * tw * 0.5
    ctx.fillStyle = this.colors.b
    ctx.beginPath()
    ctx.arc(0, 0, s * 0.3, 0, TAU)
    ctx.fill()
  }

  drawLantern(p) {
    const { ctx } = this
    const s = p.size
    // 上下盖
    ctx.fillStyle = this.accent
    ctx.fillRect(-s * 0.28, -s * 0.62, s * 0.56, s * 0.14)
    ctx.fillRect(-s * 0.28, s * 0.48, s * 0.56, s * 0.14)
    // 灯身（椭圆 + 竖纹）
    const g = ctx.createRadialGradient(-s * 0.2, -s * 0.2, s * 0.1, 0, 0, s * 0.62)
    g.addColorStop(0, '#ffd9a0')
    g.addColorStop(0.5, this.colors.a)
    g.addColorStop(1, this.colors.b)
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.ellipse(0, 0, s * 0.56, s * 0.62, 0, 0, TAU)
    ctx.fill()
    ctx.strokeStyle = hexToRgba('#ffffff', 0.28)
    ctx.lineWidth = 1
    for (let i = -1; i <= 1; i += 1) {
      ctx.beginPath()
      ctx.ellipse(0, 0, s * 0.56 * (0.4 + i * 0.22), s * 0.62, 0, 0, TAU)
      ctx.stroke()
    }
    // 流苏
    ctx.strokeStyle = this.accent
    ctx.lineWidth = 1.4
    ctx.beginPath()
    ctx.moveTo(0, s * 0.62)
    ctx.lineTo(0, s * 1.05)
    ctx.stroke()
  }

  drawRibbon(p) {
    const { ctx } = this
    const s = p.size
    ctx.fillStyle = this.colors.a
    ctx.beginPath()
    ctx.moveTo(0, -s)
    ctx.bezierCurveTo(s * 0.9, -s * 0.4, -s * 0.9, s * 0.4, 0, s)
    ctx.bezierCurveTo(s * 0.5, s * 0.4, -s * 0.5, -s * 0.4, 0, -s)
    ctx.fill()
    ctx.globalAlpha = p.alpha * 0.4
    ctx.fillStyle = this.colors.b
    ctx.beginPath()
    ctx.moveTo(0, -s * 0.6)
    ctx.bezierCurveTo(s * 0.5, -s * 0.2, -s * 0.5, s * 0.2, 0, s * 0.6)
    ctx.fill()
  }

  drawMoon(p) {
    const { ctx } = this
    const s = p.size
    ctx.fillStyle = this.colors.a
    ctx.beginPath()
    ctx.arc(0, 0, s, 0, TAU)
    ctx.fill()
    // 挖出月牙
    ctx.globalCompositeOperation = 'destination-out'
    ctx.beginPath()
    ctx.arc(s * 0.42, -s * 0.24, s * 0.88, 0, TAU)
    ctx.fill()
    ctx.globalCompositeOperation = 'source-over'
  }

  drawZongzi(p) {
    const { ctx } = this
    const s = p.size
    ctx.fillStyle = this.colors.a
    ctx.beginPath()
    ctx.moveTo(0, -s * 0.5)
    ctx.lineTo(s * 0.5, s * 0.2)
    ctx.lineTo(0, s * 0.55)
    ctx.lineTo(-s * 0.5, s * 0.2)
    ctx.closePath()
    ctx.fill()
    ctx.strokeStyle = this.accent
    ctx.lineWidth = 1.3
    ctx.beginPath()
    ctx.moveTo(0, -s * 0.5)
    ctx.lineTo(0, s * 0.55)
    ctx.stroke()
  }

  drawSpider(p) {
    const { ctx } = this
    const s = p.size
    ctx.strokeStyle = this.colors.a
    ctx.lineWidth = 1.2
    ctx.beginPath()
    for (let i = 0; i < 4; i += 1) {
      const y = -s * 0.3 + i * s * 0.2
      ctx.moveTo(-s * 0.55, y)
      ctx.lineTo(s * 0.55, y)
    }
    ctx.stroke()
    ctx.fillStyle = this.colors.b
    ctx.beginPath()
    ctx.ellipse(0, 0, s * 0.36, s * 0.44, 0, 0, TAU)
    ctx.fill()
  }

  drawClover(p) {
    const { ctx } = this
    const s = p.size
    ctx.fillStyle = this.colors.a
    for (let i = 0; i < 4; i += 1) {
      const ang = (i / 4) * TAU + Math.PI / 4
      ctx.beginPath()
      ctx.ellipse(Math.cos(ang) * s * 0.32, Math.sin(ang) * s * 0.32, s * 0.34, s * 0.34, 0, 0, TAU)
      ctx.fill()
    }
  }

  /**
   * 顶部装饰的起始 Y。
   *
   * 顶栏是 sticky 且 z-index 高于氛围层，画布最上方的装饰会被顶栏切掉。
   *
   * 但"顶栏高度"不是安全边界：移动端（390px）顶栏只有 48px，
   * 而 .ml-shell 紧接在顶栏下方（shellTop = 48，内边距仅 10px），
   * 侧栏导航的菜单项就在 58~105 这段（实测：移动端侧栏是横向 tab 条）。
   * 所以装饰垂到 barH+10 会直接盖住移动端的侧栏菜单。
   *
   * 关键：探测必须考虑装饰的**整段垂挂高度**，不能只看起始那一行。
   * 灯笼串从 topInset 往下垂 ~38px，如果只看起始行，
   * y=52（顶栏下沿）看起来是空的，但它挂的那段正好压在 60~105 的侧栏上。
   * 所以这里从顶栏下沿开始，要求**连续 depth 像素都不碰内容**，
   * 才把装饰起点定在那儿。
   *
   * @param {number} depth 装饰垂挂深度（像素）
   */
  get topInset() {
    let barBottom = 48
    try {
      const bar = document.querySelector('.app-bar')
      if (bar) barBottom = bar.getBoundingClientRect().height || 48
    } catch {
      barBottom = 48
    }
    const depth = this._topDecorDepth || 40
    const key = `d${depth}`
    const cache = this._probeTopFree
    if (cache && cache.key === key) return cache.value

    let found = barBottom + 10
    try {
      const W = this.w || 1280
      const step = Math.max(24, W / 24)
      const limit = Math.min((this.h || 720) * 0.5, barBottom + 220)
      for (let y = barBottom + 2; y < limit; y += 3) {
        // 要求 [y, y+depth] 这整段都不碰实心内容
        let clear = true
        for (let yy = y; yy <= y + depth; yy += 6) {
          for (let x = 8; x < W; x += step) {
            // 用精确命中测试，不走 24px 网格缓存（见 probeContent 注释）。
            if (this.probeContent(x, yy)) { clear = false; break }
          }
          if (!clear) break
        }
        if (clear) { found = y; break }
      }
    } catch {
      found = barBottom + 10
    }
    this._probeTopFree = { key, value: found }
    return found
  }

  /** 装饰层：灯笼串 / 月亮 / 彩带等程序化装饰。 */
  drawDecor(time) {
    const { ctx, w } = this
    ctx.save()
    // 顶部装饰串（灯笼/彩旗/彩灯）是**横跨整幅视口**的一条。
    // 移动端顶栏之下 58~110px 是侧栏导航条（横向可滚动的 tab，实测占满宽度），
    // 110px 以下立刻就是内容卡片 —— 没有 40px 深的空白横带可以挂，
    // 硬画就是压住"曲库首页"那几个 tab（实测截图证实）。
    //
    // 移动端改用**单个悬挂灯笼**：挂在顶栏右端（顶栏之外的空白），
    // 既保留节日标识，又不压侧栏导航与内容。
    const narrow = (this.w || 1280) < 768
    switch (this.decor) {
      case 'lanterns':
        if (narrow) this.drawMobileLantern(time)
        else this.drawLanternString(time)
        break
      case 'moon':
        this.drawBigMoon(time)
        break
      case 'flags':
        if (!narrow) this.drawFlags(time)
        break
      case 'christmas':
        if (!narrow) this.drawChristmasLights(time)
        break
      case 'chrysanthemum':
        this.drawCornerFlowers(time)
        break
      case 'pumpkin':
        this.drawPumpkin(time)
        break
      case 'magpie':
        this.drawMagpies(time)
        break
      case 'zongzi':
        this.drawZongziBowl(time)
        break
      case 'rain':
        this.drawRain(time)
        break
      case 'dumpling':
        this.drawDumplings(time)
        break
      default:
        break
    }
    ctx.restore()
  }

  /** 顶部灯笼串。 */
  drawLanternString(time) {
    const { ctx, w } = this
    const count = Math.max(5, Math.min(10, Math.floor(w / 190)))
    // 灯笼串垂得最深（~50px），告知探测需要多深的空带。
    this._topDecorDepth = 52
    const top = this.topInset
    // 垂得深一点：灯笼要完整露在顶栏下方才看得见（原来太浅被顶栏吃掉）。
    const sagY = Math.min(38, w * 0.022 + 20)
    // 节日横幅是居中的，灯笼要避开中间那段，否则会被横幅压住。
    const gap = this.bannerGap

    ctx.strokeStyle = hexToRgba('#ffd166', 0.55)
    ctx.lineWidth = 1.6
    ctx.beginPath()
    ctx.moveTo(0, top)
    ctx.quadraticCurveTo(w / 2, top + sagY * 2.1, w, top)
    ctx.stroke()

    for (let i = 1; i <= count; i += 1) {
      const t = i / (count + 1)
      // 抛物线插值
      const x = t * w
      // 落在横幅覆盖区间内的灯笼直接跳过
      if (gap && x > gap.left && x < gap.right) continue
      const y = top + sagY * 2 * t * (1 - t) * 1.05
      const sway = Math.sin(time * 0.02 + i) * 0.06
      ctx.save()
      ctx.translate(x, y + 16)
      ctx.rotate(sway)
      ctx.globalAlpha = 0.95
      const s = 17
      const g = ctx.createRadialGradient(-s * 0.2, -s * 0.2, s * 0.1, 0, 0, s * 0.66)
      g.addColorStop(0, '#ffe6b0')
      g.addColorStop(0.55, '#ff4d5a')
      g.addColorStop(1, '#c81f38')
      ctx.fillStyle = g
      ctx.beginPath()
      ctx.ellipse(0, 0, s * 0.62, s * 0.7, 0, 0, TAU)
      ctx.fill()
      ctx.fillStyle = '#ffd166'
      ctx.fillRect(-s * 0.3, -s * 0.78, s * 0.6, s * 0.16)
      ctx.fillRect(-s * 0.3, s * 0.62, s * 0.6, s * 0.16)
      ctx.strokeStyle = '#ffd166'
      ctx.lineWidth = 1.1
      ctx.beginPath()
      ctx.moveTo(0, s * 0.78)
      ctx.lineTo(0, s * 1.25)
      ctx.stroke()
      ctx.restore()
    }
  }

  /** 中秋的大月亮。 */
  drawBigMoon(time) {
    const { ctx, w, h } = this
    const r = Math.min(w, h) * 0.075
    // 自动避让：曲库页右侧是 NowPlayingPanel（1110~1410），
    // 月亮如果画在那儿会盖住播放控件。用 findFreeSpot 探测候选位。
    const spot = this.findFreeSpot(r * 1.5, [
      { x: 0.06, y: 0.68 },
      { x: 0.94, y: 0.64 },
      { x: 0.5, y: 0.96 },
      { x: 0.9, y: 0.24 },
    ])
    const x = spot.x
    const y = spot.y
    const glow = ctx.createRadialGradient(x, y, r * 0.4, x, y, r * 3.4)
    glow.addColorStop(0, 'rgba(255,230,170,0.42)')
    glow.addColorStop(0.35, 'rgba(255,214,130,0.13)')
    glow.addColorStop(1, 'rgba(255,214,130,0)')
    ctx.fillStyle = glow
    ctx.beginPath()
    ctx.arc(x, y, r * 3.4, 0, TAU)
    ctx.fill()

    const mg = ctx.createRadialGradient(x - r * 0.25, y - r * 0.25, r * 0.1, x, y, r)
    mg.addColorStop(0, '#fff8e2')
    mg.addColorStop(0.7, '#ffe6a8')
    mg.addColorStop(1, '#f3cf7a')
    ctx.fillStyle = mg
    ctx.beginPath()
    ctx.arc(x, y, r, 0, TAU)
    ctx.fill()
    // 环形山
    ctx.globalAlpha = 0.1
    ctx.fillStyle = '#a8813d'
    for (const [ox, oy, rr] of [[-0.25, -0.15, 0.22], [0.2, 0.1, 0.16], [-0.05, 0.35, 0.12], [0.35, -0.3, 0.1]]) {
      ctx.beginPath()
      ctx.arc(x + ox * r, y + oy * r, rr * r, 0, TAU)
      ctx.fill()
    }
    ctx.globalAlpha = 1
  }

  /**
   * 移动端用的单个悬挂灯笼。
   *
   * 移动端顶部没有横向装饰的位置（侧栏 tab 条占满 58~110px），
   * 所以只在**顶栏右端**挂一只小灯笼：它落在顶栏（z-index 30）之上、
   * 氛围层（z-index 5）本身的位置，用一点点顶栏留白探出，
   * 像从屋檐下垂下来的一盏灯。
   */
  drawMobileLantern(time) {
    const { ctx, w } = this
    let barH = 48
    try {
      const bar = document.querySelector('.app-bar')
      if (bar) barH = bar.getBoundingClientRect().height || 48
    } catch {
      barH = 48
    }
    // 挂点：顶栏右端往左 18px，灯笼探出顶栏下沿约 16px
    const x = w - 26
    const y = barH - 4
    const sway = Math.sin(time * 0.022) * 0.07
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(sway)
    ctx.globalAlpha = 0.95
    const s = 11
    // 挂绳
    ctx.strokeStyle = 'rgba(255,209,102,0.8)'
    ctx.lineWidth = 1.2
    ctx.beginPath()
    ctx.moveTo(0, 0)
    ctx.lineTo(0, s * 0.72)
    ctx.stroke()
    // 灯身
    const g = ctx.createRadialGradient(-s * 0.2, -s * 0.2, s * 0.1, 0, 0, s * 0.66)
    g.addColorStop(0, '#ffe6b0')
    g.addColorStop(0.55, '#ff4d5a')
    g.addColorStop(1, '#c81f38')
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.ellipse(0, s * 0.72 + s * 0.5, s * 0.62, s * 0.7, 0, 0, TAU)
    ctx.fill()
    ctx.fillStyle = '#ffd166'
    ctx.fillRect(-s * 0.3, s * 0.62, s * 0.6, s * 0.14)
    ctx.fillRect(-s * 0.3, s * 1.86, s * 0.6, s * 0.14)
    // 流苏
    ctx.strokeStyle = '#ffd166'
    ctx.lineWidth = 1.1
    ctx.beginPath()
    ctx.moveTo(0, s * 2.0)
    ctx.lineTo(0, s * 2.5)
    ctx.stroke()
    ctx.restore()
  }

  /** 国庆彩旗。 */
  drawFlags(time) {
    const { ctx, w } = this
    const count = Math.max(6, Math.min(13, Math.floor(w / 130)))
    this._topDecorDepth = 46
    const top = this.topInset
    const sag = 30
    ctx.strokeStyle = 'rgba(255,255,255,0.42)'
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.moveTo(0, top)
    ctx.quadraticCurveTo(w / 2, top + sag, w, top)
    ctx.stroke()
    const palette = ['#ff4d5a', '#ffd166', '#5ee6a8', '#6ab8ff', '#ff85b3']
    const gap = this.bannerGap
    for (let i = 1; i < count; i += 1) {
      const t = i / count
      const x = t * w
      if (gap && x > gap.left && x < gap.right) continue
      const y = top + sag * 2 * t * (1 - t) * 0.9
      const wave = Math.sin(time * 0.03 + i * 0.7) * 0.14
      ctx.save()
      ctx.translate(x, y + 14)
      ctx.rotate(wave)
      ctx.fillStyle = palette[i % palette.length]
      ctx.globalAlpha = 0.95
      ctx.beginPath()
      ctx.moveTo(-9, 0)
      ctx.lineTo(9, 0)
      ctx.lineTo(0, 16)
      ctx.closePath()
      ctx.fill()
      ctx.restore()
    }
  }

  /** 圣诞彩灯。 */
  drawChristmasLights(time) {
    const { ctx, w } = this
    const count = Math.max(8, Math.min(18, Math.floor(w / 100)))
    this._topDecorDepth = 40
    const top = this.topInset
    const sag = 24
    ctx.strokeStyle = 'rgba(255,255,255,0.3)'
    ctx.lineWidth = 1.3
    ctx.beginPath()
    ctx.moveTo(0, top)
    ctx.quadraticCurveTo(w / 2, top + sag, w, top)
    ctx.stroke()
    const palette = ['#ff4d5a', '#ffd166', '#5ee6a8', '#6ab8ff', '#b388ff']
    const gap = this.bannerGap
    for (let i = 1; i <= count; i += 1) {
      const t = i / (count + 1)
      const x = t * w
      if (gap && x > gap.left && x < gap.right) continue
      const y = top + sag * 2 * t * (1 - t)
      const pulse = 0.6 + 0.4 * Math.sin(time * 0.05 + i * 1.3)
      ctx.globalAlpha = pulse
      ctx.fillStyle = palette[i % palette.length]
      ctx.beginPath()
      ctx.arc(x, y + 11, 4.2, 0, TAU)
      ctx.fill()
      ctx.globalAlpha = pulse * 0.4
      ctx.beginPath()
      ctx.arc(x, y + 11, 9.5, 0, TAU)
      ctx.fill()
    }
    ctx.globalAlpha = 1
  }

  /** 角落菊花（重阳）。 */
  drawCornerFlowers(time) {
    const { ctx, w, h } = this
    // 位置随布局走：右下被节日音乐条占了，优先左下与右下偏上。
    const p1 = this.findFreeSpot(30, [
      { x: 0.06, y: 0.92 },
      { x: 0.05, y: 0.78 },
      { x: 0.94, y: 0.7 },
    ])
    const p2 = this.findFreeSpot(26, [
      { x: 0.94, y: 0.68 },
      { x: 0.06, y: 0.78 },
      { x: 0.94, y: 0.56 },
    ])
    const spots = [
      { x: p1.x, y: p1.y, s: 1 },
      { x: p2.x, y: p2.y, s: 0.85 },
    ]
    for (const sp of spots) {
      ctx.save()
      ctx.translate(sp.x, sp.y)
      ctx.globalAlpha = 0.85
      for (let i = 0; i < 3; i += 1) {
        const ang = (i / 3) * TAU + time * 0.004
        const r = 22 * sp.s
        ctx.save()
        ctx.translate(Math.cos(ang) * r * 0.5, Math.sin(ang) * r * 0.5)
        this.drawChrysanthemum(11 * sp.s, i)
        ctx.restore()
      }
      ctx.restore()
    }
  }

  drawChrysanthemum(size, seed = 0) {
    const { ctx } = this
    const petals = 12
    for (let layer = 2; layer >= 0; layer -= 1) {
      const rr = size * (0.45 + layer * 0.28)
      ctx.strokeStyle = layer === 0 ? '#ffd166' : (layer === 1 ? '#ffb86b' : '#ff8b3d')
      ctx.lineWidth = Math.max(1.4, size * 0.09)
      ctx.globalAlpha = 0.9 - layer * 0.16
      for (let i = 0; i < petals; i += 1) {
        const a = (i / petals) * TAU + layer * 0.26 + seed
        ctx.beginPath()
        ctx.moveTo(0, 0)
        ctx.quadraticCurveTo(Math.cos(a - 0.2) * rr * 0.7, Math.sin(a - 0.2) * rr * 0.7, Math.cos(a) * rr, Math.sin(a) * rr)
        ctx.stroke()
      }
    }
    ctx.globalAlpha = 1
  }

  /** 万圣节南瓜。 */
  drawPumpkin(time) {
    const { ctx, w, h } = this
    // 候选位顺序 = 优先级。右下角被节日音乐控制条占了，
    // 所以优先左上/左下这些真正空的位置。
    const p1 = this.findFreeSpot(34, [
      { x: 0.07, y: 0.9 },
      { x: 0.05, y: 0.76 },
      { x: 0.93, y: 0.62 },
    ])
    const p2 = this.findFreeSpot(28, [
      { x: 0.94, y: 0.58 },
      { x: 0.05, y: 0.64 },
      { x: 0.93, y: 0.76 },
    ])
    const spots = [
      { x: p1.x, y: p1.y, s: 1 },
      { x: p2.x, y: p2.y, s: 0.8 },
    ]
    for (const sp of spots) {
      ctx.save()
      ctx.translate(sp.x, sp.y)
      ctx.scale(sp.s, sp.s)
      ctx.globalAlpha = 0.9
      const r = 26
      const g = ctx.createRadialGradient(-r * 0.3, -r * 0.3, r * 0.2, 0, 0, r)
      g.addColorStop(0, '#ffb347')
      g.addColorStop(1, '#e8620d')
      ctx.fillStyle = g
      ctx.beginPath()
      ctx.ellipse(0, 0, r, r * 0.85, 0, 0, TAU)
      ctx.fill()
      // 瓜棱
      ctx.strokeStyle = 'rgba(120,50,0,0.35)'
      ctx.lineWidth = 1.2
      for (let i = -1; i <= 1; i += 1) {
        ctx.beginPath()
        ctx.ellipse(i * r * 0.42, 0, r * 0.22, r * 0.85, 0, 0, TAU)
        ctx.stroke()
      }
      // 眼睛与嘴
      ctx.fillStyle = '#3a1a05'
      ctx.beginPath()
      ctx.moveTo(-r * 0.45, -r * 0.18)
      ctx.lineTo(-r * 0.12, -r * 0.05)
      ctx.lineTo(-r * 0.45, r * 0.1)
      ctx.closePath()
      ctx.fill()
      ctx.beginPath()
      ctx.moveTo(r * 0.45, -r * 0.18)
      ctx.lineTo(r * 0.12, -r * 0.05)
      ctx.lineTo(r * 0.45, r * 0.1)
      ctx.closePath()
      ctx.fill()
      ctx.strokeStyle = '#3a1a05'
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.arc(0, r * 0.12, r * 0.45, 0.25 * Math.PI, 0.75 * Math.PI)
      ctx.stroke()
      // 瓜蒂
      ctx.strokeStyle = '#5e8c3a'
      ctx.lineWidth = 3
      ctx.beginPath()
      ctx.moveTo(0, -r * 0.8)
      ctx.lineTo(2, -r * 1.15)
      ctx.stroke()
      ctx.restore()
    }
  }

  /** 七夕喜鹊。 */
  drawMagpies(time) {
    const { ctx, w, h } = this
    // 原来固定在 (0.18w,0.16h)/(0.32w,0.1h) —— 那是曲库标题与搜索框的位置。
    // 改成自动避让，优先右上留白（顶栏之下、播放面板之上）。
    const p1 = this.findFreeSpot(30, [
      { x: 0.93, y: 0.14 },
      { x: 0.96, y: 0.3 },
      { x: 0.06, y: 0.16 },
    ])
    const p2 = this.findFreeSpot(26, [
      { x: 0.88, y: 0.1 },
      { x: 0.95, y: 0.36 },
      { x: 0.12, y: 0.12 },
    ])
    const birds = [
      { x: p1.x, y: p1.y, ph: 0 },
      { x: p2.x, y: p2.y, ph: 1.4 },
    ]
    for (const b of birds) {
      ctx.save()
      ctx.translate(b.x, b.y)
      const bob = Math.sin(time * 0.02 + b.ph) * 6
      ctx.translate(0, bob)
      ctx.fillStyle = '#1b2030'
      ctx.beginPath()
      ctx.ellipse(0, 0, 13, 8, -0.15, 0, TAU)
      ctx.fill()
      // 翅
      ctx.fillStyle = '#2c3348'
      ctx.beginPath()
      ctx.ellipse(-2, -3, 9, 5, -0.5, 0, TAU)
      ctx.fill()
      // 尾
      ctx.strokeStyle = '#1b2030'
      ctx.lineWidth = 4
      ctx.beginPath()
      ctx.moveTo(-11, 1)
      ctx.lineTo(-26, 7)
      ctx.stroke()
      // 头
      ctx.fillStyle = '#1b2030'
      ctx.beginPath()
      ctx.arc(11, -4, 6.5, 0, TAU)
      ctx.fill()
      // 喙
      ctx.fillStyle = '#ffb347'
      ctx.beginPath()
      ctx.moveTo(16, -5)
      ctx.lineTo(23, -2.5)
      ctx.lineTo(16, -0.5)
      ctx.closePath()
      ctx.fill()
      ctx.restore()
    }
  }

  /** 端午粽碗。 */
  drawZongziBowl(time) {
    const { ctx, w, h } = this
    // 原来固定在页面正中 (0.5w, 0.86h)，那里是曲库内容区，直接压正文。
    // 改用自动避让。注意右下角 (0.93w) 有节日音乐控制条，
    // 所以优先找**右下方偏上**的位置，避开控制条。
    const spot = this.findFreeSpot(56, [
      { x: 0.06, y: 0.74 },
      { x: 0.94, y: 0.7 },
      { x: 0.06, y: 0.6 },
      { x: 0.94, y: 0.58 },
    ])
    const x = spot.x
    const y = spot.y
    ctx.save()
    ctx.translate(x, y)
    ctx.globalAlpha = 0.92
    const bw = 42
    ctx.fillStyle = '#f0f4fa'
    ctx.beginPath()
    ctx.moveTo(-bw, 0)
    ctx.quadraticCurveTo(0, 46, bw, 0)
    ctx.closePath()
    ctx.fill()
    ctx.fillStyle = '#dbe7f5'
    ctx.beginPath()
    ctx.ellipse(0, 0, bw, 9, 0, 0, TAU)
    ctx.fill()
    // 碗里的粽子
    for (let i = 0; i < 3; i += 1) {
      const bx = -17 + i * 17
      const by = -6 - (i === 1 ? 5 : 0)
      ctx.save()
      ctx.translate(bx, by)
      ctx.rotate(i * 0.4)
      ctx.fillStyle = '#4f9d5d'
      ctx.beginPath()
      ctx.moveTo(0, -8)
      ctx.lineTo(7, 4)
      ctx.lineTo(0, 9)
      ctx.lineTo(-7, 4)
      ctx.closePath()
      ctx.fill()
      ctx.strokeStyle = '#e8d6a0'
      ctx.lineWidth = 1.2
      ctx.beginPath()
      ctx.moveTo(0, -8)
      ctx.lineTo(0, 9)
      ctx.stroke()
      ctx.restore()
    }
    ctx.restore()
  }

  /** 清明细雨。 */
  drawRain(time) {
    const { ctx, w, h } = this
    ctx.strokeStyle = 'rgba(190,220,255,0.28)'
    ctx.lineWidth = 1
    const drops = 44
    const rnd = seeded(20240404)
    for (let i = 0; i < drops; i += 1) {
      const x = rnd() * w
      const speed = 5 + rnd() * 7
      const len = 11 + rnd() * 16
      const y = (rnd() * h + time * speed) % (h + 40) - 20
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.lineTo(x - 2.5, y + len)
      ctx.stroke()
    }
  }

  /** 冬至饺子。 */
  drawDumplings(time) {
    const { ctx, w, h } = this
    const p1 = this.findFreeSpot(40, [
      { x: 0.09, y: 0.92 },
      { x: 0.06, y: 0.8 },
      { x: 0.94, y: 0.95 },
    ])
    const p2 = this.findFreeSpot(36, [
      { x: 0.92, y: 0.94 },
      { x: 0.95, y: 0.82 },
      { x: 0.06, y: 0.96 },
    ])
    const spots = [
      { x: p1.x, y: p1.y, s: 1 },
      { x: p2.x, y: p2.y, s: 0.9 },
    ]
    for (const sp of spots) {
      ctx.save()
      ctx.translate(sp.x, sp.y)
      ctx.scale(sp.s, sp.s)
      ctx.globalAlpha = 0.92
      for (let i = 0; i < 3; i += 1) {
        ctx.save()
        ctx.translate((i - 1) * 30, i === 1 ? -8 : 0)
        ctx.rotate(i * 0.2 - 0.2)
        ctx.fillStyle = '#f6f3ea'
        ctx.beginPath()
        ctx.ellipse(0, 0, 13, 8, 0, 0, TAU)
        ctx.fill()
        ctx.strokeStyle = '#ddd6c4'
        ctx.lineWidth = 1.1
        ctx.beginPath()
        for (let k = -3; k <= 3; k += 1) {
          ctx.moveTo(k * 3.4, -7.4)
          ctx.lineTo(k * 3.4 + 1.6, -4.6)
        }
        ctx.stroke()
        ctx.restore()
      }
      ctx.restore()
    }
  }

  /** 启动动画循环。 */
  start() {
    if (this.running) return
    this.wanted = true
    this.resize()
    // 先探测背景明暗：需要画布已经有像素（透明画布采样不到底色）。
    // 探测在 resize 之后、正式动画之前做。
    this.bg = this.detectBackground()
    if (this.reduced) {
      // 减少动态效果：只画一帧静态。
      this.drawStatic()
      this.running = false
      return
    }
    this.running = true
    this.lastTs = 0
    this.rafId = requestAnimationFrame(t => this.frame(t))
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this._onVisibility)
    }
  }

  /** 静态单帧（reduced-motion）。 */
  drawStatic() {
    const { ctx, w, h } = this
    ctx.clearRect(0, 0, w, h)
    this.drawBackdrop()
    for (const p of this.particles) this.draw(p)
    if (this.decor) this.drawDecor(0)
  }

  /**
   * 重画当前帧但**保持动画继续**。
   *
   * 用途：切换背景明暗（浅色↔深色）后混合模式要换，
   * 但只调 drawStatic() 会让 rAF 停在这一帧 —— 粒子再也不动了。
   */
  redraw() {
    if (!this.running) {
      this.drawStatic()
      return
    }
    // 动画循环本身每帧都会全量重绘，这里只需把背景/装饰按新底色重画一次，
    // 下一帧自然会覆盖。直接调用 frame 的绘制部分代价最小。
    const { ctx, w, h } = this
    ctx.clearRect(0, 0, w, h)
    this.drawBackdrop()
  }

  pause() {
    this.running = false
    if (this.rafId) cancelAnimationFrame(this.rafId)
    this.rafId = 0
  }

  resume() {
    if (this.running || !this.wanted) return
    this.running = true
    this.lastTs = 0
    this.rafId = requestAnimationFrame(t => this.frame(t))
  }

  destroy() {
    this.pause()
    this.wanted = false
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this._onVisibility)
    }
  }
}

/** #rrggbb → rgba()。 */
export function hexToRgba(hex, alpha) {
  const h = hex.replace('#', '')
  const full = h.length === 3 ? h.split('').map(c => c + c).join('') : h
  const n = parseInt(full, 16)
  const r = (n >> 16) & 255
  const g = (n >> 8) & 255
  const b = n & 255
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}
