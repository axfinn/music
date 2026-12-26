/**
 * 首页「此刻适合听」的时段逻辑。
 *
 * 时段判断和文案都是纯函数，方便 vitest 覆盖；推荐映射按歌单名关键词匹配，
 * 管理员改名/删歌单最多让某一格换成兜底歌单，不会让整块区域空掉。
 * greeting 的口径刻意与原来 hero 里的四段式保持一致，避免改版后文案跳变。
 */

const PERIOD_LIST = [
  {
    key: 'lateNight', label: '凌晨', start: 0, end: 6,
    title: '听点安静的',
    hint: '给还醒着的你，一点不被打扰的声音',
    matches: ['凌晨三点', '深夜 emo', '钢琴与伴奏'],
  },
  {
    key: 'morning', label: '清晨', start: 6, end: 9,
    title: '从轻快开始',
    hint: '新的一天，先听点明亮的',
    matches: ['晴天散步', '温柔情书', '钢琴与伴奏'],
  },
  {
    key: 'forenoon', label: '上午', start: 9, end: 12,
    title: '来点提神的',
    hint: '让节奏跟上状态',
    matches: ['晴天散步', '热血现场', '复古磁带'],
  },
  {
    key: 'afternoon', label: '午后', start: 12, end: 18,
    title: '慢一点也没关系',
    hint: '适合独处，也适合翻翻旧相册',
    matches: ['温柔情书', '电影感', '粤语金曲', '复古磁带'],
  },
  {
    key: 'evening', label: '傍晚', start: 18, end: 22,
    title: '把情绪交给音乐',
    hint: '回家的路上，听点熟悉的',
    matches: ['复古磁带', '影视金曲', '电影感'],
  },
  {
    key: 'night', label: '夜晚', start: 22, end: 24,
    title: '收一收心情',
    hint: '睡前放空，慢慢安静下来',
    matches: ['深夜 emo', '凌晨三点', '温柔情书'],
  },
]

export const PERIODS = Object.fromEntries(PERIOD_LIST.map(p => [p.key, p]))

/** 四段式问候，与改动前 LibraryHome 里的 greeting 完全一致。 */
export function greetingFor(date = new Date()) {
  const h = date.getHours()
  if (h < 6) return '夜深了'
  if (h < 12) return '早上好'
  if (h < 18) return '下午好'
  return '晚上好'
}

export function getTimePeriod(date = new Date()) {
  const h = date.getHours()
  return PERIOD_LIST.find(p => h >= p.start && h < p.end)?.key || 'night'
}

export function periodConfig(key) {
  return PERIODS[key] || PERIODS.night
}

/**
 * 先按关键词命中，不足 limit 时按曲目数从其余公开歌单补齐。
 * 传入的 pool 通常是 playlists.publicItems.value，顺序不影响命中结果。
 */
export function recommendPlaylists(key, pool, limit = 4) {
  const cfg = periodConfig(key)
  const list = Array.isArray(pool) ? pool : []
  const picked = []

  for (const kw of cfg.matches) {
    const hit = list.find(p => p && typeof p.name === 'string' && p.name.includes(kw))
    if (hit && !picked.includes(hit)) picked.push(hit)
  }

  if (picked.length < limit) {
    // 兜底优先从情景主题歌单里挑，别把「某某歌手精选」混进按时段推荐的语境里。
    const themeKeywords = [...new Set(PERIOD_LIST.flatMap(p => p.matches))]
    const isTheme = p => !!p && typeof p.name === 'string' && themeKeywords.some(kw => p.name.includes(kw))
    const fill = candidates => candidates
      .filter(p => p && !picked.includes(p))
      .slice()
      .sort((a, b) => (Number(b.track_count) || 0) - (Number(a.track_count) || 0))
    const themes = list.filter(isTheme)
    for (const p of [...fill(themes), ...fill(list)]) {
      if (picked.length >= limit) break
      picked.push(p)
    }
  }

  return picked.slice(0, limit)
}
