/**
 * 节日氛围解析：给定日期，算出「当前生效的节日主题」。
 *
 * 设计要点：
 *   - 节日有优先级：当天是 A 节，同时 B 节处于 span 内 → 选更「应景」的那个。
 *     例：国庆当天 obviously 国庆；但中秋与国庆挨着时，中秋有自己的调性。
 *     规则：优先取「剩余天数少的」（越接近结束越具体），同剩余则取定义靠前的。
 *   - 农历节日按「农历月/日」匹配，闰月不参与匹配（闰月节日少见）。
 *   - 除夕单独算：腊月的最后一天，不一定是三十。
 *   - 节气用天文算法算出的精确日期。
 */
import { FESTIVALS } from './festivals.js'
import {
  lunarNewYearEve,
  lunarToSolar,
  monthDays,
  solarTermDate,
  toLunar,
} from './lunar.js'

/** 把 Date 规整到本地零点，避免时分秒影响比较。 */
export function startOfDay(d) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}

/** 相差天数（按本地日历日算，忽略时分秒）。 */
export function daysBetween(a, b) {
  const ms = startOfDay(b).getTime() - startOfDay(a).getTime()
  return Math.round(ms / 86400000)
}

/** 某公历年的除夕日期。 */
function newYearEveOfYear(y) {
  return lunarNewYearEve(y)
}

/**
 * 判断某个节日定义在某天是否「正在生效」。
 * @returns {{fest: object, remain: number, isStart: boolean}|null}
 *   remain = 还剩几天（含今天）；isStart = 今天是不是该节日的第一天。
 */
function matchFestival(def, date) {
  const y = date.getFullYear()
  const m = date.getMonth() + 1
  const d = date.getDate()

  if (def.type === 'solar') {
    if (m !== def.month || d !== def.day) return null
    return { fest: def, remain: def.span || 1, isStart: true }
  }

  if (def.type === 'lunar') {
    // 除夕 = 某个正月初一的前一天。
    // 注意不能直接用「公历年」的腊月末：2027-02-05 这个除夕属于农历 2026 年的腊月，
    // 其正月初一在 2027-02-06，所以两个候选年都要试。
    if (def.id === 'spring-festival-eve') {
      const cands = [
        lunarToSolar(y, 1, 1),
        lunarToSolar(y + 1, 1, 1),
      ]
      for (const spring of cands) {
        const eve = new Date(spring.getFullYear(), spring.getMonth(), spring.getDate() - 1)
        if (startOfDay(eve).getTime() === startOfDay(date).getTime()) {
          return { fest: def, remain: def.span || 1, isStart: true }
        }
      }
      return null
    }
    const lunar = toLunar(date)
    if (lunar.isLeap) return null
    if (lunar.month !== def.month || lunar.day !== def.day) return null
    return { fest: def, remain: def.span || 1, isStart: true }
  }

  if (def.type === 'term') {
    const termDate = solarTermDate(y, def.term)
    if (!termDate) return null
    const diff = daysBetween(termDate, date)
    // span 表示从交节当天起持续几天（含当天）。
    if (diff < 0 || diff >= (def.span || 1)) return null
    return {
      fest: def,
      remain: (def.span || 1) - diff,
      isStart: diff === 0,
    }
  }

  return null
}

/**
 * 调试用：强制指定节日。
 *
 * 通过 URL 参数模拟任意节日，方便预览效果：
 *   /?fest=春节   /?fest=中秋   /?fest=圣诞
 *
 * 生产环境建议不开启 —— 但这里保持开启，因为它是纯前端行为，
 * 不影响真实访客（只有显式带参数才会触发），且方便随时验收。
 */
const FEST_DEBUG_PARAM = 'fest'

/** 调试用：节日名 → 目标日期（取 2027 年的日期，足够覆盖所有节日）。 */
const DEBUG_DATES = {
  元旦: '2027-01-01',
  情人节: '2027-02-14',
  妇女节: '2027-03-08',
  植树节: '2027-03-12',
  愚人节: '2027-04-01',
  劳动节: '2027-05-01',
  青年节: '2027-05-04',
  母亲节: '2027-05-11',
  儿童节: '2027-06-01',
  国庆节: '2027-10-01',
  万圣节: '2027-10-31',
  光棍节: '2027-11-11',
  平安夜: '2027-12-24',
  圣诞节: '2027-12-25',
  跨年夜: '2027-12-31',
  春节: '2027-02-06',
  除夕: '2027-02-05',
  小年: '2027-01-30',
  元宵节: '2027-02-20',
  龙抬头: '2027-02-23',
  端午节: '2027-06-09',
  七夕: '2027-08-08',
  中元节: '2027-08-24',
  中秋: '2027-09-15',
  中秋节: '2027-09-15',
  重阳节: '2027-10-09',
  腊八: '2027-01-15',
  腊八节: '2027-01-15',
  立春: '2027-02-04',
  清明: '2027-04-05',
  立夏: '2027-05-06',
  立秋: '2027-08-08',
  立冬: '2027-11-07',
  冬至: '2027-12-22',
}

/**
 * 读取 URL 里的调试节日参数。
 * @param {Location|URLSearchParams} [search] 默认取当前地址
 * @returns {{name: string, date: Date}|null}
 */
export function debugFestival(search) {
  let params
  try {
    const s = search ?? (typeof window !== 'undefined' ? window.location.search : '')
    params = new URLSearchParams(s)
  } catch {
    return null
  }
  const raw = params.get(FEST_DEBUG_PARAM)
  if (!raw) return null
  const key = raw.trim()

  // 精确匹配；没命中就按"包含关系"再试一次（方便只记个大概）。
  let dateStr = DEBUG_DATES[key]
  if (!dateStr) {
    const hit = Object.keys(DEBUG_DATES).find(k => k.includes(key) || key.includes(k))
    if (hit) dateStr = DEBUG_DATES[hit]
  }
  if (!dateStr) return null

  const [y, m, d] = dateStr.split('-').map(Number)
  return { name: key, date: new Date(y, m - 1, d, 10, 0, 0) }
}

/** 调试用的全部节日名（给面板用）。 */
export function debugFestivalNames() {
  return Object.keys(DEBUG_DATES)
}

/**
 * 计算某天的节日氛围。
 * @param {Date} date
 * @returns {{fest: object, remain: number, days: number, label: string}|null}
 */
export function resolveFestival(date) {
  const d = startOfDay(date)
  let best = null

  for (const def of FESTIVALS) {
    const hit = matchFestival(def, d)
    if (!hit) continue
    // 优先级：① 今天正好是节日当天 > ② 还在延续中的节日（越接近结束越具体）。
    // 反例：2027-02-06 既是春节当天也处于立春期，必须给春节。
    if (!best) {
      best = hit
      continue
    }
    if (hit.isStart && !best.isStart) {
      best = hit
    } else if (hit.isStart === best.isStart && hit.remain < best.remain) {
      best = hit
    }
  }
  if (!best) return null

  const span = best.fest.span || 1
  return {
    fest: best.fest,
    remain: best.remain,
    days: span - best.remain + 1,
    label: best.fest.name,
  }
}

/**
 * 未来 N 天内的节日列表（用于「即将到来」提示）。
 * @param {Date} from
 * @param {number} days 往后看多少天
 */
export function upcomingFestivals(from, days = 45) {
  const out = []
  const seen = new Set()
  const start = startOfDay(from)
  for (let i = 0; i <= days; i += 1) {
    const day = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)
    for (const def of FESTIVALS) {
      // 只取「起始日」，即 span 的第一天。
      let isStart = false
      if (def.type === 'solar') {
        isStart = day.getMonth() + 1 === def.month && day.getDate() === def.day
      } else if (def.type === 'lunar') {
        if (def.id === 'spring-festival-eve') {
          // 除夕 = 正月初一的前一天，两个候选农历年都要试。
          const cands = [lunarToSolar(day.getFullYear(), 1, 1), lunarToSolar(day.getFullYear() + 1, 1, 1)]
          isStart = cands.some(sp => {
            const eve = new Date(sp.getFullYear(), sp.getMonth(), sp.getDate() - 1)
            return startOfDay(eve).getTime() === day.getTime()
          })
        } else {
          const l = toLunar(day)
          isStart = !l.isLeap && l.month === def.month && l.day === def.day
        }
      } else if (def.type === 'term') {
        const td = solarTermDate(day.getFullYear(), def.term)
        isStart = td ? startOfDay(td).getTime() === day.getTime() : false
      }
      if (isStart && !seen.has(def.id)) {
        seen.add(def.id)
        out.push({ fest: def, date: day, inDays: i })
      }
    }
  }
  return out.sort((a, b) => a.inDays - b.inDays)
}

/**
 * 最近一个「农历新年」的信息，用于春节前后做预热/返场。
 */
export function lunarNewYearInfo(date) {
  const y = date.getFullYear()
  const springThis = lunarToSolar(y, 1, 1)
  const springNext = lunarToSolar(y + 1, 1, 1)
  const target = startOfDay(date).getTime() < startOfDay(springThis).getTime() ? springThis : springNext
  const diff = daysBetween(date, target)
  return { date: target, inDays: diff, eve: newYearEveOfYear(target.getFullYear()) }
}
