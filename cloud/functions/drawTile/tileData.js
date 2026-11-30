/**
 * 麻将牌数据 — 37 种牌
 * 万子 0-9 / 索子 0-9 / 饼子 0-9 / 字牌 7 种
 * （0万/0索/0饼为特殊牌：图案同5号，底色淡红，等概率可抽到）
 *
 * 每条字段：
 *   id:       牌唯一标识
 *   name:     中文名
 *   emoji:    Unicode 麻将牌字符
 *   suit:     花色 (man/sou/pin/honor)
 *   number:   花色内序号
 *   special:  特殊牌标记（0号牌）
 */

const TILES = [
  // 万子 0-9
  { id: 'm0', name: '0万', emoji: '\u{1F00B}', suit: 'man', number: 0, special: true },
  { id: 'm1', name: '一万', emoji: '\u{1F007}', suit: 'man', number: 1 },
  { id: 'm2', name: '二万', emoji: '\u{1F008}', suit: 'man', number: 2 },
  { id: 'm3', name: '三万', emoji: '\u{1F009}', suit: 'man', number: 3 },
  { id: 'm4', name: '四万', emoji: '\u{1F00A}', suit: 'man', number: 4 },
  { id: 'm5', name: '五万', emoji: '\u{1F00B}', suit: 'man', number: 5 },
  { id: 'm6', name: '六万', emoji: '\u{1F00C}', suit: 'man', number: 6 },
  { id: 'm7', name: '七万', emoji: '\u{1F00D}', suit: 'man', number: 7 },
  { id: 'm8', name: '八万', emoji: '\u{1F00E}', suit: 'man', number: 8 },
  { id: 'm9', name: '九万', emoji: '\u{1F00F}', suit: 'man', number: 9 },
  // 索子 0-9
  { id: 's0', name: '0索', emoji: '\u{1F014}', suit: 'sou', number: 0, special: true },
  { id: 's1', name: '一索', emoji: '\u{1F010}', suit: 'sou', number: 1 },
  { id: 's2', name: '二索', emoji: '\u{1F011}', suit: 'sou', number: 2 },
  { id: 's3', name: '三索', emoji: '\u{1F012}', suit: 'sou', number: 3 },
  { id: 's4', name: '四索', emoji: '\u{1F013}', suit: 'sou', number: 4 },
  { id: 's5', name: '五索', emoji: '\u{1F014}', suit: 'sou', number: 5 },
  { id: 's6', name: '六索', emoji: '\u{1F015}', suit: 'sou', number: 6 },
  { id: 's7', name: '七索', emoji: '\u{1F016}', suit: 'sou', number: 7 },
  { id: 's8', name: '八索', emoji: '\u{1F017}', suit: 'sou', number: 8 },
  { id: 's9', name: '九索', emoji: '\u{1F018}', suit: 'sou', number: 9 },
  // 饼子 0-9
  { id: 'p0', name: '0饼', emoji: '\u{1F01D}', suit: 'pin', number: 0, special: true },
  { id: 'p1', name: '一饼', emoji: '\u{1F019}', suit: 'pin', number: 1 },
  { id: 'p2', name: '二饼', emoji: '\u{1F01A}', suit: 'pin', number: 2 },
  { id: 'p3', name: '三饼', emoji: '\u{1F01B}', suit: 'pin', number: 3 },
  { id: 'p4', name: '四饼', emoji: '\u{1F01C}', suit: 'pin', number: 4 },
  { id: 'p5', name: '五饼', emoji: '\u{1F01D}', suit: 'pin', number: 5 },
  { id: 'p6', name: '六饼', emoji: '\u{1F01E}', suit: 'pin', number: 6 },
  { id: 'p7', name: '七饼', emoji: '\u{1F01F}', suit: 'pin', number: 7 },
  { id: 'p8', name: '八饼', emoji: '\u{1F020}', suit: 'pin', number: 8 },
  { id: 'p9', name: '九饼', emoji: '\u{1F021}', suit: 'pin', number: 9 },
  // 字牌 7 种（東南西北白發中）
  { id: 'z1', name: '東', emoji: '\u{1F000}', suit: 'honor', number: 1 },
  { id: 'z2', name: '南', emoji: '\u{1F001}', suit: 'honor', number: 2 },
  { id: 'z3', name: '西', emoji: '\u{1F002}', suit: 'honor', number: 3 },
  { id: 'z4', name: '北', emoji: '\u{1F003}', suit: 'honor', number: 4 },
  { id: 'z5', name: '白', emoji: '\u{1F006}', suit: 'honor', number: 5 },
  { id: 'z6', name: '發', emoji: '\u{1F005}', suit: 'honor', number: 6 },
  { id: 'z7', name: '中', emoji: '\u{1F004}', suit: 'honor', number: 7 },
]

module.exports = { TILES }
