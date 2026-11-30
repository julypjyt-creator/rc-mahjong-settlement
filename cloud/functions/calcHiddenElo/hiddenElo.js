/**
 * 隐藏分核心算法（方案 B）
 *
 * 纯函数，无副作用，供云函数与本地脚本共用。
 * 参数来自真实数据回放标定（hidden-elo-B.js），改动前请重跑标定脚本。
 */

/** 隐藏分参数配置 */
const HIDDEN_ELO_CONFIG = {
  BASE: 1500,          // 初始隐藏分（无综点历史者）
  SPREAD: 150,         // 综点 1 个标准差 → 隐藏分偏移量
  SCALE: 200,          // Elo 分差尺度
  K_COLD: 32,          // 无综点锚定的新玩家
  K_COLD_N: 15,        // 前 15 局用 K_COLD
  K_WARM: 12,          // 有综点锚定，前 40 局
  K_WARM_N: 40,
  K_STD: 5,            // 稳定期：微调为主
  MIN_GAMES_ANCHOR: 10,// 至少 10 局综点才启用锚定
  TANH_DIV: 1.2,       // 综点 z 值的 tanh 压缩系数
  TANH_CAP: 1.6,       // 压缩后上限
  ELIGIBLE_GAMES: 5,   // 进榜最低局数
}

/** 段位门槛（按实测分布标定：均值 1496，标准差 30） */
const TIER_THRESHOLDS = [
  { min: 1550, tier: 'S', name: '宗师' },
  { min: 1520, tier: 'A', name: '大师' },
  { min: 1490, tier: 'B', name: '专家' },
  { min: 1460, tier: 'C', name: '熟练' },
  { min: -Infinity, tier: 'D', name: '入门' },
]

/** 计算某玩家隐含的「段位」 */
function tierOf(elo) {
  for (const t of TIER_THRESHOLDS) {
    if (elo >= t.min) return t
  }
  return TIER_THRESHOLDS[TIER_THRESHOLDS.length - 1]
}

/**
 * 综点 → 初始隐藏分（锚定）
 * @param {number} zong 该玩家的综点
 * @param {number} mean 全体（≥10局）综点均值
 * @param {number} sd   全体（≥10局）综点标准差
 * @param {number} games 该玩家历史局数
 * @returns {number} 初始隐藏分
 */
function anchorElo(zong, mean, sd, games, cfg) {
  const C = cfg || HIDDEN_ELO_CONFIG
  if (games < C.MIN_GAMES_ANCHOR || !sd || sd < 1) return C.BASE
  const z = (zong - mean) / sd
  // tanh 压缩：中间段近似线性，极端值饱和，避免「打得多综点虚高」被直接放大
  const zc = Math.tanh(z / C.TANH_DIV) * C.TANH_CAP
  return C.BASE + zc * C.SPREAD
}

/**
 * 计算一局的隐藏分变更
 *
 * 数学基础：四人桌 = 6 个有序两两对局
 *   期望 E_ab = 1 / (1 + 10^((Rb−Ra)/SCALE))
 *   实际 S_ab = 1 (a 在前) / 0 (a 在后) / 0.5 (同顺位)
 *   ΔR_a = K × Σ_b (S_ab − E_ab) / (n−1)
 *
 * 「对手强弱」的效果：
 *   对手强 → E_ab 低 → 赢了加得多、输了扣得少
 *   对手弱 → E_ab 高 → 赢了加得少、输了扣得多
 *
 * @param {Array<{userId: string, rank: number, hiddenElo: number, games: number, anchored: boolean}>} players
 * @returns {Array<{userId: string, delta: number, newElo: number, expectedRank: number}>}
 */
function computeHanchanDeltas(players, cfg) {
  const C = cfg || HIDDEN_ELO_CONFIG
  const n = players.length
  if (n < 2) return []

  // 期望排名（用于展示「本该第几名」）
  const expectedRank = {}
  for (const p of players) {
    const opps = players.filter(o => o.userId !== p.userId)
    let e = 1
    for (const o of opps) {
      const wa = Math.pow(10, p.hiddenElo / C.SCALE)
      const wb = Math.pow(10, o.hiddenElo / C.SCALE)
      e += wb / (wa + wb)
    }
    expectedRank[p.userId] = e
  }

  const results = []
  for (const p of players) {
    const opps = players.filter(o => o.userId !== p.userId)
    let sAct = 0
    let sExp = 0
    for (const o of opps) {
      const exp = 1 / (1 + Math.pow(10, (o.hiddenElo - p.hiddenElo) / C.SCALE))
      let act
      if (p.rank === o.rank) act = 0.5
      else if (p.rank < o.rank) act = 1
      else act = 0
      sAct += act
      sExp += exp
    }
    const K = p.anchored
      ? (p.games < C.K_WARM_N ? C.K_WARM : C.K_STD)
      : (p.games < C.K_COLD_N ? C.K_COLD : C.K_STD)
    const delta = K * (sAct - sExp) / opps.length

    results.push({
      userId: p.userId,
      delta: Math.round(delta * 10) / 10,
      newElo: Math.round((p.hiddenElo + delta) * 10) / 10,
      expectedRank: Math.round(expectedRank[p.userId] * 100) / 100,
      actualRank: p.rank,
      K,
      expectedScore: Math.round(sExp / opps.length * 1000) / 1000,
      actualScore: Math.round(sAct / opps.length * 1000) / 1000,
    })
  }
  return results
}

/** 综点统计量（供锚定使用） */
function zongStats(zongByUser, gamesByUser, minGames) {
  const min = minGames || HIDDEN_ELO_CONFIG.MIN_GAMES_ANCHOR
  const vals = Object.keys(zongByUser)
    .filter(u => (gamesByUser[u] || 0) >= min)
    .map(u => zongByUser[u])
  if (vals.length < 3) return { mean: 0, sd: 0, count: vals.length }
  const mean = vals.reduce((a, b) => a + b, 0) / vals.length
  const sd = Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length)
  return { mean, sd, count: vals.length }
}

module.exports = {
  HIDDEN_ELO_CONFIG,
  TIER_THRESHOLDS,
  tierOf,
  anchorElo,
  computeHanchanDeltas,
  zongStats,
}
