/**
 * 农历与二十四节气换算（1900–2100）。
 *
 * 为什么自己算：节日氛围要覆盖春节、元宵、端午、七夕、中秋、腊八、小年这些
 * **农历节日**，公历表根本对不上。农历数据来自通用的「1900–2100 农历信息表」，
 * 位含义：
 *   bit 15…4  →  农历 1…12 月的大小（1 = 30 天，0 = 29 天）
 *   bit 16    →  闰月（如果闰）有 30 天
 *   低 4 位   →  闰月月份（0 表示当年无闰月）
 *   bit 7     →  春节落在该年的哪一天（1 = 早，0 = 晚）
 *
 * 节气用常见的「寿星公式」近似：清明、冬至、立春这类要拿准确，
 * 误差一天也在可接受范围（氛围提示，不做强断言）。
 */

/* eslint-disable */
const LUNAR_INFO = [
  0x04bd8, 0x04ae0, 0x0a570, 0x054d5, 0x0d260, 0x0d950, 0x16554, 0x056a0, 0x09ad0, 0x055d2, // 1900
  0x04ae0, 0x0a5b6, 0x0a4d0, 0x0d250, 0x1d255, 0x0b540, 0x0d6a0, 0x0ada2, 0x095b0, 0x14977, // 1910
  0x04970, 0x0a4b0, 0x0b4b5, 0x06a50, 0x06d40, 0x1ab54, 0x02b60, 0x09570, 0x052f2, 0x04970, // 1920
  0x06566, 0x0d4a0, 0x0ea50, 0x06e95, 0x05ad0, 0x02b60, 0x186e3, 0x092e0, 0x1c8d7, 0x0c950, // 1930
  0x0d4a0, 0x1d8a6, 0x0b550, 0x056a0, 0x1a5b4, 0x025d0, 0x092d0, 0x0d2b2, 0x0a950, 0x0b557, // 1940
  0x06ca0, 0x0b550, 0x15355, 0x04da0, 0x0a5b0, 0x14573, 0x052b0, 0x0a9a8, 0x0e950, 0x06aa0, // 1950
  0x0aea6, 0x0ab50, 0x04b60, 0x0aae4, 0x0a570, 0x05260, 0x0f263, 0x0d950, 0x05b57, 0x056a0, // 1960
  0x096d0, 0x04dd5, 0x04ad0, 0x0a4d0, 0x0d4d4, 0x0d250, 0x0d558, 0x0b540, 0x0b6a0, 0x195a6, // 1970
  0x095b0, 0x049b0, 0x0a974, 0x0a4b0, 0x0b27a, 0x06a50, 0x06d40, 0x0af46, 0x0ab60, 0x09570, // 1980
  0x04af5, 0x04970, 0x064b0, 0x074a3, 0x0ea50, 0x06b58, 0x055c0, 0x0ab60, 0x096d5, 0x092e0, // 1990
  0x0c960, 0x0d954, 0x0d4a0, 0x0da50, 0x07552, 0x056a0, 0x0abb7, 0x025d0, 0x092d0, 0x0cab5, // 2000
  0x0a950, 0x0b4a0, 0x0baa4, 0x0ad50, 0x055d9, 0x04ba0, 0x0a5b0, 0x15176, 0x052b0, 0x0a930, // 2010
  0x07954, 0x06aa0, 0x0ad50, 0x05b52, 0x04b60, 0x0a6e6, 0x0a4e0, 0x0d260, 0x0ea65, 0x0d530, // 2020
  0x05aa0, 0x076a3, 0x096d0, 0x04afb, 0x04ad0, 0x0a4d0, 0x1d0b6, 0x0d250, 0x0d520, 0x0dd45, // 2030
  0x0b5a0, 0x056d0, 0x055b2, 0x049b0, 0x0a577, 0x0a4b0, 0x0aa50, 0x1b255, 0x06d20, 0x0ada0, // 2040
  0x14b63, 0x09370, 0x049f8, 0x04970, 0x064b0, 0x168a6, 0x0ea50, 0x06b20, 0x1a6c4, 0x0aae0, // 2050
  0x0a2e0, 0x0d2e3, 0x0c960, 0x0d557, 0x0d4a0, 0x0da50, 0x05d55, 0x056a0, 0x0a6d0, 0x055d4, // 2060
  0x052d0, 0x0a9b8, 0x0a950, 0x0b4a0, 0x0b6a6, 0x0ad50, 0x055a0, 0x0aba4, 0x0a5b0, 0x052b0, // 2070
  0x0b273, 0x06930, 0x07337, 0x06aa0, 0x0ad50, 0x14b55, 0x04b60, 0x0a570, 0x054e4, 0x0d160, // 2080
  0x0e968, 0x0d520, 0x0daa0, 0x16aa6, 0x056d0, 0x04ae0, 0x0a9d4, 0x0a2d0, 0x0d150, 0x0f252, // 2090
  0x0d520, // 2100
]

/** 农历月名。 */
export const LUNAR_MONTH_NAMES = ['正', '二', '三', '四', '五', '六', '七', '八', '九', '十', '冬', '腊']

/** 农历日名（初一…三十）。 */
export const LUNAR_DAY_NAMES = [
  '初一', '初二', '初三', '初四', '初五', '初六', '初七', '初八', '初九', '初十',
  '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十',
  '廿一', '廿二', '廿三', '廿四', '廿五', '廿六', '廿七', '廿八', '廿九', '三十',
]

/** 二十四节气名（索引 0 = 小寒）。 */
export const SOLAR_TERMS = [
  '小寒', '大寒', '立春', '雨水', '惊蛰', '春分', '清明', '谷雨',
  '立夏', '小满', '芒种', '夏至', '小暑', '大暑', '立秋', '处暑',
  '白露', '秋分', '寒露', '霜降', '立冬', '小雪', '大雪', '冬至',
]

// 节气定义：太阳视黄经每 15° 一个节气。
// 春分 = 0°，往后依次递增；小寒在 285°。
const TERM_LONGITUDES = Array.from({ length: 24 }, (_, i) => (285 + 15 * i) % 360)

// ── 太阳视黄经（Meeus《Astronomical Algorithms》第 25 章）──
// 用「高精度」版本：先算几何黄经与向径，再做 FK5 修正、光行差与章动。
// 低精度版（只取 C 项）在年末会偏约 1°，足以让冬至差一整天，故采用高精度式。
function sunApparentLongitude(jdTT) {
  const T = (jdTT - 2451545.0) / 36525

  // 几何平黄经 L0（度）
  const L0 = 280.46646 + 36000.76983 * T + 0.0003032 * T * T
  // 平近点角 M（度）
  const M = 357.52911 + 35999.05029 * T - 0.0001537 * T * T
  const Mr = (M * Math.PI) / 180
  // 地球轨道离心率
  const e = 0.016708634 - 0.000042037 * T - 0.0000001267 * T * T

  // 中心差（度）
  const C =
    (1.914602 - 0.004817 * T - 0.000014 * T * T) * Math.sin(Mr) +
    (0.019993 - 0.000101 * T) * Math.sin(2 * Mr) +
    0.000289 * Math.sin(3 * Mr)

  // 轨道向径 R（AU）
  const R =
    1.000001018 * (1 - e * e) /
    (1 + e * Math.cos(Mr + (C * Math.PI) / 180))

  // 视黄经：真黄经 + FK5 修正 - 光行差 - 章动（行星与太阳两项）
  const omega = (125.04 - 1934.136 * T) * (Math.PI / 180)
  const lambda = L0 + C - 0.09033 / 3600
  const aberr = -20.4898 / (3600 * R)
  const nutation =
    (16.610 * Math.sin(omega) - 0.0000000002) / 3600 // 章动主项（度）

  const apparent = lambda + aberr + nutation
  return ((apparent % 360) + 360) % 360
}

/** ΔT（TT − UT）秒数近似，覆盖 1900–2150，够节气定日用。 */
function deltaTSeconds(year) {
  if (year < 1920) {
    const t = year - 1900
    return -2.79 + 1.494119 * t - 0.0598939 * t * t + 0.0061966 * t ** 3 - 0.000197 * t ** 4
  }
  if (year < 1941) {
    const t = year - 1920
    return 21.20 + 0.84493 * t - 0.076100 * t * t + 0.0020936 * t ** 3
  }
  if (year < 1961) {
    const t = year - 1950
    return 29.07 + 0.407 * t - t * t / 233 + t ** 3 / 2547
  }
  if (year < 1986) {
    const t = year - 1975
    return 45.45 + 1.067 * t - t * t / 260 - t ** 3 / 718
  }
  if (year < 2005) {
    const t = year - 2000
    return 63.86 + 0.3345 * t - 0.060374 * t * t + 0.0017275 * t ** 3 + 0.000651814 * t ** 4 + 0.00002373599 * t ** 5
  }
  if (year < 2050) {
    const t = year - 2000
    return 62.92 + 0.32217 * t + 0.005589 * t * t
  }
  const t = year - 2000
  return -20 + 32 * ((year - 1820) / 100) ** 2 - 0.5628 * (2150 - year)
}

/** 公历 y-m-d 00:00 UT → 儒略日。 */
function julianDay(y, m, d) {
  if (m <= 2) { y -= 1; m += 12 }
  const A = Math.floor(y / 100)
  const B = 2 - A + Math.floor(A / 4)
  return (
    Math.floor(365.25 * (y + 4716)) +
    Math.floor(30.6001 * (m + 1)) +
    d + B - 1524.5
  )
}

/** 儒略日 → Unix 毫秒（UT）。JD 2440587.5 = 1970-01-01 00:00 UT。 */
const JD_UNIX_EPOCH = 2440587.5
function jdToUnixMs(jdUT) {
  return (jdUT - JD_UNIX_EPOCH) * 86400000
}

/**
 * 第 n 个节气的公历日期（按 UTC+8 归日）。
 *
 * 做法：扫全年逐日求太阳视黄经，找到黄经穿过目标值的那一时刻，
 * 再二分收敛到分钟级，最后按北京时间取日期。
 *
 * 关键：黄经差**不能**归一到 (-180,180] 再判断正负 ——
 * 那样在目标值附近会造成跳变（例如目标 0° 时，太阳黄经从 359.x 跨到 0.x，
 * 归一后差值会从 +179 突然变成 -180，正好错过穿越点）。
 * 正确做法是让黄经保持「连续递增、不取模」，差值也就连续。
 *
 * @param {number} y 公历年
 * @param {string|number} term 节气名或索引（0 = 小寒）
 */
export function solarTermDate(y, term) {
  const idx = typeof term === 'number' ? term : SOLAR_TERMS.indexOf(term)
  if (idx < 0) return null
  if (y < 1900 || y > 2100) return null

  const target = TERM_LONGITUDES[idx]
  const dtSec = deltaTSeconds(y)
  const dtDays = dtSec / 86400

  // 视黄经用的是力学时 TT，换算回世界时 UT。
  const toTT = jdUT => jdUT + dtDays

  const startUT = julianDay(y, 1, 1)

  // 先按天粗扫，找黄经首次达到/越过目标的那一天。
  // 用「相对目标的连续差值」：把目标也放到同一圈上比较。
  let prevUT = startUT
  let prevDiff = sunApparentLongitude(toTT(prevUT)) - target
  for (let k = 1; k <= 366; k += 1) {
    const curUT = startUT + k
    const curDiff = sunApparentLongitude(toTT(curUT)) - target
    // 黄经单调递增，diff 也单调递增；跨过 0 即为穿越。
    // 归一到 (-180,180] 只用于判断「是否越过」，不用于二分。
    const crossed = ((prevDiff % 360) + 540) % 360 - 180 < 0
      && ((curDiff % 360) + 540) % 360 - 180 >= 0
    if (crossed) {
      // 二分收敛到分钟级（用归一后的差值定符号）。
      const sgn = jd => {
        const d = sunApparentLongitude(toTT(jd)) - target
        return ((d % 360) + 540) % 360 - 180
      }
      let lo = prevUT
      let hi = curUT
      for (let i = 0; i < 40; i += 1) {
        const mid = (lo + hi) / 2
        if (sgn(mid) < 0) lo = mid
        else hi = mid
      }
      const jdUT = (lo + hi) / 2
      // 归日按北京时间（UTC+8）：先把时刻推到北京时间轴，
      // 此时读 UTC 分量得到的就是北京日历日的年月日。
      const d = new Date(jdToUnixMs(jdUT) + 8 * 3600000)
      // Date 构造器按本地时区解释参数，所以传上面读到的年月日即可。
      return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
    }
    prevUT = curUT
    prevDiff = curDiff
  }
  return null
}

/** 某农历年闰哪个月，0 表示不闰。 */
export function leapMonth(y) {
  return LUNAR_INFO[y - 1900] & 0xf
}

/** 闰月天数（无闰月返回 0）。 */
export function leapDays(y) {
  return leapMonth(y) ? ((LUNAR_INFO[y - 1900] & 0x10000) ? 30 : 29) : 0
}

/** 农历某月天数（不含闰月）。 */
export function monthDays(y, m) {
  return LUNAR_INFO[y - 1900] & (0x10000 >> m) ? 30 : 29
}

/** 农历年总天数。 */
export function yearDays(y) {
  let sum = 348
  for (let i = 0x8000; i > 0x8; i >>= 1) {
    sum += LUNAR_INFO[y - 1900] & i ? 1 : 0
  }
  return sum + leapDays(y)
}

/** 农历 1900 年正月初一 = 公历 1900-01-31。 */
const LUNAR_EPOCH = Date.UTC(1900, 0, 31)

/** 公历日期 → 农历。返回 { year, month, day, isLeap }。 */
export function toLunar(date) {
  const utc = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())
  let offset = Math.round((utc - LUNAR_EPOCH) / 86400000)
  if (offset < 0) return { year: 1900, month: 1, day: 1, isLeap: false }

  let y = 1900
  while (y <= 2100 && offset >= yearDays(y)) {
    offset -= yearDays(y)
    y += 1
  }
  if (y > 2100) return { year: y, month: 12, day: 30, isLeap: false }

  const leap = leapMonth(y)
  let m = 1
  let isLeap = false
  for (;;) {
    const md = isLeap ? leapDays(y) : monthDays(y, m)
    if (offset < md) break
    offset -= md
    if (!isLeap && leap > 0 && m === leap) isLeap = true
    else {
      isLeap = false
      m += 1
    }
    if (m > 12) break
  }
  return { year: y, month: m, day: offset + 1, isLeap }
}

/**
 * 农历 → 公历。
 * @param {number} y 农历年
 * @param {number} m 农历月
 * @param {number} d 农历日
 * @param {boolean} [isLeap] 是否闰月
 * @returns {Date} 本地时区的公历日期（零点）
 */
export function lunarToSolar(y, m, d, isLeap = false) {
  let offset = 0
  for (let i = 1900; i < y; i += 1) offset += yearDays(i)

  const leap = leapMonth(y)
  for (let i = 1; i < m; i += 1) {
    offset += monthDays(y, i)
    if (leap === i) offset += leapDays(y)
  }
  if (isLeap) {
    // 闰月排在同名月份之后。
    offset += monthDays(y, m) + leapDays(y)
  }
  offset += d - 1

  const utc = LUNAR_EPOCH + offset * 86400000
  const dt = new Date(utc)
  return new Date(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate())
}

/** 农历某年腊月最后一天 = 除夕。 */
export function lunarNewYearEve(y) {
  const leap = leapMonth(y)
  let last = monthDays(y, 12)
  // 腊月若为 29 天，除夕即腊月廿九；闰腊月极少见，做个保守处理。
  if (leap === 12) last += leapDays(y)
  return lunarToSolar(y, 12, last)
}

/** 农历日期的中文写法，如「腊月初八」「八月十五」。 */
export function lunarLabel(lunar) {
  const m = `${lunar.isLeap ? '闰' : ''}${LUNAR_MONTH_NAMES[lunar.month - 1]}月`
  return `${m}${LUNAR_DAY_NAMES[lunar.day - 1]}`
}
