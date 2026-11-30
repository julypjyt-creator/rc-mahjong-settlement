/**
 * 卡牌定义数据（VOL.01）
 *
 * 加卡流程：
 *   1. 把卡面图（3:4）压到 750x1000 放进 assets/images/cards/{编号}.jpg
 *   2. 在下面 CARDS 里加一条 { no, title, sub, rarity, art, story, obtainHint }
 *   3. TOTAL 是图鉴总格数；卡号不能超过它
 *   4. 卡号必须唯一（同一编号只能一张卡）。重复会在 buildSkeleton 里报警告，后加的会覆盖先加的
 *
 * 注意：本文件只在 getCardCollection 里存在一份，不要在别处复制（避免双副本不同步）
 */

// 总格数（图鉴展示 001 ~ TOTAL）
const TOTAL = 36

// 已制作出来的卡（只有这里有的才会返回 title / art / story）
const CARDS = [
  {
    no: '003',
    title: 'TTTTTh',
    sub: '凤天境S2定妆照',
    rarity: 'SSR',
    art: '/assets/images/cards/003.jpg',
    story: '黑金 SSR。凤天境 S2 定妆照。托腮的那三秒，全场都没人敢先摸牌。',
    obtainHint: '凤天境 S2 · 定妆照'
  },
  {
    no: '008',
    title: 'WSM',
    sub: '午餐肉的迷之背影',
    rarity: 'SSR',
    art: '/assets/images/cards/008.jpg',
    story: '黑金异画。没有人见过她的正脸，但每一张赛后合影里都有这头长发。',
    obtainHint: '黑金异画 · 活动掉落'
  },
  {
    no: '009',
    title: 'NJC',
    sub: '生日快乐',
    rarity: 'SSR',
    art: '/assets/images/cards/009.jpg',
    story: '不锈钢牌匾见证的友情。2023 年 10 月 28 日，他把生日过成了一局牌。',
    obtainHint: '生日限定 · 2023.10.28'
  },
  {
    no: '011',
    title: '群头像（川西版）',
    sub: '白神教你摆pose',
    rarity: 'SR',
    art: '/assets/images/cards/011.jpg',
    story: '川西高地的石墙上，白神示范了什么叫不费力就赢。墨镜从不摘。',
    obtainHint: '川西外拍 · 群头像'
  },
  {
    no: '013',
    title: 'Gao Yunfei',
    sub: '吃货小北北',
    rarity: 'SR',
    art: '/assets/images/cards/013.jpg',
    story: '香槟金。STAR RACE 联名战袍，双手抱胸站在灯牌前——这一版终于给了正脸。',
    obtainHint: '首发典藏 · 邀请获得'
  },
  {
    no: '014',
    title: 'NJC',
    sub: '包帅',
    rarity: 'SR',
    art: '/assets/images/cards/014.jpg',
    story: '香槟金传奇版。黑卫衣低头刷手机，别人在算番，他在回消息——然后随手一个自摸。',
    obtainHint: '香槟金传奇 · 首次登场'
  },
  {
    no: '015',
    title: '虎皮猫',
    sub: '凤天境S2定妆照',
    rarity: 'SR',
    art: '/assets/images/cards/015.jpg',
    story: '白菜头套一戴，牌风立刻从稳健变成玄学。凤天境 S2 定妆照。',
    obtainHint: '凤天境 S2 · 定妆照'
  },
  {
    no: '017',
    title: 'seven',
    sub: '凤天境S2定妆照',
    rarity: 'SR',
    art: '/assets/images/cards/017.jpg',
    story: '中玺体育战袍，双手抱胸。七个半庄，七次一位。',
    obtainHint: '凤天境 S2 · 定妆照'
  },
  {
    no: '018',
    title: '八条鱼',
    sub: '生日对局',
    rarity: 'SR',
    art: '/assets/images/cards/018.jpg',
    story: '生日对局。四个人围着一张牌桌，寿星还在抓头发；这一局谁赢不重要，蛋糕在后厨。',
    obtainHint: '生日限定 · 对局纪念'
  },
  {
    no: '033',
    title: 'SSS',
    sub: '一桌好菜版',
    rarity: 'SR',
    art: '/assets/images/cards/033.jpg',
    story: '黄金传奇版。握拳高呼的那一瞬间被永久封存，代价是那一局他点了满贯。',
    obtainHint: '黄金传奇 · 首次登场'
  }
]

// 稀有度分档占位（只对「还没做卡面」的编号生效；已制作的卡一律以 CARDS 里的 rarity 为准）
const SSR_NOS = [4, 8, 16, 28]
const SR_NOS = [1, 3, 5, 9, 12, 18, 21, 25, 30, 33, 35, 36]

function pad3(n) {
  let s = String(n)
  while (s.length < 3) s = '0' + s
  return s
}

function rarityOf(no) {
  const n = parseInt(no, 10)
  if (SSR_NOS.indexOf(n) >= 0) return 'SSR'
  if (SR_NOS.indexOf(n) >= 0) return 'SR'
  return 'R'
}

// 完整图鉴骨架：001 ~ TOTAL，带稀有度
function buildSkeleton() {
  const map = {}
  for (let i = 0; i < CARDS.length; i++) {
    const card = CARDS[i]
    if (map[card.no]) {
      console.warn('[cardData] 卡号重复，后者覆盖前者:', card.no, map[card.no].title, '→', card.title)
    }
    map[card.no] = card
  }
  const list = []
  for (let i = 1; i <= TOTAL; i++) {
    const no = pad3(i)
    const def = map[no]
    const item = { no: no, rarity: def ? def.rarity : rarityOf(no), made: !!def }
    if (def) {
      item.title = def.title
      item.sub = def.sub
      item.art = def.art
      item.story = def.story
      item.obtainHint = def.obtainHint
    }
    list.push(item)
  }
  return list
}

module.exports = {
  TOTAL: TOTAL,
  VOLUME: 'VOL.01',
  CARDS: CARDS,
  rarityOf: rarityOf,
  buildSkeleton: buildSkeleton
}
