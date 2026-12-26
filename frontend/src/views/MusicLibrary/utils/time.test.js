import { describe, it, expect } from 'vitest'
import {
  greetingFor, getTimePeriod, periodConfig, recommendPlaylists,
} from './time.js'

const at = hour => new Date(2026, 0, 15, hour, 0, 0)

const pool = [
  { id: '1', name: '深夜 emo · 伤感情歌', track_count: 60 },
  { id: '2', name: '凌晨三点 · 梦幻氛围', track_count: 60 },
  { id: '3', name: '钢琴与伴奏 · 无人声', track_count: 44 },
  { id: '4', name: '晴天散步 · 轻快流行', track_count: 362 },
  { id: '5', name: '温柔情书 · 华语抒情', track_count: 3643 },
  { id: '6', name: '复古磁带 · 怀旧金曲', track_count: 57 },
  { id: '7', name: '热血现场 · 摇滚燃曲', track_count: 79 },
  { id: '8', name: '电影感 · 大气现场', track_count: 642 },
  { id: '9', name: '粤语金曲 · 港乐经典', track_count: 59 },
  { id: '10', name: '影视金曲 · 主题曲与插曲', track_count: 74 },
  { id: '11', name: '周杰伦 · 原唱精选', track_count: 182 },
]

describe('greetingFor', () => {
  it('沿用改动前的四段式口径', () => {
    expect(greetingFor(at(0))).toBe('夜深了')
    expect(greetingFor(at(5))).toBe('夜深了')
    expect(greetingFor(at(6))).toBe('早上好')
    expect(greetingFor(at(11))).toBe('早上好')
    expect(greetingFor(at(12))).toBe('下午好')
    expect(greetingFor(at(17))).toBe('下午好')
    expect(greetingFor(at(18))).toBe('晚上好')
    expect(greetingFor(at(23))).toBe('晚上好')
  })
})

describe('getTimePeriod', () => {
  it('覆盖六个时段及其边界', () => {
    const cases = [
      [0, 'lateNight'], [5, 'lateNight'],
      [6, 'morning'], [8, 'morning'],
      [9, 'forenoon'], [11, 'forenoon'],
      [12, 'afternoon'], [17, 'afternoon'],
      [18, 'evening'], [21, 'evening'],
      [22, 'night'], [23, 'night'],
    ]
    cases.forEach(([hour, key]) => expect(getTimePeriod(at(hour))).toBe(key))
  })

  it('不依赖日期部分', () => {
    expect(getTimePeriod(new Date(2026, 11, 31, 14))).toBe('afternoon')
  })
})

describe('periodConfig', () => {
  it('未知 key 回落到夜晚配置', () => {
    expect(periodConfig('bogus')).toBe(periodConfig('night'))
    expect(periodConfig('morning').label).toBe('清晨')
  })
})

describe('recommendPlaylists', () => {
  it('按配置关键词顺序命中，而不是按歌单列表顺序', () => {
    const got = recommendPlaylists('evening', pool, 3)
    expect(got.map(p => p.id)).toEqual(['6', '10', '8'])
  })

  it('命中不足时按曲目数补齐，且不重复', () => {
    const got = recommendPlaylists('lateNight', pool, 4)
    expect(got).toHaveLength(4)
    expect(got.slice(0, 3).map(p => p.id)).toEqual(['2', '1', '3'])
    expect(new Set(got.map(p => p.id)).size).toBe(4)
    // 兜底选的是剩余里曲目数最多的「温柔情书」
    expect(got[3].id).toBe('5')
  })

  it('歌单被删光时返回空数组，不抛错', () => {
    expect(recommendPlaylists('night', [], 4)).toEqual([])
    expect(recommendPlaylists('night', null, 4)).toEqual([])
  })

  it('午后直接命中四张情景歌单，不混入歌手专题', () => {
    const got = recommendPlaylists('afternoon', pool, 4)
    expect(got.map(p => p.id)).toEqual(['5', '8', '9', '6'])
  })

  it('池子小于 limit 时返回全部可用歌单', () => {
    const two = [pool[0], pool[1]]
    expect(recommendPlaylists('night', two, 4)).toEqual(two)
  })

  it('忽略没有名字的脏数据', () => {
    const dirty = [null, {}, { id: 'x', name: '', track_count: 1 }, ...pool]
    const got = recommendPlaylists('morning', dirty, 2)
    expect(got.map(p => p.id)).toEqual(['4', '5'])
  })

  it('未知时段也能走兜底配置', () => {
    expect(recommendPlaylists('bogus', pool, 1)[0].id).toBe('1')
  })
})
