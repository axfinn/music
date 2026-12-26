/**
 * 节日氛围调试工具 —— 在浏览器控制台粘贴即可切换到任意节日。
 *
 * 用法：
 *   1. 打开站点页面（本地 8083 或线上）
 *   2. F12 → Console，粘贴下面这段 → 回车
 *   3. 调用：__fest('春节')  /  __fest('中秋')  /  __fest('all')
 *   4. 恢复真实日期：__fest()
 *
 * 原理：氛围层读的是 `new Date()`，所以劫持 Date 构造函数、
 *      把"今天"换成目标日期，刷新页面即可看到该节日的动画。
 *      这只是运行时替换，不改任何源码，刷新页面即恢复。
 */

/** 节日 id → 目标日期（构造出来够用即可，引擎只取月/日/农历） */
const FEST_DATES = {
  // 公历
  '元旦': '2027-01-01',
  '情人节': '2027-02-14',
  '妇女节': '2027-03-08',
  '植树节': '2027-03-12',
  '愚人节': '2027-04-01',
  '劳动节': '2027-05-01',
  '青年节': '2027-05-04',
  '母亲节': '2027-05-11',
  '儿童节': '2027-06-01',
  '国庆节': '2027-10-01',
  '万圣节': '2027-10-31',
  '光棍节': '2027-11-11',
  '平安夜': '2027-12-24',
  '圣诞节': '2027-12-25',
  '跨年夜': '2027-12-31',
  // 农历（2027 年）
  '春节': '2027-02-06',
  '除夕': '2027-02-05',
  '小年': '2027-01-30',
  '元宵节': '2027-02-20',
  '龙抬头': '2027-02-23',
  '端午节': '2027-06-09',
  '七夕': '2027-08-08',
  '中元节': '2027-08-24',
  '中秋节': '2027-09-15',
  '重阳节': '2027-10-09',
  '腊八节': '2027-01-15',
  // 节气
  '立春': '2027-02-04',
  '清明': '2027-04-05',
  '立夏': '2027-05-06',
  '立秋': '2027-08-08',
  '立冬': '2027-11-07',
  '冬至': '2027-12-22',
}

/** 注入到页面的代码：劫持 Date */
function makeShim(targetDateStr) {
  const target = new Date(targetDateStr + 'T10:00:00')
  const OrigDate = Date
  function FakeDate(...args) {
    if (!(this instanceof FakeDate)) return new OrigDate(target.getTime()).toString()
    return args.length === 0 ? new OrigDate(target.getTime()) : new OrigDate(...args)
  }
  FakeDate.prototype = OrigDate.prototype
  FakeDate.now = () => target.getTime()
  FakeDate.parse = OrigDate.parse
  FakeDate.UTC = OrigDate.UTC
  Object.setPrototypeOf(FakeDate, OrigDate)
  window.Date = FakeDate
}

window.__fest = function (name) {
  if (!name) {
    delete window.Date
    window.__festShim = null
    console.log('✅ 已恢复真实日期，刷新页面即可。')
    return
  }
  if (name === 'all') {
    console.log('可用节日：', Object.keys(FEST_DATES).join(' / '))
    console.log('例：__fest("春节")')
    return
  }
  const d = FEST_DATES[name]
  if (!d) {
    console.error('❌ 未知节日：', name, '（用 __fest("all") 查看列表）')
    return
  }
  makeShim(d)
  console.log(`🎉 已把"今天"设为 ${d}（${name}），正在重载页面…`)
  setTimeout(() => location.reload(), 100)
}

console.log('🎊 节日调试工具已加载。')
console.log('  __fest("春节")   切换到指定节日')
console.log('  __fest("all")    查看全部可选节日')
console.log('  __fest()         恢复真实日期')
console.log('可用：', Object.keys(FEST_DATES).join(' / '))
