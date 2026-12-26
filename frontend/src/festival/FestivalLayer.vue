<script setup>
/**
 * 全站节日氛围层。
 *
 * 挂在 App.vue 根部（所有页面共享），做两件事：
 *   1. 按当天日期解析出节日主题，用 Canvas 画对应的粒子与装饰动画；
 *   2. 节日当天挂一条祝福横幅（可关闭、会自动淡出），非节日期间给一个
 *      很轻的「下一个节日」预告。
 *
 * 层级说明（改这块前务必读）：
 *   .app 没有 position/z-index/transform → 不形成层叠上下文，
 *   所以本组件 position:fixed + z-index 会直接参与 body 的层叠上下文：
 *     · 顶栏 .app-bar            z-index:30  → 在氛围层之上，顶栏不会被粒子糊住；
 *     · 播放面板 NowPlayingPanel  z-index:40  → 同样在氛围层之上；
 *     · 普通流内容（无 z-index）  → 在氛围层之下，实心卡片不会被粒子穿透；
 *     · Element Plus 弹层        z-index:2000+ → 永远在氛围层之上，操作不受影响。
 *   结论：氛围层只出现在页面的"留白/背景"处，不遮挡任何可读内容与操作控件。
 *
 * 适配要点（用户明确要求手机端 + PC 都要有）：
 *   - 粒子数量按视口面积与屏幕宽度缩放，手机约为桌面的 40%；
 *   - 手机上横幅只显示节日名，祝福语收起；PC 上完整显示；
 *   - 尊重 prefers-reduced-motion：只画静态装饰，不跑动画；
 *   - 低性能设备（内存小 / 核数少）自动降密度；
 *   - 页面切到后台时暂停 rAF，不占 CPU。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { FestivalCanvas } from './canvas.js'
import { debugFestival, debugFestivalNames, resolveFestival, upcomingFestivals } from './resolve.js'
import { festivalMusic, musicForFestival } from './music.js'

const route = useRoute()

const canvasRef = ref(null)
const bannerRef = ref(null)
const bannerClosed = ref(false)
const bannerVisible = ref(true)
const current = ref(null)
const nextFest = ref(null)
const bgDark = ref(false)
const debugMode = ref('')

// 节日音乐状态（独立 <audio>，不碰主播放器）。
const musicState = ref(festivalMusic.state())

// 沉浸播放页是全屏视觉效果，氛围层会盖住画面，不显示。
const immersive = computed(() => route.meta?.immersive === true)

const prefersReduced = ref(false)
const reduced = computed(() => prefersReduced.value)

let engine = null
let resizeTimer = 0
let tickTimer = 0
let hideTimer = 0
let mqHandler = null

/**
 * 依据屏幕宽度算粒子密度：手机竖屏 65%，平板 80%，桌面 100%。
 *
 * 原来手机是 40%，实测移动端氛围几乎看不见（画布 cover≈0.001，
 * avgAlpha 只有 6.5）：手机屏幕小、留白又少，粒子再少就没有存在感了。
 * 现在大件装饰改成"内容区直接跳过"，小颗粒在内容区也保留 0.5 透明度，
 * 密度可以放心往上提。
 */
function calcDensity() {
  const w = typeof window === 'undefined' ? 1280 : window.innerWidth
  if (w < 640) return 0.65
  if (w < 1024) return 0.8
  return 1
}

/** 设备性能粗评：内存小或并发低就降密度。 */
function deviceFactor() {
  if (typeof navigator === 'undefined') return 1
  const mem = navigator.deviceMemory || 4
  const cores = navigator.hardwareConcurrency || 4
  if (mem <= 2 || cores <= 2) return 0.55
  if (mem <= 4 || cores <= 4) return 0.85
  return 1
}

function buildEngine() {
  if (!canvasRef.value || !current.value) return
  if (engine) {
    engine.destroy()
    engine = null
  }
  const fest = current.value.fest
  engine = new FestivalCanvas(canvasRef.value, {
    type: fest.effect,
    colors: fest.colors,
    accent: fest.accent,
    decor: fest.decor || null,
    density: calcDensity() * deviceFactor(),
    reduced: reduced.value,
  })
  engine.start()
  // 探测页面底色明暗：浅色底用 multiply 混合（粒子压暗），
  // 深色底用 screen（粒子发光）。本站当前默认浅色。
  bgDark.value = engine.bg === 'dark'
  // 横幅出现后需要让顶部装饰让位
  nextTick(() => syncBannerOffset())
}

/** 横幅自动淡出：先亮一会儿再收，避免长期遮挡内容。 */
function scheduleBannerHide() {
  if (hideTimer) clearTimeout(hideTimer)
  bannerVisible.value = true
  hideTimer = setTimeout(() => {
    bannerVisible.value = false
    syncBannerOffset()
  }, 9000)
}

/**
 * 把横幅占位告诉粒子引擎：横幅显示时，顶部的装饰（灯笼串/彩旗/彩灯）
 * 避开横幅覆盖的水平区间，避免两者叠在一起。
 */
function syncBannerOffset() {
  if (!engine) return
  let h = 0
  let gap = null
  if (bannerRef.value) {
    const r = bannerRef.value.getBoundingClientRect()
    h = Math.max(0, r.bottom + 6)
    if (r.width > 0) gap = { left: r.left - 10, right: r.right + 10 }
  }
  engine.setBannerOffset(h)
  engine.setBannerGap(gap?.left, gap?.right)
}

/** 重新解析当天的节日。 */
function refresh() {
  const now = new Date()
  // 调试模式：?fest=春节 这样带参数时，用指定日期代替"今天"。
  const dbg = debugFestival()
  const target = dbg ? dbg.date : now
  const hit = resolveFestival(target)
  current.value = hit
  bannerClosed.value = false
  debugMode.value = dbg ? dbg.name : ''
  if (hit) {
    buildEngine()
    scheduleBannerHide()
  } else if (engine) {
    engine.destroy()
    engine = null
  }
  const list = upcomingFestivals(target, 40)
  nextFest.value = list.length ? list[0] : null
  // 换节日就换配曲。不会自动播放 —— 必须用户点。
  applyMusic(hit?.fest?.id || null)
}

/** 应用节日的配曲（只换源，不自动播）。 */
function applyMusic(festId) {
  const music = festId ? musicForFestival(festId) : null
  festivalMusic.setTrack(music)
  musicState.value = festivalMusic.state()
}

/** 播放 / 暂停节日音乐。 */
async function toggleMusic() {
  await festivalMusic.toggle()
  musicState.value = festivalMusic.state()
}

/** 静音开关。 */
function toggleMuted() {
  festivalMusic.toggleMuted()
  musicState.value = festivalMusic.state()
}

function onResize() {
  // 防抖：移动端旋转/地址栏收起会连续触发。
  if (resizeTimer) clearTimeout(resizeTimer)
  resizeTimer = setTimeout(() => {
    if (!engine) return
    engine.density = calcDensity() * deviceFactor()
    engine.resize()
  }, 200)
}

/** 跨零点时节日会变，定时检查一下。 */
function startMidnightWatch() {
  tickTimer = setInterval(() => {
    const hit = resolveFestival(new Date())
    if (hit?.fest.id !== current.value?.fest.id) refresh()
  }, 60000)
}

onMounted(() => {
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    prefersReduced.value = mq.matches
    mqHandler = e => {
      prefersReduced.value = e.matches
      if (engine) buildEngine()
    }
    if (typeof mq.addEventListener === 'function') mq.addEventListener('change', mqHandler)
  }
  // 订阅节日音乐状态变化（播放/静音/出错）
  festivalMusic.onState(() => {
    musicState.value = festivalMusic.state()
  })
  refresh()
  window.addEventListener('resize', onResize, { passive: true })
  window.addEventListener('keydown', onDebugKey)
  startMidnightWatch()
})

onBeforeUnmount(() => {
  if (engine) engine.destroy()
  engine = null
  if (resizeTimer) clearTimeout(resizeTimer)
  if (tickTimer) clearInterval(tickTimer)
  if (hideTimer) clearTimeout(hideTimer)
  // 离开页面时停掉节日音乐，别让它在后台一直响。
  festivalMusic.stop()
  festivalMusic.onState(null)
  window.removeEventListener('resize', onResize)
  window.removeEventListener('keydown', onDebugKey)
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function' && mqHandler) {
    window.matchMedia('(prefers-reduced-motion: reduce)').removeEventListener('change', mqHandler)
  }
})

// 沉浸页不显示氛围层；离开时销毁引擎，回来时重建。
watch(immersive, val => {
  if (val) {
    if (engine) {
      engine.destroy()
      engine = null
    }
  } else if (current.value) {
    buildEngine()
  }
})

// 换页后底色可能不同（曲库浅色、歌词库深色），重新探测一次明暗。
watch(() => route.name, () => {
  if (!engine) return
  const bg = engine.detectBackground()
  if (bg !== engine.bg) {
    engine.bg = bg
    bgDark.value = bg === 'dark'
    // 注意：这里不能只调 drawStatic() —— 它只画一帧，动画就停住了。
    // 需要重画当前帧再让 rAF 继续跑。
    engine.redraw()
  }
})

// 横幅显示/隐藏会改变顶部装饰的落位，等 DOM 更新后再同步。
watch([bannerVisible, bannerClosed], () => {
  nextTick(() => syncBannerOffset())
})

/** 横幅文案：节日名 + 祝福语。 */
const bannerText = computed(() => {
  if (!current.value) return ''
  const f = current.value.fest
  return f.greet || `今天是${f.name}，祝你听歌愉快 🎵`
})

/** 节日图标：按装饰类型给个贴切的 emoji。 */
const bannerIcon = computed(() => {
  const d = current.value?.fest?.decor
  if (d === 'lanterns') return '🏮'
  if (d === 'moon') return '🌕'
  if (d === 'flags') return '🎊'
  if (d === 'christmas') return '🎄'
  if (d === 'pumpkin') return '🎃'
  if (d === 'magpie') return '💫'
  if (d === 'zongzi') return '🐉'
  if (d === 'chrysanthemum') return '🍂'
  if (d === 'rain') return '🌿'
  if (d === 'dumpling') return '🥟'
  return '🎉'
})

// ── 调试面板：切换/预览任意节日效果 ──
const debugPanelOpen = ref(false)
const festivalChoices = debugFestivalNames()

/** 跳到某个节日的预览（改 URL 参数并重载，刷新后即恢复）。 */
function previewFestival(name) {
  const url = new URL(window.location.href)
  url.searchParams.set('fest', name)
  window.location.href = url.toString()
}

/** 关闭预览，回到真实日期。 */
function clearPreview() {
  const url = new URL(window.location.href)
  url.searchParams.delete('fest')
  window.location.href = url.toString()
}

function onDebugKey(e) {
  // 输入框里打字时别触发
  const tag = e.target?.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || e.target?.isContentEditable) return
  if (e.key === 'd' || e.key === 'D') {
    debugPanelOpen.value = !debugPanelOpen.value
  } else if (e.key === 'Escape') {
    debugPanelOpen.value = false
  }
}

</script>

<template>
  <!--
    注意：根元素不能带 aria-hidden —— 里面有真正的可交互控件
    （节日音乐播放/静音、调试面板），aria-hidden 会把它们对读屏软件隐藏掉。
    装饰性的画布单独用 aria-hidden。
  -->
  <div class="fest" :class="{ 'fest--immersive': immersive, 'fest--dark': bgDark }">
    <!-- 粒子画布：铺满视口，pointer-events:none 不挡任何操作 -->
    <canvas ref="canvasRef" class="fest-canvas" aria-hidden="true" />

    <!-- 节日祝福横幅：可手动关闭，也会自动淡出 -->
    <div
      v-if="current && !bannerClosed && bannerVisible && !immersive"
      ref="bannerRef"
      class="fest-banner"
    >
      <span class="fest-banner-ico">{{ bannerIcon }}</span>
      <span class="fest-banner-text">
        <strong>{{ current.fest.name }}</strong>
        <span class="fest-banner-msg">{{ bannerText }}</span>
      </span>
      <button class="fest-banner-close" type="button" aria-label="关闭祝福" @click="bannerClosed = true">
        ✕
      </button>
    </div>

    <!-- 下一个节日预告：只在非节日期间显示，弱存在感 -->
    <div v-else-if="nextFest && !immersive" class="fest-next">
      <span class="fest-next-ico">🗓️</span>
      <span>距离{{ nextFest.fest.name }}还有 <strong>{{ nextFest.inDays }}</strong> 天</span>
    </div>

    <!-- 节日音乐控制条：播放/暂停 + 静音开关（默认静音，不打扰用户） -->
    <div
      v-if="musicState.available && !immersive"
      class="fest-music"
      :class="{ 'fest-music--playing': musicState.playing }"
    >
      <button
        class="fest-music-btn"
        type="button"
        :title="musicState.playing ? '暂停节日音乐' : '播放节日音乐'"
        :aria-label="musicState.playing ? '暂停节日音乐' : '播放节日音乐'"
        @click="toggleMusic"
      >
        {{ musicState.playing ? '⏸' : '▶' }}
      </button>
      <span class="fest-music-title" :title="`节日音乐：${musicState.title}`">
        🎵 {{ musicState.title }}
      </span>
      <button
        class="fest-music-btn"
        type="button"
        :title="musicState.muted ? '取消静音' : '静音'"
        :aria-label="musicState.muted ? '取消静音' : '静音'"
        @click="toggleMuted"
      >
        {{ musicState.muted ? '🔇' : '🔊' }}
      </button>
    </div>

    <!-- 调试入口：按 D 键或点右下角小按钮打开节日预览面板 -->
    <button
      class="fest-debug-trigger"
      type="button"
      title="节日预览（按 D 键）"
      @click="debugPanelOpen = !debugPanelOpen"
    >
      🎊
    </button>

    <div v-if="debugPanelOpen" class="fest-debug-panel">
      <div class="fest-debug-head">
        <strong>节日预览</strong>
        <button class="fest-debug-x" type="button" @click="debugPanelOpen = false">✕</button>
      </div>
      <p class="fest-debug-hint">
        选一个节日即可预览效果（刷新后恢复真实日期）。<br />
        也可以直接用 URL：<code>?fest=春节</code>
      </p>
      <div class="fest-debug-grid">
        <button
          v-for="n in festivalChoices"
          :key="n"
          type="button"
          class="fest-debug-item"
          :class="{ active: debugMode === n }"
          @click="previewFestival(n)"
        >
          {{ n }}
        </button>
      </div>
      <button v-if="debugMode" type="button" class="fest-debug-clear" @click="clearPreview">
        ↩ 退出预览，回到真实日期
      </button>
    </div>
  </div>
</template>

<style scoped>
.fest {
  position: fixed;
  inset: 0;
  /**
   * 层级（改这块前务必读）：
   *   .app 没有 position/z-index/transform → 不形成层叠上下文，
   *   本组件 position:fixed + z-index 直接参与 body 的层叠上下文。
   *   取 z-index:5 的原因：
   *     · 顶栏 .app-bar  z-index:30  → 顶栏在氛围层之上，不会被灯笼/雪花糊住；
   *     · 播放面板       z-index:40  → 同样在氛围层之上，不影响播放控件；
   *     · 普通流内容（无 z-index，实为 0）→ 在氛围层之下，
   *       所以侧栏/卡片等实心面板不会被粒子穿透；
   *     · Element Plus 弹层 z-index:2000+ → 永远在最上层，操作不受影响。
   */
  z-index: 5;
  pointer-events: none;
  overflow: hidden;
}

.fest-canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
  /* 浅色底上不能用 multiply。
     multiply 是"相乘压暗"：亮红 #ff4d5a 乘上浅灰底 (#f3f5f9) 会变成暗褐，
     春节灯笼看起来像一片脏噪点，完全没有喜庆感 —— 这是氛围不明显的主因。
     改用 overlay：按底色明暗调整对比，亮色粒子在浅底上依然是"亮"的，
     深色粒子也压得出层次。深色底改用 screen（发光叠加）。 */
  mix-blend-mode: overlay;
  opacity: 1;
}

/* 深色背景：粒子改为发光叠加。 */
.fest--dark .fest-canvas {
  mix-blend-mode: screen;
}

/* 沉浸播放页：整层隐藏，避免影响视觉。 */
.fest--immersive {
  display: none;
}

/* ── 节日横幅 ── */
.fest-banner {
  position: absolute;
  top: calc(var(--app-bar-h, 48px) + 10px);
  left: 50%;
  transform: translateX(-50%);
  display: inline-flex;
  align-items: center;
  gap: 9px;
  max-width: min(92vw, 620px);
  padding: 7px 12px 7px 13px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(18, 21, 30, 0.8);
  backdrop-filter: blur(14px) saturate(1.25);
  -webkit-backdrop-filter: blur(14px) saturate(1.25);
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.38);
  color: #e8eaf0;
  font-size: 13px;
  pointer-events: auto;
  animation: fest-banner-in 0.5s cubic-bezier(0.22, 1, 0.36, 1) both;
}

@keyframes fest-banner-in {
  from { opacity: 0; transform: translate(-50%, -12px); }
  to   { opacity: 1; transform: translate(-50%, 0); }
}

.fest-banner-ico {
  font-size: 16px;
  line-height: 1;
  flex: none;
}

.fest-banner-text {
  display: inline-flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}

.fest-banner-text strong {
  font-size: 13px;
  font-weight: 650;
  color: #ffd166;
  white-space: nowrap;
}

.fest-banner-msg {
  color: #b7c0d0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.fest-banner-close {
  flex: none;
  width: 20px;
  height: 20px;
  display: grid;
  place-items: center;
  border: none;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.08);
  color: #97a0b0;
  font-size: 11px;
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;
}
.fest-banner-close:hover {
  background: rgba(255, 255, 255, 0.16);
  color: #fff;
}

/* ── 节日音乐控制条 ── */
.fest-music {
  position: absolute;
  right: 14px;
  bottom: 14px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: min(260px, calc(100vw - 28px));
  padding: 5px 9px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  background: rgba(18, 21, 30, 0.66);
  backdrop-filter: blur(12px) saturate(1.2);
  -webkit-backdrop-filter: blur(12px) saturate(1.2);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28);
  color: #c9d1e0;
  font-size: 12px;
  pointer-events: auto;
  animation: fest-banner-in 0.5s cubic-bezier(0.22, 1, 0.36, 1) both;
}

/* 播放中时给个呼吸感的光晕，暗示"正在响"。 */
.fest-music--playing {
  border-color: rgba(255, 209, 102, 0.42);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28), 0 0 0 3px rgba(255, 209, 102, 0.1);
}

.fest-music-btn {
  flex: none;
  width: 22px;
  height: 22px;
  display: grid;
  place-items: center;
  border: none;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.08);
  color: #d6dcea;
  font-size: 11px;
  line-height: 1;
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;
}
.fest-music-btn:hover {
  background: rgba(255, 209, 102, 0.22);
  color: #ffd166;
}

.fest-music-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: #aab3c4;
}

/* ── 下一个节日预告 ── */
.fest-next {
  position: absolute;
  left: 14px;
  bottom: 12px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 11px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.09);
  background: rgba(18, 21, 30, 0.62);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  color: #8e97a8;
  font-size: 12px;
  pointer-events: none;
}

.fest-next strong {
  color: #ffb055;
  font-weight: 650;
}

.fest-next-ico {
  font-size: 12px;
  line-height: 1;
}

/* ── 调试面板：预览任意节日效果 ── */
.fest-debug-trigger {
  position: absolute;
  right: 12px;
  bottom: 12px;
  width: 30px;
  height: 30px;
  display: grid;
  place-items: center;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 50%;
  background: rgba(18, 21, 30, 0.55);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  color: #8e97a8;
  font-size: 14px;
  cursor: pointer;
  opacity: 0.45;
  transition: opacity 0.15s ease, color 0.15s ease;
  pointer-events: auto;
}
.fest-debug-trigger:hover {
  opacity: 1;
  color: #ffd166;
}

.fest-debug-panel {
  position: absolute;
  right: 12px;
  bottom: 52px;
  width: min(320px, calc(100vw - 24px));
  max-height: min(70vh, 520px);
  overflow-y: auto;
  padding: 12px;
  border-radius: 14px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(16, 19, 27, 0.94);
  backdrop-filter: blur(18px) saturate(1.3);
  -webkit-backdrop-filter: blur(18px) saturate(1.3);
  box-shadow: 0 18px 50px rgba(0, 0, 0, 0.5);
  color: #e8eaf0;
  font-size: 12.5px;
  pointer-events: auto;
}

.fest-debug-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
}
.fest-debug-head strong {
  font-size: 13px;
  color: #ffd166;
}

.fest-debug-x {
  width: 20px;
  height: 20px;
  display: grid;
  place-items: center;
  border: none;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.08);
  color: #97a0b0;
  font-size: 11px;
  cursor: pointer;
}
.fest-debug-x:hover {
  background: rgba(255, 255, 255, 0.16);
  color: #fff;
}

.fest-debug-hint {
  margin: 0 0 10px;
  color: #8e97a8;
  line-height: 1.6;
}
.fest-debug-hint code {
  padding: 1px 5px;
  border-radius: 5px;
  background: rgba(255, 255, 255, 0.09);
  color: #ffb055;
  font-size: 11.5px;
}

.fest-debug-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 6px;
}

.fest-debug-item {
  padding: 6px 4px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 9px;
  background: rgba(255, 255, 255, 0.05);
  color: #c9d1e0;
  font-size: 12px;
  cursor: pointer;
  transition: background 0.12s ease, border-color 0.12s ease;
}
.fest-debug-item:hover {
  background: rgba(255, 209, 102, 0.16);
  border-color: rgba(255, 209, 102, 0.45);
  color: #ffd166;
}
.fest-debug-item.active {
  background: rgba(255, 209, 102, 0.22);
  border-color: rgba(255, 209, 102, 0.7);
  color: #ffd166;
  font-weight: 600;
}

.fest-debug-clear {
  width: 100%;
  margin-top: 10px;
  padding: 7px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 9px;
  background: rgba(255, 255, 255, 0.05);
  color: #c9d1e0;
  font-size: 12px;
  cursor: pointer;
}
.fest-debug-clear:hover {
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
}

/* ── 手机端 ── */
@media (max-width: 720px) {
  .fest-banner {
    /* 手机上顶栏更高，避让一下 */
    top: calc(var(--app-bar-h, 48px) + 6px);
    max-width: calc(100vw - 16px);
    padding: 6px 10px;
    font-size: 12px;
    gap: 7px;
  }
  .fest-banner-text {
    /* 手机空间小，只显示节日名，祝福语收起 */
    display: block;
  }
  .fest-banner-msg {
    display: none;
  }
  .fest-next {
    /* 手机底部是迷你播放条，预告挪到右上角 */
    left: auto;
    right: 8px;
    bottom: auto;
    top: calc(var(--app-bar-h, 48px) + 6px);
    font-size: 11px;
    padding: 4px 9px;
  }
  .fest-music {
    /* 手机底部是迷你播放条（.ml-shell padding-bottom:104px），音乐条要抬高避让 */
    right: 8px;
    bottom: calc(104px + var(--player-bar-h, 0px) + 8px);
    max-width: calc(100vw - 16px);
    font-size: 11px;
    padding: 4px 8px;
  }
  .fest-music-title {
    max-width: 120px;
  }
}

/* 宽屏：横幅可宽一点，祝福语完整显示。 */
@media (min-width: 1241px) {
  .fest-banner {
    max-width: min(70vw, 760px);
    padding: 8px 14px;
    font-size: 14px;
  }
  .fest-banner-text strong { font-size: 14px; }
  .fest-next { left: 22px; bottom: 18px; font-size: 13px; }
  .fest-music { right: 22px; bottom: 18px; font-size: 13px; }
}
</style>
