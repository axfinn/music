// 3D 歌词/歌名字效层 —— 叠在沉浸播放画面之上的独立 three.js 层。
//
// 为什么单独一层,不塞进 scenes.js:
//   scenes 的场景会被 mountScene 整个换掉,而且 MilkDrop 模式干脆把 engine 停掉
//   (它用自己的 canvas)。字效要"换任何场景都在、切 MilkDrop 也在",
//   只能自己一块透明画布叠上去。
//
// 核心玩法(不是"歌词 + 背景歌名"两块静态字):
//   只有**一套粒子**。它们的 A 位置是当前这句歌词,B 位置是这首歌的歌名。
//   绝大多数时间粒子待在歌词上、逐字随拍点轻轻跳(按字序错峰,形成从左到右的浪);
//   隔很久(约 40 拍)才偶尔**逐批起飞**把歌词重组成歌名,摆两拍就散回 ——
//   拼歌名只是点缀,歌词始终是可读的主角。
//
// 字还是点云:文字画进 canvas → 采样 alpha → 每像素一点。中文字体不用加载
// typeface JSON;天然能炸开/重组;一行字一次 draw call。
//
// 观感约定(2026-11-16 重做):字用正常混合的实色,颜色 setFrameColor 跟随当前
// MilkDrop 画面主色;不再用 additive + 柔光晕(那会在亮预设上过曝成一团白,
// 和有机流动的 MilkDrop 格格不入)。字小、幅度小、节奏慢,是画面的注解。
//
// 节奏来源:beat.js 的共享检测器(只读 AnalyserNode,不影响 engine 的 drive)。
// 没频谱时不再合成假拍 —— 拍点就是 0,字只做常时呼吸,宁可不跳也不跳错拍。

import * as THREE from 'three'
import { getLyricStyle } from './lyricStyles.js'
import { createBeatDetector } from './beat.js'

const TAU = Math.PI * 2
const FONT_STACK = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif'
const FOV = 46

// 粒子预算。真正决定观感的是采样步长:步长大了笔画会碎成沙,
// 点数只是上限,没那么多像素时不会硬凑。
const CAP = 14000
const CAP_MOBILE = 6200

// 歌词块 / 歌名块的默认中心高度(世界单位,1 单位 = 一个字高)
const LYRIC_Y = 0.44
const TITLE_Y = 0.28

// 歌词能占的安全区(占视口的比例):w 是宽、h 是高、y 是块中心的纵向位置。
// 只按宽度缩放是不够的 —— 超长歌词会折成五六行,高度一路顶出屏幕,用户只看到
// 中间那一两行(2026-11-25 修)。手机底部还有播放控件,所以中心抬高、高度收窄。
const SAFE = {
  mobile: { w: 0.80, h: 0.44, y: 0.72 },
  desktop: { w: 0.56, h: 0.52, y: LYRIC_Y },
}

// 折行时用的行高倍数,必须和 buildGlyph 里的 LH 一致
const LINE_HEIGHT = 1.28

// 一行歌词最多收几个字。旧值 34 会把长句(歌词库里有 50~100 字的行)直接砍掉后半截,
// 用户看到的是半句话;折行 + 高度兜底之后,60 字也能整块塞进安全区。
const MAX_LINE_CHARS = 60

/**
 * 一行字怎么排。宽度决定每行能放几个字,高度决定总共能放几行,两者互相拉扯:
 * 字放大 → 每行字少、行数多;字缩小 → 每行字多、行数少。
 * 取"整块高度刚好塞进可用高度"的最大字号,这样宽和高都用上,字最大。
 *
 * 用二分而不是解析解:每行字数按字宽向下取整,行数对字号是阶梯函数,
 * 解析解会在两个台阶之间来回跳(实测英文长句因此多折一行、每行只剩一个词)。
 *
 * @param {{units:number, chars:number, width:number, height:number, lineHeight?:number}} p
 *        units: 整行宽(以字高为单位,中文≈字数、英文≈0.5×字符数)
 * @returns {number} 每行字数;0 = 不用折行
 */
export function fitPerLine({ units, chars, width, height, lineHeight = LINE_HEIGHT }) {
  const n = Math.max(0, Math.round(chars))
  if (n <= 1 || !(units > 0) || !(width > 0) || !(height > 0)) return 0
  // 字号为 1 时整行就放得下,别为了"填满高度"把短句拆碎
  if (units <= width) return 0

  const charW = units / n            // 单字平均宽(字高倍数)
  const perAt = s => Math.max(1, Math.min(n, Math.floor(width / s / charW)))
  const rowsAt = s => Math.ceil(n / perAt(s))

  let lo = 0.02
  let hi = 1
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2
    if (rowsAt(mid) * lineHeight * mid <= height) lo = mid
    else hi = mid
  }
  let per = perAt(lo)
  if (per >= n) return 0
  // 折行是为了把字放大。只大一点点就别折了 —— 三个字拆成"2/1"比整行缩小更难看
  const single = Math.min(1, width / units)
  if (lo < single * 1.2) return 0
  // 每行至少两个字:一个字一行的竖排比小字更难读(整句只有一个字时才放行)
  per = Math.max(per, Math.min(2, n))
  return per < n ? per : 0
}

/**
 * 把超长的一句折成多行(用 '\n' 连接,交给 buildGlyph 按显式换行采样)。
 *
 * 中文按每行字数均分;英文按词均分 —— 英文一行只放得下 9 个字符时,
 * 按字符数贪心会碎成"每行一个单词"的一列(2026-11-25 修),按词分才成句。
 */
export function wrapLyric(text, per) {
  const src = String(text || '').replace(/\s+/g, ' ').trim()
  const chars = [...src]
  if (per <= 0 || chars.length <= per) return src
  const rows = Math.ceil(chars.length / per)
  const words = src.split(' ').filter(Boolean)
  const out = []
  if (words.length > 1) {
    const perRow = Math.ceil(words.length / rows)
    for (let i = 0; i < words.length; i += perRow) out.push(words.slice(i, i + perRow).join(' '))
    return out.join('\n')
  }
  const perRow = Math.ceil(chars.length / rows)
  for (let i = 0; i < chars.length; i += perRow) out.push(chars.slice(i, i + perRow).join(''))
  return out.join('\n')
}

// 拼歌名的节拍编排。以前 IDLE 只有 10 拍,十几秒就炸开重组一次,像坏掉的循环动画;
// 现在默认拉到 ~40 拍(约半分钟)才偶尔点缀一次,歌词绝大多数时间是稳定可读的主角。
// 各风格的间隔在 lyricStyles.js 里单独配(STEPS/HOLD 共用,保持一样的呼吸感)。
const STEPS_UP = 6        // 6 拍慢慢拼齐(更缓,不突兀)
const STEPS_DOWN = 3      // 3 拍散回歌词
const HOLD_BEATS = 2      // 拼齐后只摆 2 拍,不喧宾夺主

const VERT = /* glsl */ `
  attribute vec3 aTitle;     // 歌名里的落点
  attribute vec3 aCenter;    // 歌词里这个字的中心(做逐字刚体运动用)
  attribute vec3 aCTitle;    // 歌名里这个字的中心
  attribute float aCharL;    // 在歌词里的顺序 0..1 → 浪从左往右传
  attribute float aCharT;    // 在歌名里的顺序
  attribute float aDelay;    // 起飞顺序 0..1 → 拼字时逐批出发
  attribute float aRand;
  attribute float aTint;
  attribute float aWL;       // 亮度权重:某侧点被复制了几份,就按份数摊薄
  attribute float aWT;

  uniform float uTime;
  uniform float uBeatTime;   // 上一次拍点的时间戳
  uniform float uBeat;       // 0→1 拍子冲量
  uniform float uMorph;      // 0 = 歌词,1 = 歌名
  uniform float uFresh;      // 0 = 刚换行(从四周聚拢),1 = 落位
  uniform float uSize;
  uniform float uScaleL;     // 两套字各自的缩放,点大小要跟着它走
  uniform float uScaleT;
  uniform float uPixelScale;
  uniform float uBass;
  uniform float uHigh;
  uniform float uStyle;   // 0 经典 / 1 涟漪 / 2 落沙 / 3 星轨 / 4 爆炸 / 5 漩涡 / 6 丝绸波 / 7 心跳
  uniform float uArc;     // 拼歌名时的飞行弧幅度,风格各异
  uniform float uGround;  // 落沙的地面高度(世界坐标 y),随画面高宽比算好写进来

  varying float vTint;
  varying float vGlow;

  void main() {
    vTint = aTint;

    // 每颗粒子的起飞窗口:错峰之后,"歌名"是被一片片凑出来的
    float w0 = aDelay * 0.58;
    float m = smoothstep(w0, w0 + 0.30, uMorph);

    vec3 p = mix(position, aTitle, m);
    vec3 c = mix(aCenter, aCTitle, m);
    float ch = mix(aCharL, aCharT, m);

    // 飞行弧:中段轻微抬起 + 侧向散开即可。原来的大开大合(纵深 ±1.1)太抢戏
    float arc = sin(m * 3.14159265) * uArc;
    p.y += arc * (0.08 + aRand * 0.22) + sin(arc * 3.4 + aRand * 6.28) * arc * 0.14;
    p.x += arc * (aRand - 0.5) * 0.24;
    p.z += arc * (fract(aRand * 7.31) - 0.5) * 0.8;

    // 换新一行歌词时,字从四周收拢落位(不是"啪"一下换掉) —— 收拢幅度收敛
    float pop = (1.0 - uFresh) * (1.0 - m);
    p += (vec3(fract(aRand * 13.1), fract(aRand * 7.7), fract(aRand * 3.3)) - 0.5) * pop * 1.5;

    vec3 local = p - c;

    // ── 每个字在拍点上跳一下 ──
    // 衰减振荡当弹簧:先往上窜,再回落,不会像逐拍阻尼脉冲那样抖成筛子。
    // 错峰 0.085s/字,一拍的浪从行首扫到行尾。
    float dtb = uTime - uBeatTime - ch * 0.085;
    float k = dtb > 0.0 ? exp(-dtb * 6.5) * sin(dtb * 12.0) : 0.0;
    float amp = k * (0.1 + uBeat * 0.3);

    // 刚体扰动:绕自己中心歪一下 + 纵向拉长 + 横向压窄,才是"跳"不是"整体平移"
    float flip = mix(-1.0, 1.0, step(0.5, fract(ch * 4.0 + aRand * 0.37)));
    float ang = amp * 0.16 * flip;
    float cs = cos(ang);
    float sn = sin(ang);
    local.xy = mat2(cs, -sn, sn, cs) * local.xy;
    local.y *= 1.0 + amp * 0.22;
    local.x *= 1.0 - amp * 0.1;
    local.y += amp * 0.42;

    // 常时呼吸:幅度跟低频走,静止画面也有颗粒在动 —— 幅度压小,不抢戏
    float ph = aRand * 6.2831;
    local.x += sin(uTime * 1.2 + ph) * (0.002 + uBass * 0.006);
    local.y += cos(uTime * 0.95 + ph * 1.7) * (0.0025 + uBass * 0.007);
    local.z += sin(uTime * 0.8 + ph * 0.6) * (0.006 + uBass * 0.014);

    // ── 风格层:只在这里追加位移,字形骨架不变 ──
    // uStyle 是 uniform,所有顶点走同一分支,不存在 GPU 分支发散。
    if (uStyle > 0.5 && uStyle < 1.5) {
      // 涟漪:以每个字心为圆心的同心波,低频推着振幅
      float r = length(local.xy);
      float wave = sin(r * 6.5 - uTime * 2.3 + ch * 0.8 - uBeat * 1.2);
      vec2 dir = r > 0.0001 ? local.xy / r : vec2(0.0);
      local.xy += dir * wave * (0.014 + uBass * 0.03);
      local.z += wave * 0.045;
    } else if (uStyle > 1.5 && uStyle < 2.5) {
      // 落沙(自由落体):字化成沙往下掉、触底铺一层再循环。
      // 2026-11-20 可读性修复:原来**全部**粒子都下落,几秒后地上只剩一堆沙,
      // 一句歌词都读不出来。现在留 ~55% 做"字芯"(只做极轻的呼吸,始终留在字形上),
      // 另外 ~45% 才落沙 —— 字永远读得出,沙只是叠加的氛围注解。
      float isSand = step(0.55, fract(aRand * 19.7));
      if (isSand > 0.5) {
        float grain = fract(aRand * 7.3);
        float loose = step(0.86, grain);         // 约 14% 的粒子是"散沙"
        float chSeed = fract(ch * 0.618 + 0.13);  // 相邻字的相位错开(黄金比),字内一致
        float seed = fract(chSeed + grain * 0.08);// 字内只留 0.08 的细微差
        float speed = 0.11 + chSeed * 0.05 + loose * 0.22;
        float t = fract(seed + uTime * speed);    // 0→1 一次完整的下落
        // 起始点到地面的距离,乘 t² 就是自由落体位移(t=1 时正好触地)
        float startY = c.y + local.y;
        float travel = max(0.05, startY - uGround);
        float drop = travel * t * t;
        float gy = startY - drop;
        // 触底后铺在地面上方一点(按种子错开高度),堆出薄薄一层而不是一条线
        gy = max(gy, uGround + fract(aRand * 53.1) * 0.06);
        // 落地后横向铺开一点(按种子散在字宽内),避免堆成一条竖线
        float spread = (fract(aRand * 37.7) - 0.5) * (loose > 0.5 ? 0.3 : 0.06);
        local.x += spread * smoothstep(0.55, 1.0, t);
        // 把算好的世界 y 换回 local(后面 pos = c + local)
        local.y = gy - c.y;
        local.z += sin(seed * 6.28 + uTime * 0.8) * 0.02;
        // 拍点扬起:落下去的沙往上弹一下再落下(冲量随时间指数衰减)
        float dtb2 = uTime - uBeatTime;
        float kick = dtb2 > 0.0 ? exp(-dtb2 * 3.2) * uBeat * 0.32 : 0.0;
        local.y += kick * (0.4 + seed * 0.6);
      } else {
        // 字芯:留在字形上,只加一点点沙漏质感的横向漂移,不破坏可读性
        local.x += sin(uTime * 1.1 + ph * 1.3) * 0.006;
      }
    } else if (uStyle > 2.5 && uStyle < 3.5) {
      // 星轨:每个字绕自己的中心慢慢转,角度按字序错开
      float a = uTime * 0.42 + ch * 0.9;
      float ca = cos(a);
      float sa = sin(a);
      local.xy = mat2(ca, -sa, sa, ca) * local.xy;
      local.z += sin(uTime * 1.3 + ph) * 0.055;
    } else if (uStyle > 3.5 && uStyle < 4.5) {
      // 爆聚:鼓点把粒子沿径向炸开,随后弹力吸回原位。
      // 2026-11-20 可读性修复:原来**全部**粒子一起炸、回落又慢(2.4 的衰减),
      // 快歌鼓点密时几乎一直停在炸开的星屑态,一句字都读不出。三处改动:
      //   ① ~55% 留作字芯,永远不炸(和落沙同一思路);
      //   ② 炸开幅度砍小(原来最远 1.65 字高 → 现在 0.7);
      //   ③ 回落加快(衰减 2.4 → 4.6),两拍之间就收拢回字形。
      float dtb3 = uTime - uBeatTime;
      float burst = dtb3 > 0.0 ? exp(-dtb3 * 4.6) * uBeat : 0.0;
      float isCore = step(0.55, fract(aRand * 23.3));
      float b = burst * (1.0 - isCore);
      float r = length(local.xy);
      vec2 dir = r > 0.0001 ? local.xy / r : vec2(cos(ph), sin(ph));
      // 每颗粒子炸开的距离略有差异,避免齐刷刷一个球面
      float reach = b * (0.18 + fract(aRand * 29.3) * 0.52);
      local.xy += dir * reach;
      local.z += b * (fract(aRand * 11.7) - 0.5) * 0.4;
      // 炸开时轻微旋转,收拢时回正
      float spin = b * 0.3 * fract(aRand * 7.9);
      float cs2 = cos(spin);
      float sn2 = sin(spin);
      local.xy = mat2(cs2, -sn2, sn2, cs2) * local.xy;
    } else if (uStyle > 4.5 && uStyle < 5.5) {
      // ── 漩涡 ── 第三维用于「侧摆」而不是整圈翻转。
      // 2026-11-24 修：原来 spinY 随 uTime 无限增长(0.5~0.95rad/s)，字几秒就翻到
      // 侧面(压成一条线)再翻过去(镜像反字)，每个字相位还不同 → 整行此起彼伏翻滚，
      // 既晕又读不出。改成绕字心的小角度摆动(±0.2~0.34rad≈±19°)，永远不翻面，字
      // 始终正着；ch 错相位保留漩涡的错落感，但不再天旋地转。
      float spinY = sin(uTime * 0.85 + ch * 0.8) * (0.2 + uBass * 0.14);
      float cy = cos(spinY);
      float sy = sin(spinY);
      vec2 xz = mat2(cy, -sy, sy, cy) * local.xz;
      local.x = xz.x;
      local.z = xz.y;

      float r2 = length(local.xy);
      float phase = uTime * 1.2 + r2 * 6.0 + ch * 0.6 - uBeat * 1.0;
      vec2 dir2 = r2 > 0.0001 ? local.xy / r2 : vec2(0.0);
      local.xy += dir2 * sin(phase) * (0.014 + uBass * 0.026);

      float dtb4 = uTime - uBeatTime;
      float jet = dtb4 > 0.0 ? exp(-dtb4 * 3.2) * uBeat : 0.0;
      local.z += jet * (fract(aRand * 23.7) - 0.35) * 0.7;
    } else if (uStyle > 5.5 && uStyle < 6.5) {
      // ── 丝绸波 ── 相位跟每个字的世界 x 走，波就从左往右流，不是整行齐步上下。
      // z 轴起伏最大，配合透视相机有真实的前后层次；字的切线方向再扭一下，像布被卷起。
      float wx = c.x + local.x;
      // 2026-11-24 放缓：波速 2.6→1.5、z 幅度上限 0.6→0.36 字高、扭转 0.26→0.16，
      // 波还是从左往右流，但不再前后穿梭得让人眼晕。
      float phase2 = wx * 1.6 - uTime * 1.5;
      local.z += sin(phase2) * (0.16 + uBass * 0.2);
      local.y += sin(wx * 1.15 - uTime * 1.2) * (0.04 + uBass * 0.05);
      float tilt = cos(phase2) * 0.16;
      float ct = cos(tilt);
      float st = sin(tilt);
      vec2 yz = mat2(ct, -st, st, ct) * local.yz;
      local.y = yz.x;
      local.z = yz.y;
      // 拍点：一道冲击波从左扫到右（用平方而不是 pow，避开负底数未定义）
      float dtb5 = uTime - uBeatTime;
      float head = dtb5 * 3.0 - 2.2;
      float dd = (wx - head) * 0.9;
      float sweep = dtb5 > 0.0 ? exp(-dd * dd) * uBeat : 0.0;
      local.z += sweep * 0.38;
    } else if (uStyle > 6.5) {
      // ── 心跳 ── 一次拍点打出「咚—哒」双峰，字从字心径向胀开 + 沿 z 轴弹出，
      // 再被弹力吸回。比爆炸克制，却比逐字轻跳更有冲击。
      float dtb6 = uTime - uBeatTime;
      // 2026-11-24 放缓：抖动频率 17/22→10.5/13.5rad、衰减放慢，z 弹出 0.83→0.52 字高。
      // 保留「咚—哒」双峰的个性，但从急促弹跳变成绵柔搏动。
      float thump = dtb6 > 0.0 ? exp(-dtb6 * 5.0) * sin(dtb6 * 10.5) : 0.0;
      float e = dtb6 - 0.2;
      float echo = e > 0.0 ? exp(-e * 6.5) * sin(e * 13.5) * 0.5 : 0.0;
      float pump = (thump + echo) * (0.4 + uBeat * 0.6);
      // 没拍点（暂停/静音）时留一点常时的错峰呼吸，字不会变成死的正点阵
      pump += sin(uTime * 1.5 + ch * 1.4) * 0.04 * (1.0 - uBeat);
      vec2 dir3 = length(local.xy) > 0.0001 ? normalize(local.xy) : vec2(cos(ph), sin(ph));
      local.xy += dir3 * pump * (0.08 + fract(aRand * 31.7) * 0.1);
      local.z += pump * (0.18 + fract(aRand * 7.3) * 0.34);
    }

    vec3 pos = c + local;

    vec4 mv = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mv;

    // 点更小、随低频涨得也更克制 —— 大颗粒满屏飘是"格格不入"的主因之一
    float size = uSize * mix(uScaleL, uScaleT, m) * (0.62 + aRand * 0.66) * (1.0 + uBass * 0.18);
    gl_PointSize = size * (1.0 - 0.45 * arc) * uPixelScale / max(0.6, -mv.z);

    // 亮度:高频只做很轻的点缀(不再是明暗剧烈闪烁),复制点按份数摊薄
    float w = mix(aWL, aWT, m);
    vGlow = (0.78 + aRand * 0.34) * (0.9 + uHigh * 0.28) * w * (1.0 - 0.45 * arc);
  }
`

// GLSL 没有函数返回值简写,单独写一个 inline 表达式更省事
const VERT_FIX = VERT

const FRAG = /* glsl */ `
  uniform vec3 uA;
  uniform vec3 uB;
  uniform vec3 uC;
  uniform float uOpacity;

  varying float vTint;
  varying float vGlow;

  void main() {
    // 圆形点:中心实、边缘化开。字形要清晰,所以中心给到接近实心。
    float d = length(gl_PointCoord - 0.5);
    if (d > 0.5) discard;
    float core = smoothstep(0.44, 0.08, d);
    float a = core * core * 0.82 + smoothstep(0.3, 0.0, d) * 0.5;

    vec3 col = mix(uA, uB, vTint);
    col = mix(col, uC, smoothstep(0.55, 1.0, vTint));

    // 字芯轻微推向白,保留一点"灯管"质感,但不像以前那样大面积过曝
    col = mix(col, vec3(1.0), smoothstep(0.2, 0.0, d) * 0.16);

    // 正常混合:笔画密集处不会叠白。vGlow 只做很轻的明暗起伏。
    gl_FragColor = vec4(col * (0.82 + vGlow * 0.18), a * uOpacity * clamp(vGlow, 0.0, 1.0));
  }
`

// ─────────────────────────────────────────────────────────────
// 文字 → 点云
// ─────────────────────────────────────────────────────────────
/**
 * 把一行字采样成点云。带 '\n' 的文本按显式换行(页面那边已经折好行);
 * 否则 perLine > 0 且超长时自动折行 —— 手机竖屏一行塞不下 12 个字,
 * 硬塞的话字高只剩 30px,糊成一条虚线。
 *
 * @returns {null | {pos, center, charT, tint, count, width, height}}
 */
function buildGlyph(raw, {
  fontSize = 132, gap = 3, tracking = 0.1, maxChars = 30, maxPoints = 4000, perLine = 0,
} = {}) {
  // 显式换行(页面已经折好的行)先拆开;逐行归一化空白,空行丢掉
  const srcLines = String(raw || '').split('\n')
    .map(l => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
  if (!srcLines.length) return null

  const fs = fontSize
  const track = fs * tracking

  const base = document.createElement('canvas').getContext('2d')
  base.font = `700 ${fs}px ${FONT_STACK}`

  let lines
  let all
  if (srcLines.length > 1) {
    // 已折好的行:不再二次折行,只保留总字数兜底
    let budget = maxChars
    lines = []
    for (const l of srcLines) {
      const cs = [...l].slice(0, Math.max(0, budget))
      if (!cs.length) break
      lines.push(cs)
      budget -= cs.length
      if (budget <= 0) break
    }
  } else {
    all = [...srcLines[0]].slice(0, maxChars)
    // 折行。中文按字数均分(12 字 3 行 = 4/4/4,不会出现 5/5/2);
    // 带空格的(英文)必须按单词断,不然会出现 "Let's go part / y party all n" 这种断词。
    if (perLine > 0 && all.length > perLine) {
      if (all.includes(' ')) {
        // 按空格切成"词 + 尾随空格",贪心塞行,超过每行字数就换行
        const words = []
        let w = ''
        for (const ch of all) {
          w += ch
          if (ch === ' ') { words.push(w); w = '' }
        }
        if (w) words.push(w)
        lines = []
        let cur = ''
        for (const word of words) {
          if (cur && cur.length + word.length > perLine) {
            lines.push([...cur.replace(/\s+$/, '')])
            cur = word
          } else {
            cur += word
          }
        }
        if (cur.replace(/\s+$/, '')) lines.push([...cur.replace(/\s+$/, '')])
      } else {
        const rows = Math.ceil(all.length / perLine)
        const per = Math.ceil(all.length / rows)
        lines = []
        for (let i = 0; i < all.length; i += per) lines.push(all.slice(i, i + per))
      }
    } else {
      lines = [all]
    }
  }
  all = lines.flat()
  if (!all.length) return null

  const offsets = []
  let acc = 0
  for (const l of lines) {
    offsets.push(acc)
    acc += l.length
  }

  // 逐行量字宽 —— 折行会吃掉行尾空格,不能再用全局字数下标去查宽度
  const lw = lines.map(l => l.map(ch => base.measureText(ch).width))

  const lineW = li => {
    let w = 0
    for (let i = 0; i < lines[li].length; i++) w += lw[li][i] + track
    return Math.max(0, w - track)
  }

  const LH = fs * 1.28
  const padX = Math.ceil(fs * 0.16)
  const padY = Math.ceil(fs * 0.14)
  const maxLineW = Math.max(...lines.map((_, i) => lineW(i)))

  const cw = Math.min(5600, Math.ceil(maxLineW) + padX * 2)
  const ch = Math.ceil(LH * lines.length + padY * 2)

  const canvas = document.createElement('canvas')
  canvas.width = cw
  canvas.height = ch
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  ctx.font = `700 ${fs}px ${FONT_STACK}`
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.fillStyle = '#fff'

  // 每个字的中心(做逐字刚体运动要用),先把位置画清楚再采样
  const charCX = new Float32Array(all.length)
  const charCY = new Float32Array(all.length)
  for (let li = 0; li < lines.length; li++) {
    let pen = (cw - lineW(li)) / 2
    const baseline = padY + LH * li + LH * 0.5
    for (let i = 0; i < lines[li].length; i++) {
      const gi = offsets[li] + i
      const c = lines[li][i]
      const w = lw[li][i]
      charCX[gi] = pen + w / 2
      charCY[gi] = baseline
      if (c !== ' ') ctx.fillText(c, pen, baseline)
      pen += w + track
    }
  }

  const data = ctx.getImageData(0, 0, cw, ch).data
  const step = Math.max(3, Math.round(gap))
  const px = []
  const py = []
  const pi = []
  const charOfX = new Int16Array(cw)

  for (let li = 0; li < lines.length; li++) {
    // 该行像素列 → 全局字序号(逐行重建,采样时 O(1) 查)
    charOfX.fill(-1)
    let pen = (cw - lineW(li)) / 2
    for (let i = 0; i < lines[li].length; i++) {
      const gi = offsets[li] + i
      const w = lw[li][i]
      const a = Math.max(0, Math.floor(pen) - 1)
      const b = Math.min(cw, Math.ceil(pen + w + track) + 1)
      for (let k = a; k < b; k++) charOfX[k] = gi
      pen += w + track
    }
    const yTop = Math.round(padY + LH * li)
    const yBot = Math.min(ch, Math.round(yTop + LH))
    for (let y = yTop; y < yBot; y += step) {
      const row = y * cw
      for (let x = 0; x < cw; x += step) {
        if (data[(row + x) * 4 + 3] < 118) continue
        const ci = charOfX[x]
        if (ci < 0) continue
        px.push(x)
        py.push(y)
        pi.push(ci)
      }
    }
  }
  if (!px.length) return null

  // 超上限就等距抽稀 —— 字形轮廓不会塌,只是点稀一点
  const stride = Math.max(1, Math.ceil(px.length / maxPoints))
  const n = Math.ceil(px.length / stride)
  const pos = new Float32Array(n * 3)
  const center = new Float32Array(n * 3)
  const charT = new Float32Array(n)
  const tint = new Float32Array(n)

  const s = 1 / fs
  const last = Math.max(1, all.length - 1)
  const cx = cw / 2
  const cy = ch / 2

  for (let i = 0, k = 0; k < n; i += stride, k++) {
    const ci = pi[i]
    const o3 = k * 3
    // 世界坐标:一个字高 = 1 单位,整块居中
    pos[o3] = (px[i] - cx) * s
    pos[o3 + 1] = -(py[i] - cy) * s
    pos[o3 + 2] = (Math.random() - 0.5) * 0.04

    center[o3] = (charCX[ci] - cx) * s
    center[o3 + 1] = -(charCY[ci] - cy) * s
    center[o3 + 2] = 0

    const byChar = ci / last
    charT[k] = byChar
    tint[k] = byChar
  }

  return { pos, center, charT, tint, count: n, width: maxLineW * s, height: ch * s }
}

// 一行字有多宽(1 单位 = 一个字高)。用来决定折几行,避免按字数瞎猜
let _measureCtx = null
function measureUnits(text) {
  if (!_measureCtx) {
    _measureCtx = document.createElement('canvas').getContext('2d')
    _measureCtx.font = `700 132px ${FONT_STACK}`
  }
  return _measureCtx.measureText(text).width / 132
}

// ─────────────────────────────────────────────────────────────
// 一套粒子:两个落点(A=歌词 / B=歌名)
// ─────────────────────────────────────────────────────────────
function createField({ cap, pointSize, opacity }) {
  const geo = new THREE.BufferGeometry()
  const buf = {
    position: new Float32Array(cap * 3),
    aTitle: new Float32Array(cap * 3),
    aCenter: new Float32Array(cap * 3),
    aCTitle: new Float32Array(cap * 3),
    aCharL: new Float32Array(cap),
    aCharT: new Float32Array(cap),
    aDelay: new Float32Array(cap),
    aRand: new Float32Array(cap),
    aTint: new Float32Array(cap),
    aWL: new Float32Array(cap),
    aWT: new Float32Array(cap),
  }
  for (const key of Object.keys(buf)) {
    const a = buf[key]
    geo.setAttribute(key, new THREE.BufferAttribute(a, key === 'position' || key === 'aTitle' || key === 'aCenter' || key === 'aCTitle' ? 3 : 1))
  }
  geo.setDrawRange(0, 0)

  // 每颗粒子一个固定随机数:整条命都不变,抖动/大小才不会逐帧闪
  const rand = new Float32Array(cap)
  for (let i = 0; i < cap; i++) rand[i] = Math.random()

  const shared = {
    uA: { value: new THREE.Color('#6ee7d7') },
    uB: { value: new THREE.Color('#4d9dff') },
    uC: { value: new THREE.Color('#b07cff') },
    uPixelScale: { value: 400 },
    uTime: { value: 0 },
    uBeatTime: { value: -10 },
    uBeat: { value: 0 },
    uMorph: { value: 0 },
    uFresh: { value: 1 },
    uScaleL: { value: 1 },
    uScaleT: { value: 1 },
    uBass: { value: 0 },
    uHigh: { value: 0 },
    // 风格相关:切风格只写这四个值,粒子/buffer/draw call 全部复用
    uStyle: { value: 0 },
    uArc: { value: 1 },
    uSize: { value: pointSize },
    uOpacity: { value: opacity },
    uGround: { value: -2.6 },
  }

  const material = new THREE.ShaderMaterial({
    vertexShader: VERT_FIX,
    fragmentShader: FRAG,
    uniforms: shared,
    // 用正常混合,不再 additive:
    //   additive 在明亮预设上会把字叠成一团白(过曝),和画面糊在一起。
    //   正常混合下字是实色,颜色能跟着画面主色走,亮暗预设都清晰。
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.NormalBlending,
  })

  const points = new THREE.Points(geo, material)
  points.frustumCulled = false // buffer 按上限预分配,包围球没法信

  // 以前这里还有一层 additive 柔光晕 —— 它正是亮预设上过曝成一团白的元凶,
  // 已去掉。霓虹质感改由片元里"字芯推向白、边缘留纯色"来做,不靠叠色。

  const group = new THREE.Group()
  group.add(points)

  // 源:两套字(归一化坐标,1 单位 = 一行字高)
  let srcL = null
  let srcT = null
  let nDraw = 0

  /** 把两套字铺到粒子上。scale/offset 在这儿烘进顶点,所以 morph 是纯世界空间插值 */
  function apply(scaleL, scaleT, yL, yT) {
    const nL = srcL ? srcL.count : 0
    const nT = srcT ? srcT.count : 0
    if (!nL && !nT) {
      geo.setDrawRange(0, 0)
      nDraw = 0
      return
    }
    const N = Math.min(cap, Math.max(nL, nT))
    // 复制了几份就摊薄几份:不然短句(点少)被复制 4 遍会叠成一团白
    const wL = nL ? Math.min(1, nL / N) : 1
    const wT = nT ? Math.min(1, nT / N) : 1
    const pxL = srcL ? srcL.pos : null
    const pxT = srcT ? srcT.pos : null
    const cxL = srcL ? srcL.center : null
    const cxT = srcT ? srcT.center : null

    for (let i = 0; i < N; i++) {
      const o3 = i * 3
      const li = nL ? Math.min(nL - 1, (i * nL / N) | 0) : -1
      const ti = nT ? Math.min(nT - 1, (i * nT / N) | 0) : -1
      // 一侧缺失时两边都用另一侧 → morph 变成原地不动,不会飞丢
      const sla = li >= 0 ? li : ti
      const sti = ti >= 0 ? ti : li
      const r = rand[i]
      const jx = (r - 0.5) * 0.012
      const jy = ((r * 7.13) % 1 - 0.5) * 0.012

      if (pxL) {
        buf.position[o3] = pxL[sla * 3] * scaleL + jx
        buf.position[o3 + 1] = pxL[sla * 3 + 1] * scaleL + jy + yL
        buf.position[o3 + 2] = pxL[sla * 3 + 2] * scaleL
        buf.aCenter[o3] = cxL[sla * 3] * scaleL
        buf.aCenter[o3 + 1] = cxL[sla * 3 + 1] * scaleL + yL
        buf.aCenter[o3 + 2] = 0
        buf.aCharL[i] = srcL.charT[sla]
      } else {
        buf.position[o3] = pxT[sti * 3] * scaleT + jx
        buf.position[o3 + 1] = pxT[sti * 3 + 1] * scaleT + jy + yT
        buf.position[o3 + 2] = pxT[sti * 3 + 2] * scaleT
        buf.aCenter[o3] = cxT[sti * 3] * scaleT
        buf.aCenter[o3 + 1] = cxT[sti * 3 + 1] * scaleT + yT
        buf.aCenter[o3 + 2] = 0
        buf.aCharL[i] = srcT.charT[sti]
      }

      if (pxT) {
        buf.aTitle[o3] = pxT[sti * 3] * scaleT + jx
        buf.aTitle[o3 + 1] = pxT[sti * 3 + 1] * scaleT + jy + yT
        buf.aTitle[o3 + 2] = pxT[sti * 3 + 2] * scaleT
        buf.aCTitle[o3] = cxT[sti * 3] * scaleT
        buf.aCTitle[o3 + 1] = cxT[sti * 3 + 1] * scaleT + yT
        buf.aCTitle[o3 + 2] = 0
        buf.aCharT[i] = srcT.charT[sti]
        // 起飞顺序跟着歌名的字序走,而且同一目标字只留一点随机 ——
        // 乱序随机会把"字一股股飞过来"打散成一团噪点云
        buf.aDelay[i] = Math.min(1, srcT.charT[sti] * 0.86 + rand[i] * 0.14)
      } else if (pxL) {
        buf.aTitle[o3] = buf.position[o3]
        buf.aTitle[o3 + 1] = buf.position[o3 + 1]
        buf.aTitle[o3 + 2] = buf.position[o3 + 2]
        buf.aCTitle[o3] = buf.aCenter[o3]
        buf.aCTitle[o3 + 1] = buf.aCenter[o3 + 1]
        buf.aCTitle[o3 + 2] = 0
        buf.aCharT[i] = buf.aCharL[i]
        buf.aDelay[i] = Math.min(1, buf.aCharL[i] * 0.62 + rand[i] * 0.38)
      }

      buf.aRand[i] = r
      buf.aTint[i] = (pxL ? srcL.tint[sla] : srcT.tint[sti])
      buf.aWL[i] = wL
      buf.aWT[i] = wT
    }

    for (const key of Object.keys(buf)) geo.attributes[key].needsUpdate = true
    geo.setDrawRange(0, N)
    nDraw = N
    shared.uScaleL.value = scaleL
    shared.uScaleT.value = scaleT
  }

  return {
    object: group,
    core: points,
    shared,
    get dataCount() { return nDraw },
    get lyric() { return srcL },
    get title() { return srcT },
    setLyric(glyph) { srcL = glyph },
    setTitle(glyph) { srcT = glyph },
    apply,
    setPixelScale(v) { shared.uPixelScale.value = v },
    dispose() {
      geo.dispose()
      material.dispose()
    },
  }
}

// ─────────────────────────────────────────────────────────────
// 主入口
// ─────────────────────────────────────────────────────────────
export function createLyricFx({ container, getAnalyser, isPlaying = () => false, isMobile = false, styleId = 'classic' }) {
  if (!container) return null

  const renderer = new THREE.WebGLRenderer({
    alpha: true,
    antialias: false,
    powerPreference: 'high-performance',
    stencil: false,
  })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobile ? 1.5 : 2))
  renderer.setClearColor(0x000000, 0)
  renderer.domElement.className = 'viz-canvas-lyricfx'
  container.appendChild(renderer.domElement)

  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 120)
  camera.position.set(0, 0, 8)
  camera.lookAt(0, 0, 0)

  // 手机上一个页面已经有两块 WebGL(自研场景 + MilkDrop),粒子砍半,别抢 GPU
  const cap = isMobile ? CAP_MOBILE : CAP
  // 点更小、整体更淡:字是画面的注解,不是盖住 MilkDrop 的主角
  const field = createField({ cap, pointSize: 0.05, opacity: 0.7 })
  const root = new THREE.Group()
  root.add(field.object)
  scene.add(root)

  // ── 风格 ──
  // 只有三种粒子风格会走到这里;跳动/段落走 lyricTextFx.js 的 DOM 层。
  let cfg = getLyricStyle(styleId)
  let currentStyleId = cfg.id

  // 落沙/爆炸的 idleBeats=0:不参与"拼歌名"编排,粒子始终待在歌词上做自己的事
  const canMorph = () => cfg.idleBeats > 0

  function applyStyle(id) {
    const s = getLyricStyle(id)
    cfg = s
    currentStyleId = s.id
    const u = field.shared
    u.uStyle.value = s.style
    u.uArc.value = s.arc
    u.uSize.value = s.pointSize
    u.uOpacity.value = s.opacity
    return s.id
  }

  // ── 频谱 / 拍点 ──
  // 判定逻辑全在 beat.js(LAB 场景、重力字块、页面级 UI 共用同一套),
  // 这里只负责把「命中一拍」翻译成自己的编排事件。
  const detector = createBeatDetector({ getAnalyser, isPlaying })
  let beatTime = -10
  let beatCount = 0

  // ── 拼歌名状态机 ──
  // idle:只有歌词 → up:逐拍拼歌名 → hold:摆几拍 → down:散回歌词
  let phase = 'idle'
  let morph = 0
  let morphTarget = 0
  let holdBeats = 0
  let idleBeats = 0
  let fresh = 1          // 0→1,换行时从四周聚拢
  let pendingFresh = false

  // 首次应用风格(uniform 初值);此时上面的状态变量都已声明,可以安全重置 morph
  applyStyle(styleId)

  // 切风格:从会拼歌名的切到落沙/爆炸时,立刻收回歌词态,别卡在半途的歌名上
  function setStyle(id) {
    const real = applyStyle(id)
    if (!canMorph()) {
      phase = 'idle'
      morph = 0
      morphTarget = 0
    }
    return real
  }

  function onBeat() {
    beatCount++
    if (phase === 'idle') {
      // 落沙/爆炸(idleBeats=0)不拼歌名,永远停在歌词态做自己的动画
      if (!canMorph()) return
      if (idleBeats > 0) idleBeats--
      else if (field.title) {
        phase = 'up'
        morphTarget = 1 / STEPS_UP
      }
      return
    }
    if (phase === 'up') {
      morphTarget = Math.min(1, morphTarget + 1 / STEPS_UP)
      if (morphTarget >= 1) { phase = 'hold'; holdBeats = HOLD_BEATS }
      return
    }
    if (phase === 'hold') {
      if (--holdBeats <= 0) phase = 'down'
      return
    }
    // down
    morphTarget = Math.max(0, morphTarget - 1 / STEPS_DOWN)
    if (morphTarget <= 0) {
      phase = 'idle'
      idleBeats = cfg.idleBeats
    }
  }

  function readLevels(dt) {
    const s = detector.update(dt)
    if (s.hit) {
      beatTime = elapsed
      onBeat()   // onBeat 内部维护 beatCount 与拼歌名的编排推进
    }
    return { bass: s.levels.bass, high: s.levels.high, beat: s.beat }
  }

  // ── 指针视差 ──
  const pointer = { x: 0, y: 0, tx: 0, ty: 0 }

  // ── 主循环 ──
  let raf = 0
  let last = 0
  let elapsed = 0
  let running = false

  // 两套字的当前缩放(位置是烘进顶点的,缩放变了要重铺)
  let scaleL = 1
  let scaleT = 1

  // 两块字能占的区域(世界单位)。字只占画面中间一块,四周留给 MilkDrop 发挥;
  // 高度这一项是给超长歌词兜底的:折成多行时按高度收,整块不会顶出屏幕。
  const safe = isMobile ? SAFE.mobile : SAFE.desktop

  function viewMetrics() {
    const visH = 2 * camera.position.z * Math.tan((FOV * Math.PI) / 360)
    const visW = visH * camera.aspect
    return { W: visW * safe.w, H: visH * safe.h, TW: visW * (isMobile ? 0.74 : 0.58) }
  }

  function fitScales() {
    const { W, H, TW } = viewMetrics()
    const L = field.lyric
    const T = field.title
    const nextL = L ? Math.min(1, W / L.width, H / L.height) : scaleL
    const nextT = T ? Math.min(isMobile ? 1.25 : 1.65, TW / T.width, H / T.height) : scaleT
    if (Math.abs(nextL - scaleL) < 0.004 && Math.abs(nextT - scaleT) < 0.004 && field.dataCount) return
    scaleL = nextL
    scaleT = nextT
    repaint()
  }

  function repaint() {
    field.apply(scaleL, scaleT, safe.y, TITLE_Y)
  }

  function frame(now) {
    if (!running) return
    raf = requestAnimationFrame(frame)
    const dt = last ? Math.min((now - last) / 1000, 0.08) : 0.016
    last = now
    elapsed += dt

    // 换行动画:等真的回到歌词态才开始聚拢(在歌名态换了行,玩家看不见)
    if (pendingFresh && morph < 0.25) {
      fresh = 0
      pendingFresh = false
    }
    fresh = Math.min(1, fresh + dt * 2.6)

    const { bass, high, beat } = readLevels(dt)

    pointer.x += (pointer.tx - pointer.x) * Math.min(1, dt * 3.5)
    pointer.y += (pointer.ty - pointer.y) * Math.min(1, dt * 3.5)

    // 没有歌词(前奏/间奏)时,歌名就是主角,一直摆着 —— 但落沙/爆炸不拼歌名,跳过
    if (!field.lyric && field.title && canMorph()) {
      phase = 'hold'
      morphTarget = 1
      holdBeats = Math.max(holdBeats, 1)
    }
    // 拍点断了(暂停 / 静音段 / 切歌空档)就别让粒子卡在航线中间 ——
    // 编排是逐拍推进的,没有拍子就会停在一个"半成品歌名"上,永远散着
    if (elapsed - beatTime > 2.2) {
      phase = 'idle'
      idleBeats = 0
      morphTarget = field.lyric ? 0 : 1
    }
    morph += (morphTarget - morph) * Math.min(1, dt * 9.5)

    root.rotation.y = pointer.x * cfg.sway + Math.sin(elapsed * 0.25) * cfg.sway * 0.22
    root.rotation.x = -pointer.y * cfg.sway * 0.5 + Math.sin(elapsed * 0.19) * cfg.sway * 0.12
    // 低频把整块往前推一点 —— 最便宜的冲击感
    root.position.z = bass * 0.3

    fitScales()

    easeColor(dt)
    const u = field.shared
    u.uTime.value = elapsed
    u.uBeatTime.value = beatTime
    u.uBeat.value = beat
    u.uMorph.value = morph
    u.uFresh.value = fresh
    u.uBass.value = bass
    u.uHigh.value = high

    renderer.render(scene, camera)
  }

  // 一行放不下就折行,折几行交给 fitPerLine 按"可用宽 × 可用高"求最优。
  // 只按宽度算行数会让长句折出五六行,整块高度顶出屏幕(旧 bug)。
  function perLineFor(text) {
    const chars = [...text]
    if (!chars.length) return 0
    const { W, H } = viewMetrics()
    // units 用真实字宽:英文只有中文一半宽,只按字数猜会折出孤儿行
    return fitPerLine({ units: measureUnits(text), chars: chars.length, width: W, height: H })
  }

  let lastLine = ''
  let lastPerLine = -1

  function applyLine(raw) {
    // 超长行(歌词库里真有 60~100 字的行)收在 MAX_LINE_CHARS,末尾加省略号告诉用户还有
    const chars = [...(raw || '')]
    const clipped = chars.length > MAX_LINE_CHARS
      ? `${chars.slice(0, MAX_LINE_CHARS - 1).join('')}…`
      : (raw || '')
    lastLine = clipped
    lastPerLine = perLineFor(clipped)
    field.setLyric(buildGlyph(wrapLyric(clipped, lastPerLine), {
      gap: 3, tracking: 0.12, maxChars: MAX_LINE_CHARS, maxPoints: cap, perLine: 0,
    }))
    scaleL = 1
    repaint()
    // 正在歌名态换了行:聚拢动画留到散回歌词那一刻再放,否则看不见
    pendingFresh = morph > 0.25
    fresh = pendingFresh ? 1 : 0
    // 正在拼歌名就让它拼完(就差一两拍),已经摆起来了才立刻散回,别把新词压没
    if (phase === 'hold') phase = 'down'
  }

  function applyTitle(title) {
    // "T1213121（AI 新唱）"这种把括号里的版本说明砍掉,歌名才不会被撑成一条
    const t = String(title || '').replace(/\s+/g, ' ').split(/[（(【\[]/)[0].trim()
    // 手机竖屏一行塞不下长歌名,折成两行(桌面横屏没这问题)
    field.setTitle(buildGlyph(t, {
      gap: 3, tracking: 0.16, maxChars: 16, maxPoints: cap,
      perLine: isMobile ? 6 : 0,
    }))
    scaleT = 1
    repaint()
    // 换歌:让这些粒子逐拍把歌名拼出来亮个相,再散回歌词
    // 落沙/爆炸不拼歌名(它们有自己的编排),只在会拼的风格里入场
    if (field.title && canMorph()) {
      phase = 'up'
      morphTarget = 1 / STEPS_UP
      idleBeats = 0
    }
  }

  function resize() {
    const w = Math.max(1, container.clientWidth)
    const h = Math.max(1, container.clientHeight)
    const heightPx = h * renderer.getPixelRatio()
    renderer.setSize(w, h, false)
    renderer.domElement.style.width = '100%'
    renderer.domElement.style.height = '100%'
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    field.setPixelScale(heightPx / (2 * Math.tan((FOV * Math.PI) / 360)))
    // 落沙的地面:视口底边往上一小截,沙粒堆在这条线附近
    const visH = 2 * camera.position.z * Math.tan((FOV * Math.PI) / 360)
    field.shared.uGround.value = -visH / 2 + 0.32
    // 宽度变了可能要重新折行(横竖屏切换),只在这件事真的变了时重建
    if (lastLine && perLineFor(lastLine) !== lastPerLine) applyLine(lastLine)
    else fitScales()
  }

  // ── 配色:目标色 + 每帧平滑 ─────────────────────────────────
  // setPalette 来自站内配色方案( LAB 场景 / 手动切换 ),直接给三色。
  // setFrameColor 来自当前 MilkDrop 画面采样,只给一个主色,这里派生出同系的
  // 深浅三色 —— 字的颜色就跟画面是一个调色盘,不再各染各的。
  const target = {
    a: new THREE.Color('#6ee7d7'),
    b: new THREE.Color('#4d9dff'),
    c: new THREE.Color('#b07cff'),
  }

  function setPalette(p) {
    target.a.set(p.a)
    target.b.set(p.b)
    target.c.set(p.c)
  }

  function setFrameColor(hex) {
    const base = new THREE.Color(hex)
    const hsl = { h: 0, s: 0, l: 0 }
    base.getHSL(hsl)
    // 主色 → 亮一档 → 色相微移的邻色,保持同系但有余韵;限亮度别糊成白
    target.a.setHSL(hsl.h, Math.min(0.85, hsl.s * 0.9 + 0.12), Math.min(0.72, hsl.l * 0.5 + 0.42))
    target.b.setHSL(hsl.h, hsl.s, Math.min(0.68, hsl.l * 0.55 + 0.36))
    target.c.setHSL((hsl.h + 0.045) % 1, Math.min(0.85, hsl.s * 0.95 + 0.08), Math.min(0.66, hsl.l * 0.5 + 0.4))
  }

  function easeColor(dt) {
    const k = Math.min(1, dt * 2.2)
    const { uA, uB, uC } = field.shared
    uA.value.lerp(target.a, k)
    uB.value.lerp(target.b, k)
    uC.value.lerp(target.c, k)
  }

  function start() {
    if (running) return
    running = true
    // WebGL canvas 停帧后最后一帧会留在屏幕上,切到文字风格时必须藏掉,
    // 否则两套渲染器的画面会叠在一起。
    renderer.domElement.style.display = ''
    last = 0
    raf = requestAnimationFrame(frame)
  }

  function stop() {
    running = false
    if (raf) cancelAnimationFrame(raf)
    raf = 0
    renderer.domElement.style.display = 'none'
  }

  function setPointer(nx, ny) {
    pointer.tx = Math.max(-1, Math.min(1, nx))
    pointer.ty = Math.max(-1, Math.min(1, ny))
  }

  function dispose() {
    stop()
    field.dispose()
    scene.clear()
    renderer.dispose()
    if (renderer.domElement.parentNode === container) container.removeChild(renderer.domElement)
  }

  resize()

  return {
    start,
    stop,
    resize,
    setPointer,
    setPalette,
    /** 用当前画面主色给字上色(从 MilkDrop 画布采样),会平滑过渡 */
    setFrameColor,
    /** 换一行歌词;传空串 = 前奏/间奏,粒子散成歌名 */
    setLine: text => applyLine(text),
    /** 换歌名:粒子会把它拼出来亮个相 */
    setTitle: title => applyTitle(title),
    /** 切粒子风格:只改几个 uniform,不重建粒子 */
    setStyle,
    get styleId() { return currentStyleId },
    // 调试探针(生产构建会被摇掉)
    ...(import.meta.env?.DEV ? {
      _debug: { field, camera, get morph() { return morph }, get phase() { return phase }, get beatCount() { return beatCount } },
    } : {}),
    dispose,
  }
}
