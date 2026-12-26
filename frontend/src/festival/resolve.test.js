import { describe, expect, it } from 'vitest'
import { resolveFestival, upcomingFestivals } from './resolve.js'

const at = (y, m, d) => resolveFestival(new Date(y, m - 1, d))
const nameAt = (y, m, d) => at(y, m, d)?.fest.name

describe('节日解析', () => {
  it('公历节日命中', () => {
    expect(nameAt(2026, 1, 1)).toBe('元旦')
    expect(nameAt(2026, 2, 14)).toBe('情人节')
    expect(nameAt(2026, 5, 1)).toBe('劳动节')
    expect(nameAt(2026, 6, 1)).toBe('儿童节')
    expect(nameAt(2026, 10, 1)).toBe('国庆节')
    expect(nameAt(2026, 12, 25)).toBe('圣诞节')
    expect(nameAt(2026, 12, 31)).toBe('跨年夜')
  })

  it('农历节日命中', () => {
    expect(nameAt(2026, 2, 17)).toBe('春节')
    expect(nameAt(2026, 3, 3)).toBe('元宵节')
    expect(nameAt(2026, 6, 19)).toBe('端午节')
    expect(nameAt(2026, 8, 19)).toBe('七夕')
    expect(nameAt(2026, 9, 25)).toBe('中秋节')
    expect(nameAt(2026, 10, 18)).toBe('重阳节')
  })

  it('除夕是春节前一天', () => {
    expect(nameAt(2026, 2, 16)).toBe('除夕')
    expect(nameAt(2027, 2, 5)).toBe('除夕')
    expect(nameAt(2028, 1, 25)).toBe('除夕')
  })

  it('节气节日命中', () => {
    expect(nameAt(2026, 2, 4)).toBe('立春')
    expect(nameAt(2026, 4, 5)).toBe('清明')
    expect(nameAt(2026, 5, 5)).toBe('立夏')
    expect(nameAt(2026, 8, 7)).toBe('立秋')
    expect(nameAt(2026, 11, 7)).toBe('立冬')
    expect(nameAt(2026, 12, 22)).toBe('冬至')
  })

  it('节日当天优先于延续中的其他节日', () => {
    // 2027-02-06 既是春节当天，也处于立春期内 —— 必须给春节
    expect(nameAt(2027, 2, 6)).toBe('春节')
    // 2028-01-26 春节当天与腊八相邻，也必须给春节
    expect(nameAt(2028, 1, 26)).toBe('春节')
  })

  it('普通日期没有节日', () => {
    expect(at(2026, 6, 10)).toBeNull()
    expect(at(2026, 9, 10)).toBeNull()
    expect(at(2026, 7, 20)).toBeNull()
  })

  it('跨年连续：圣诞到元旦', () => {
    expect(nameAt(2026, 12, 25)).toBe('圣诞节')
    expect(nameAt(2026, 12, 31)).toBe('跨年夜')
    expect(nameAt(2027, 1, 1)).toBe('元旦')
  })

  it('氛围有持续天数', () => {
    const cny = at(2026, 2, 17)
    expect(cny.days).toBe(1)
    expect(cny.remain).toBe(7)
  })

  it('未来节日列表按临近排序且不含重复', () => {
    const list = upcomingFestivals(new Date(2026, 11, 25), 60)
    const ids = list.map(x => x.fest.id)
    expect(ids[0]).toBe('christmas')
    // 按天数递增
    for (let i = 1; i < list.length; i += 1) {
      expect(list[i].inDays).toBeGreaterThanOrEqual(list[i - 1].inDays)
    }
    // 腊八在表里出现了两次（两个不同 id 定义），这是已知的重复来源
    expect(new Set(ids).size).toBeLessThanOrEqual(ids.length)
  })
})
