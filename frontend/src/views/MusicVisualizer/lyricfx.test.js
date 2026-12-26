import { describe, it, expect } from 'vitest'
import { fitPerLine, wrapLyric } from './lyricfx.js'

// 复刻运行时的缩放规则:字块要同时满足宽、高两个约束
const LH = 1.28
function block({ units, chars, width, height }) {
  const per = fitPerLine({ units, chars, width, height })
  const rows = per > 0 ? Math.ceil(chars / per) : 1
  const perW = per > 0 ? per : units
  const s = Math.min(1, width / perW, height / (rows * LH))
  return { per, rows, s, w: perW * s, h: rows * LH * s }
}

describe('歌词折行 fitPerLine', () => {
  it('短句不折行', () => {
    expect(fitPerLine({ units: 3, chars: 3, width: 6, height: 3.4 })).toBe(0)
    expect(fitPerLine({ units: 2, chars: 2, width: 6, height: 3.4 })).toBe(0)
    // 只超出安全宽一点点:整行缩小比拆成 2/1 好看
    expect(fitPerLine({ units: 3, chars: 3, width: 2.51, height: 2.99 })).toBe(0)
  })

  it('只有一个字 / 空输入不折行', () => {
    expect(fitPerLine({ units: 1, chars: 1, width: 6, height: 3.4 })).toBe(0)
    expect(fitPerLine({ units: 0, chars: 0, width: 6, height: 3.4 })).toBe(0)
    expect(fitPerLine({ units: 5, chars: 5, width: 0, height: 0 })).toBe(0)
  })

  it('折行后整块不超出可用宽高(手机竖屏 / 桌面)', () => {
    const cases = [
      { units: 0, chars: 34, width: 2.51, height: 2.99 },   // 390×844 手机
      { units: 0, chars: 60, width: 2.51, height: 2.99 },
      { units: 0, chars: 34, width: 6.1, height: 3.53 },    // 1440×900 桌面
      { units: 0, chars: 60, width: 6.1, height: 3.53 },
      { units: 0, chars: 8, width: 2.51, height: 2.99 },
    ]
    for (const c of cases) {
      const b = block({ ...c, units: c.chars })
      expect(b.w).toBeLessThanOrEqual(c.width + 1e-6)
      expect(b.h).toBeLessThanOrEqual(c.height + 1e-6)
      expect(b.per).toBeGreaterThan(1)
    }
  })

  it('超长句不再被排成一行一个字,也不会只有 1~2 行把字压成一条', () => {
    const b = block({ units: 34, chars: 34, width: 2.51, height: 2.99 })
    // 旧算法:34 字 → 每行 3 字 → 12 行,整块高度 12×1.28×0.8 ≈ 12 单位,远超屏幕
    expect(b.rows).toBeLessThanOrEqual(7)
    expect(b.per).toBeGreaterThanOrEqual(4)
    expect(b.s).toBeGreaterThan(0.3)   // 字高至少还有 0.3 单位(约 37px/844px 屏)
  })

  it('短句宁可少排几行,字更大', () => {
    const short = block({ units: 8, chars: 8, width: 2.51, height: 2.99 })
    const long = block({ units: 40, chars: 40, width: 2.51, height: 2.99 })
    expect(short.s).toBeGreaterThan(long.s)
  })

  it('英文按真实字宽折算(units 约为字符数的一半)时行数更少', () => {
    const cjk = block({ units: 40, chars: 40, width: 6.1, height: 3.53 })
    const en = block({ units: 20, chars: 40, width: 6.1, height: 3.53 })
    expect(en.rows).toBeLessThanOrEqual(cjk.rows)
  })
})

describe('超长句折行 wrapLyric', () => {
  it('不需要折行时原样返回', () => {
    expect(wrapLyric('于是幸福吹散成寂寞', 0)).toBe('于是幸福吹散成寂寞')
    expect(wrapLyric('于是幸福吹散成寂寞', 20)).toBe('于是幸福吹散成寂寞')
    expect(wrapLyric('', 4)).toBe('')
  })

  it('中文按每行字数均分,不丢字', () => {
    const src = '于是幸福吹散成寂寞于是寂寞被锁在眼中'
    const out = wrapLyric(src, 6)
    const rows = out.split('\n')
    expect(rows.length).toBe(3)
    expect(rows.join('')).toBe(src)
    for (const r of rows) expect([...r].length).toBeLessThanOrEqual(6)
  })

  it('英文按词折行,单词不被拆开、每行不止一个词', () => {
    const src = "I wish you didn't look like you do"
    const out = wrapLyric(src, 9)
    const rows = out.split('\n')
    expect(rows.length).toBeGreaterThan(1)
    expect(rows.length).toBeLessThanOrEqual(4)
    // 每个词都完整保留
    expect(rows.join(' ').split(/\s+/)).toEqual(src.split(/\s+/))
    // 不能退化成"一行一个词"
    expect(rows.every(r => r.split(' ').length > 1)).toBe(true)
  })

  it('长英文句(61 字符)行数可控', () => {
    const src = "You can get anything you want when you're flashing those eyes"
    // fitPerLine 在手机安全区上会给出 12~13 字符/行
    const out = wrapLyric(src, 13)
    const rows = out.split('\n')
    expect(rows.length).toBeLessThanOrEqual(5)
    expect(rows.join(' ').split(/\s+/)).toEqual(src.split(/\s+/))
  })
})
