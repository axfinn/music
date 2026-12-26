/**
 * 节日氛围主题表。
 *
 * 每个主题描述「这个节日用什么动画 + 什么颜色 + 挂什么装饰」：
 *   - effect: 粒子主类型（snow / petal / lantern / sparkle / ribbon / leaf / heart / confetti …）
 *   - decor:  额外叠加的装饰元素（灯笼串、剪纸、雪花堆、彩虹 …）
 *   - colors: 配色（粒子主色 + 强调色），要保证在深色背景上够亮又不刺眼
 *
 * 节日分两类：
 *   - 公历固定日：元旦、情人节、妇女节、植树节、愚人节、劳动节、青年节、建党节、建军节、
 *     教师节、国庆节、万圣节、光棍节、圣诞节、平安夜……
 *   - 农历/节气：春节、元宵、龙抬头、端午、七夕、中元、中秋、重阳、腊八、小年、除夕，
 *     以及二十四节气里的立春/清明/立夏/立秋/立冬等。
 *
 * 「全年所有节日都要有」→ 这里必须把主要节日都列全，宁可多列。
 */

/** 主色 + 强调色（HEX）。 */
const C = {
  red: '#ff4d5a',
  deepRed: '#e63946',
  gold: '#ffd166',
  warmGold: '#f5a623',
  orange: '#ff8b3d',
  pink: '#ff85b3',
  rose: '#ff6f91',
  purple: '#b388ff',
  violet: '#a06cff',
  blue: '#6ab8ff',
  sky: '#7fd8ff',
  cyan: '#59e3ff',
  green: '#5ee6a8',
  mint: '#8affc1',
  yellow: '#ffe066',
  white: '#ffffff',
  teal: '#4ecdc4',
  lime: '#c8f65d',
  silver: '#dbe7f5',
  brown: '#c98a5b',
}

/**
 * 节日定义。
 * type: 'solar' = 公历固定（month/day），'lunar' = 农历（month/day/isLeap），
 *       'term' = 节气，'range' = 公历区间。
 * span: 氛围持续天数（含当天），从节日当日起算。
 */
export const FESTIVALS = [
  // ── 公历固定节日 ──
  {
    id: 'newyear', name: '元旦', type: 'solar', month: 1, day: 1, span: 3,
    effect: 'confetti', colors: { a: C.gold, b: C.blue }, accent: '#ffd166',
    greet: '新的一年，祝你每天都有歌听 🎉',
  },
  {
    id: 'newyear-eve', name: '跨年夜', type: 'solar', month: 12, day: 31, span: 1,
    effect: 'confetti', colors: { a: C.gold, b: C.violet }, accent: '#ffd166',
  },
  {
    id: 'valentine', name: '情人节', type: 'solar', month: 2, day: 14, span: 2,
    effect: 'heart', colors: { a: C.pink, b: C.rose }, accent: '#ff6f91',
    greet: '愿你有歌可听，有人可爱 💕',
  },
  {
    id: 'lantern', name: '元宵节', type: 'lunar', month: 1, day: 15, span: 3,
    effect: 'lantern', colors: { a: C.red, b: C.gold }, accent: '#ff4d5a',
    greet: '元宵快乐，灯火可亲 🏮',
    decor: 'lanterns',
  },
  {
    id: 'girls', name: '妇女节', type: 'solar', month: 3, day: 8, span: 1,
    effect: 'petal', colors: { a: C.pink, b: C.violet }, accent: '#ff85b3',
  },
  {
    id: 'arbor', name: '植树节', type: 'solar', month: 3, day: 12, span: 1,
    effect: 'leaf', colors: { a: C.green, b: C.lime }, accent: '#5ee6a8',
    greet: '种一棵树，也种一份好心情 🌱',
  },
  {
    id: 'stpatrick', name: '圣帕特里克节', type: 'solar', month: 3, day: 17, span: 1,
    effect: 'clover', colors: { a: C.green, b: C.lime }, accent: '#5ee6a8',
  },
  {
    id: 'april-fool', name: '愚人节', type: 'solar', month: 4, day: 1, span: 1,
    effect: 'confetti', colors: { a: C.lime, b: C.teal }, accent: '#c8f65d',
    greet: '今天允许自己皮一下 🃏',
  },
  {
    id: 'qingming', name: '清明', type: 'term', term: '清明', span: 2,
    effect: 'petal', colors: { a: C.pink, b: C.mint }, accent: '#ff85b3',
    greet: '清明时节，愿你心里有光 🌿',
    decor: 'rain',
  },
  {
    id: 'easter', name: '复活节', type: 'solar', month: 4, day: 20, span: 1,
    effect: 'confetti', colors: { a: C.mint, b: C.pink }, accent: '#8affc1',
  },
  {
    id: 'labour', name: '劳动节', type: 'solar', month: 5, day: 1, span: 3,
    effect: 'confetti', colors: { a: C.green, b: C.red }, accent: '#5ee6a8',
    greet: '劳动最光荣，歇一歇也很好 🛠️',
  },
  {
    id: 'youth', name: '青年节', type: 'solar', month: 5, day: 4, span: 1,
    effect: 'sparkle', colors: { a: C.blue, b: C.cyan }, accent: '#6ab8ff',
  },
  {
    id: 'mother', name: '母亲节', type: 'solar', month: 5, day: 11, span: 2,
    effect: 'petal', colors: { a: C.pink, b: C.violet }, accent: '#ff85b3',
    greet: '今天给妈妈点一首歌 🎵',
  },
  {
    id: 'childrens', name: '儿童节', type: 'solar', month: 6, day: 1, span: 2,
    effect: 'confetti', colors: { a: C.yellow, b: C.cyan }, accent: '#ffe066',
    greet: '愿你永远保留一颗童心 🎈',
  },
  {
    id: 'dragon-boat', name: '端午节', type: 'lunar', month: 5, day: 5, span: 3,
    effect: 'zongzi', colors: { a: C.green, b: C.gold }, accent: '#5ee6a8',
    greet: '端午安康，粽香飘满窗 🐉',
    decor: 'zongzi',
  },
  {
    id: 'childrens2', name: '儿童节', type: 'solar', month: 6, day: 2, span: 1,
    effect: 'confetti', colors: { a: C.yellow, b: C.pink }, accent: '#ffe066',
  },
  {
    id: 'national', name: '国庆节', type: 'solar', month: 10, day: 1, span: 3,
    effect: 'ribbon', colors: { a: C.red, b: C.gold }, accent: '#ff4d5a',
    greet: '国庆快乐，祖国山河壮丽 🇨🇳',
    decor: 'flags',
  },
  {
    id: 'midautumn', name: '中秋节', type: 'lunar', month: 8, day: 15, span: 3,
    effect: 'moon', colors: { a: C.gold, b: C.silver }, accent: '#ffd166',
    greet: '月圆人团圆，好歌正当时 🌕',
    decor: 'moon',
  },
  {
    id: 'qixi', name: '七夕', type: 'lunar', month: 7, day: 7, span: 2,
    effect: 'star', colors: { a: C.pink, b: C.violet }, accent: '#ff85b3',
    greet: '愿有情人终成眷属，也愿你被好好爱 💫',
    decor: 'magpie',
  },
  {
    id: 'halloween', name: '万圣节', type: 'solar', month: 10, day: 31, span: 2,
    effect: 'spider', colors: { a: C.orange, b: C.purple }, accent: '#ff8b3d',
    greet: '不给糖就捣蛋 🍬',
    decor: 'pumpkin',
  },
  {
    id: 'singles', name: '光棍节', type: 'solar', month: 11, day: 11, span: 1,
    effect: 'sparkle', colors: { a: C.teal, b: C.silver }, accent: '#59e3ff',
  },
  {
    id: 'christmas-eve', name: '平安夜', type: 'solar', month: 12, day: 24, span: 1,
    effect: 'snow', colors: { a: C.white, b: C.silver }, accent: '#ffffff',
  },
  {
    id: 'christmas', name: '圣诞节', type: 'solar', month: 12, day: 25, span: 3,
    effect: 'snow', colors: { a: C.white, b: C.gold }, accent: '#ffd166',
    greet: '圣诞快乐，愿你被温柔以待 🎄',
    decor: 'christmas',
  },
  {
    id: 'newyear2', name: '元旦', type: 'solar', month: 1, day: 2, span: 1,
    effect: 'confetti', colors: { a: C.gold, b: C.blue }, accent: '#ffd166',
  },

  // ── 农历节日 ──
  {
    id: 'new-years-day', name: '春节', type: 'lunar', month: 1, day: 1, span: 7,
    effect: 'lantern', colors: { a: C.red, b: C.gold }, accent: '#ff4d5a',
    greet: '新年快乐，万事顺遂 🧧',
    decor: 'lanterns',
  },
  {
    id: 'spring-festival-eve', name: '除夕', type: 'lunar', month: 12, day: 30, span: 1,
    effect: 'lantern', colors: { a: C.red, b: C.gold }, accent: '#ff4d5a',
    greet: '除夕快乐，等你回家 🏮',
    decor: 'lanterns',
  },
  {
    id: 'xiaonian', name: '小年', type: 'lunar', month: 12, day: 23, span: 1,
    effect: 'lantern', colors: { a: C.red, b: C.gold }, accent: '#ff4d5a',
    greet: '小年安康，扫尘迎新 🧨',
    decor: 'lanterns',
  },
  {
    id: 'laba-festival', name: '腊八节', type: 'lunar', month: 12, day: 8, span: 1,
    effect: 'snow', colors: { a: C.white, b: C.silver }, accent: '#dbe7f5',
    greet: '腊八喝粥，年味渐浓 🥣',
  },
  {
    id: 'longtaitou', name: '龙抬头', type: 'lunar', month: 2, day: 2, span: 1,
    effect: 'confetti', colors: { a: C.green, b: C.gold }, accent: '#5ee6a8',
    greet: '二月二，龙抬头 🐲',
  },
  {
    id: 'zhongyuan', name: '中元节', type: 'lunar', month: 7, day: 15, span: 1,
    effect: 'lantern', colors: { a: C.violet, b: C.silver }, accent: '#a06cff',
    decor: 'lanterns',
  },
  {
    id: 'chongyang', name: '重阳节', type: 'lunar', month: 9, day: 9, span: 2,
    effect: 'leaf', colors: { a: C.orange, b: C.gold }, accent: '#ff8b3d',
    greet: '重阳敬老，愿长辈安康 🍂',
    decor: 'chrysanthemum',
  },
  {
    id: 'dongzhi', name: '冬至', type: 'term', term: '冬至', span: 2,
    effect: 'snow', colors: { a: C.white, b: C.silver }, accent: '#dbe7f5',
    greet: '冬至阳生春又来 🥟',
    decor: 'dumpling',
  },

  // ── 节气类 ──
  {
    id: 'lichun', name: '立春', type: 'term', term: '立春', span: 3,
    effect: 'petal', colors: { a: C.pink, b: C.mint }, accent: '#ff85b3',
    greet: '东风送暖，万物萌动 🌸',
  },
  {
    id: 'lixia', name: '立夏', type: 'term', term: '立夏', span: 3,
    effect: 'leaf', colors: { a: C.green, b: C.lime }, accent: '#5ee6a8',
    greet: '立夏已至，绿意正好 🌿',
  },
  {
    id: 'liqiu', name: '立秋', type: 'term', term: '立秋', span: 3,
    effect: 'leaf', colors: { a: C.orange, b: C.gold }, accent: '#ff8b3d',
    greet: '一叶知秋，秋风渐起 🍂',
  },
  {
    id: 'lidong', name: '立冬', type: 'term', term: '立冬', span: 3,
    effect: 'snow', colors: { a: C.white, b: C.silver }, accent: '#dbe7f5',
    greet: '立冬收藏，来年可期 🧣',
  },
]
