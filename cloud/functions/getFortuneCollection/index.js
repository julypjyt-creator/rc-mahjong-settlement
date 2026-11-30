/**
 * getFortuneCollection 云函数
 * 查询用户所有历史抽签记录，返回按等级分组的收集度统计
 *
 * 返回：
 *   - success: true
 *   - totalCollected: 已收集种类数（不重复）
 *   - totalTypes: 总种类数 (137)
 *   - totalDraws: 总抽签次数
 *   - levels: [
 *       { level, emoji, color, totalTypes, collectedTypes, collectedCount, fortunes: [{ title, verse, revelation, drawCount, collected }] }
 *     ]
 *   - hidden: [ { title, verse, revelation, drawCount, collected } ]  // 隐藏款单独列出
 *   - quotes: { totalTypes, collectedTypes, quoteRate, list: [{ text, author, revelation, drawCount, collected }] }  // 名人名言分项
 */
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const fortuneData = require('./fortuneData')
const quoteData = require('./quoteData')

exports.main = async function (event, context) {
  var wxContext = cloud.getWXContext()
  var OPENID = wxContext.OPENID
  if (!OPENID) {
    return { success: false, message: '无法获取用户信息' }
  }

  try {
    // 1. 获取用户
    var userRes = await db.collection('users').where({ _openid: OPENID }).limit(1).get()
    if (userRes.data.length === 0) {
      return { success: false, message: '用户不存在' }
    }
    var userId = userRes.data[0]._id

    // 2. 查询所有历史抽签记录（分页获取）
    var allRecords = []
    var pageSize = 500
    var offset = 0
    while (true) {
      var res = await db.collection('user_fortunes')
        .where({ userId: userId })
        .skip(offset)
        .limit(pageSize)
        .get()
      allRecords = allRecords.concat(res.data)
      if (res.data.length < pageSize) break
      offset += pageSize
      if (offset > 5000) break // 安全上限
    }

    // 3. 统计每支签的抽取次数
    var drawCountMap = {} // key: level + '|' + title → count
    for (var i = 0; i < allRecords.length; i++) {
      var rec = allRecords[i]
      var key = (rec.level || '') + '|' + (rec.title || '')
      drawCountMap[key] = (drawCountMap[key] || 0) + 1
    }

    // 4. 按等级分组构建收集度数据
    var LEVEL_ORDER = ['大吉', '中吉', '小吉', '平', '小凶', '中凶', '大凶']
    var LEVEL_META = fortuneData.LEVEL_META
    var FORTUNES = fortuneData.FORTUNES

    var levels = []
    var hidden = []
    var totalCollected = 0

    for (var li = 0; li < LEVEL_ORDER.length; li++) {
      var lv = LEVEL_ORDER[li]
      var meta = LEVEL_META[lv] || { emoji: '', color: '#999' }

      // 该等级的所有签（非隐藏）
      var pool = FORTUNES.filter(function (f) {
        return f.level === lv && !f.hidden
      })

      var collectedCount = 0
      var fortuneList = []

      for (var fi = 0; fi < pool.length; fi++) {
        var f = pool[fi]
        var fKey = f.level + '|' + f.title
        var drawCount = drawCountMap[fKey] || 0
        var collected = drawCount > 0
        if (collected) collectedCount++
        fortuneList.push({
          title: f.title,
          verse: f.verse,
          revelation: f.revelation,
          drawCount: drawCount,
          collected: collected
        })
      }

      levels.push({
        level: lv,
        emoji: meta.emoji,
        color: meta.color,
        totalTypes: pool.length,
        collectedTypes: collectedCount,
        fortunes: fortuneList
      })

      totalCollected += collectedCount
    }

    // 5. 隐藏款单独统计
    var hiddenPool = FORTUNES.filter(function (f) { return f.hidden })
    for (var hi = 0; hi < hiddenPool.length; hi++) {
      var hf = hiddenPool[hi]
      var hKey = hf.level + '|' + hf.title
      var hDrawCount = drawCountMap[hKey] || 0
      if (hDrawCount > 0) totalCollected++
      hidden.push({
        title: hf.title,
        verse: hf.verse,
        revelation: hf.revelation,
        drawCount: hDrawCount,
        collected: hDrawCount > 0
      })
    }

    // 5.5 名人名言分项统计（正文作为唯一 key，与签的 level|title 互不干扰）
    var quoteCountMap = {}
    for (var qi = 0; qi < allRecords.length; qi++) {
      var qrec = allRecords[qi]
      if (qrec.type === 'quote' && qrec.text) {
        quoteCountMap[qrec.text] = (quoteCountMap[qrec.text] || 0) + 1
      }
    }

    var QUOTES = quoteData.QUOTES
    var quoteList = []
    var quoteCollected = 0
    for (var qj = 0; qj < QUOTES.length; qj++) {
      var q = QUOTES[qj]
      var qCount = quoteCountMap[q.text] || 0
      var qCollected = qCount > 0
      if (qCollected) quoteCollected++
      quoteList.push({
        text: q.text,
        author: q.author,
        revelation: q.revelation,
        drawCount: qCount,
        collected: qCollected
      })
    }

    // 6. 本月奖励签：从大吉签中按当前自然月（北京时间）确定一支，整月固定，下月自动切换
    var now = new Date(Date.now() + 8 * 3600 * 1000)
    var month = now.getUTCMonth() + 1 // 1-12
    var daijiPool = FORTUNES.filter(function (f) { return f.level === '大吉' && !f.hidden })
    // 乘法哈希打散：步长 7 与 13 互质，保证 12 个月映射到 12 支不同大吉签（不重复），偏移 2 让相邻月份跳开
    var rewardIndex = (month * 7 + 2) % daijiPool.length
    var reward = daijiPool[rewardIndex]
    var rewardMeta = LEVEL_META['大吉'] || { emoji: '🌟', color: '#e74c3c' }
    var monthReward = {
      month: month,
      level: reward.level,
      title: reward.title,
      verse: reward.verse,
      revelation: reward.revelation,
      emoji: rewardMeta.emoji,
      color: rewardMeta.color
    }

    return {
      success: true,
      totalCollected: totalCollected + quoteCollected,
      totalTypes: FORTUNES.length + QUOTES.length,
      totalDraws: allRecords.length,
      // 细分：签（含隐藏款）与名人名言各自进度
      fortuneCollected: totalCollected,
      fortuneTypes: FORTUNES.length,
      levels: levels,
      hidden: hidden,
      quotes: {
        totalTypes: QUOTES.length,
        collectedTypes: quoteCollected,
        quoteRate: quoteData.QUOTE_RATE,
        list: quoteList
      },
      monthReward: monthReward
    }
  } catch (err) {
    console.error('[getFortuneCollection]', err)
    return { success: false, message: err.message || '查询出错' }
  }
}
