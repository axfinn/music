import { describe, expect, it } from 'vitest'
import {
  lunarLabel,
  lunarNewYearEve,
  lunarToSolar,
  solarTermDate,
  toLunar,
} from './lunar.js'

describe('农历换算', () => {
  it('春节（正月初一）公历日期正确', () => {
    // 权威：2024-02-10、2025-01-29、2026-02-17、2027-02-06、2028-01-26
    const cases = [
      [2024, '2-10'],
      [2025, '1-29'],
      [2026, '2-17'],
      [2027, '2-06'],
      [2028, '1-26'],
    ]
    for (const [y, want] of cases) {
      const d = lunarToSolar(y, 1, 1)
      const got = `${d.getMonth() + 1}-${String(d.getDate()).padStart(2, '0')}`
      expect(got, `${y} 年春节`).toBe(want)
    }
  })

  it('端午（五月初五）正确', () => {
    const md = d => `${d.getMonth() + 1}-${d.getDate()}`
    expect(md(lunarToSolar(2026, 5, 5))).toBe('6-19')
    expect(md(lunarToSolar(2027, 5, 5))).toBe('6-9')
    // 2028 是闰五月，端午在 5/28
    expect(md(lunarToSolar(2028, 5, 5))).toBe('5-28')
  })

  it('中秋（八月十五）正确', () => {
    const md = d => `${d.getMonth() + 1}-${d.getDate()}`
    expect(md(lunarToSolar(2026, 8, 15))).toBe('9-25')
    expect(md(lunarToSolar(2027, 8, 15))).toBe('9-15')
  })

  it('公历转农历正确', () => {
    expect(toLunar(new Date(2026, 1, 17))).toMatchObject({ year: 2026, month: 1, day: 1, isLeap: false })
    expect(toLunar(new Date(2026, 5, 19))).toMatchObject({ month: 5, day: 5, isLeap: false })
    expect(toLunar(new Date(2026, 8, 25))).toMatchObject({ month: 8, day: 15, isLeap: false })
  })

  it('公历↔农历往返一致', () => {
    for (let m = 1; m <= 12; m += 1) {
      for (const d of [1, 15, 28]) {
        const l = toLunar(new Date(2026, m - 1, d))
        const back = lunarToSolar(l.year, l.month, l.day, l.isLeap)
        expect(back.getMonth() + 1).toBe(m)
        expect(back.getDate()).toBe(d)
      }
    }
  })

  it('闰月能被正确识别', () => {
    // 2028 年闰五月
    const leap = toLunar(new Date(2028, 5, 28))
    expect(leap.isLeap).toBe(true)
    expect(leap.month).toBe(5)
  })

  it('除夕是腊月最后一天', () => {
    const md = d => `${d.getMonth() + 1}-${d.getDate()}`
    expect(md(lunarNewYearEve(2026))).toBe('2-5')   // 2027 春节前夜
    expect(md(lunarNewYearEve(2027))).toBe('1-25')  // 2028 春节前夜
  })

  it('中文写法正确', () => {
    expect(lunarLabel({ year: 2026, month: 1, day: 1, isLeap: false })).toBe('正月初一')
    expect(lunarLabel({ year: 2026, month: 8, day: 15, isLeap: false })).toBe('八月十五')
    expect(lunarLabel({ year: 2026, month: 12, day: 8, isLeap: false })).toBe('腊月初八')
  })
})

describe('二十四节气', () => {
  it('2026 年全年节气日期正确', () => {
    // 权威：紫金山天文台 / 香港天文台公布的 2026 年交节日
    const truth = {
      小寒: [1, 5], 大寒: [1, 20], 立春: [2, 4], 雨水: [2, 18],
      惊蛰: [3, 5], 春分: [3, 20], 清明: [4, 5], 谷雨: [4, 20],
      立夏: [5, 5], 小满: [5, 21], 芒种: [6, 5], 夏至: [6, 21],
      小暑: [7, 7], 大暑: [7, 23], 立秋: [8, 7], 处暑: [8, 23],
      白露: [9, 7], 秋分: [9, 23], 寒露: [10, 8], 霜降: [10, 23],
      立冬: [11, 7], 小雪: [11, 22], 大雪: [12, 7], 冬至: [12, 22],
    }
    for (const [name, [m, d]] of Object.entries(truth)) {
      const got = solarTermDate(2026, name)
      expect(got.getMonth() + 1, `${name} 月份`).toBe(m)
      expect(got.getDate(), `${name} 日期`).toBe(d)
    }
  })

  it('2027 年全年节气日期正确（香港天文台公布值）', () => {
    // 权威：香港天文台 2027SolarTerms24.pdf
    const truth = {
      小寒: [1, 5], 大寒: [1, 20], 立春: [2, 4], 雨水: [2, 19],
      惊蛰: [3, 6], 春分: [3, 21], 清明: [4, 5], 谷雨: [4, 20],
      立夏: [5, 6], 小满: [5, 21], 芒种: [6, 6], 夏至: [6, 21],
      小暑: [7, 7], 大暑: [7, 23], 立秋: [8, 8], 处暑: [8, 23],
      白露: [9, 8], 秋分: [9, 23], 寒露: [10, 8], 霜降: [10, 23],
      立冬: [11, 7], 小雪: [11, 22], 大雪: [12, 7], 冬至: [12, 22],
    }
    for (const [name, [m, d]] of Object.entries(truth)) {
      const got = solarTermDate(2027, name)
      expect(got.getMonth() + 1, `${name} 月份`).toBe(m)
      expect(got.getDate(), `${name} 日期`).toBe(d)
    }
  })

  it('清明与冬至逐年稳定（锚点校验）', () => {
    // 断言用「月-日」比较，避免受测试环境时区影响（Date 是本地时区对象）
    const md = d => `${d.getMonth() + 1}-${d.getDate()}`
    expect(md(solarTermDate(2024, '清明'))).toBe('4-4')
    expect(md(solarTermDate(2025, '清明'))).toBe('4-4')
    expect(md(solarTermDate(2027, '清明'))).toBe('4-5')
    expect(md(solarTermDate(2026, '冬至'))).toBe('12-22')
    // 2027 年冬至交节 12/22 10:42（北京时间，香港天文台公布值）
    expect(md(solarTermDate(2027, '冬至'))).toBe('12-22')
    expect(md(solarTermDate(2025, '冬至'))).toBe('12-21')
  })

  it('节气不随运行环境时区变化', () => {
    const a = solarTermDate(2026, '立春')
    expect(a.getFullYear()).toBe(2026)
    expect(a.getMonth()).toBe(1)
  })
})
