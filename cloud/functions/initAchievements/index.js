/**
 * initAchievements 云函数
 * 初始化成就定义表（achievement_defs）
 * 只会插入不存在的成就，不会覆盖已有数据
 */
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

const ACHIEVEMENTS = [
  // ===== 开门大吉 =====
  { _id: 'ach_3165', name: '3165', desc: '创建出房间号为3165的房主', type: '开门大吉', difficulty: '三星', difficultyLevel: 3, icon: '🚪' },
  { _id: 'ach_4399', name: '4399', desc: '创建出房间号为4399的房主', type: '开门大吉', difficulty: '三星', difficultyLevel: 3, icon: '🚪' },
  { _id: 'ach_9527', name: '9527', desc: '创建出房间号为9527的房主', type: '开门大吉', difficulty: '三星', difficultyLevel: 3, icon: '🚪' },
  { _id: 'ach_8848', name: '8848', desc: '创建出房间号为8848的房主', type: '开门大吉', difficulty: '三星', difficultyLevel: 3, icon: '🚪' },

  // ===== 对局分数 =====
  { _id: 'ach_score_0', name: '0', desc: '单局最终打点为0点', type: '对局分数', difficulty: '两星', difficultyLevel: 2, icon: '0️⃣' },
  { _id: 'ach_score_exact_no4', name: '000', desc: '单局最终打点为0点，且没有吃4', type: '对局分数', difficulty: '三星', difficultyLevel: 3, icon: '🐂' },
  { _id: 'ach_score_80k', name: '不诗人', desc: '单局最终打点超过80000点', type: '对局分数', difficulty: '四星', difficultyLevel: 4, icon: '🔥' },
  { _id: 'ach_score_100k', name: '你自己玩吧', desc: '单局最终打点大于等于100000点（要求场上分数总计为10w点的对局）', type: '对局分数', difficulty: '五星', difficultyLevel: 5, icon: '💥' },
  { _id: 'ach_score_27k_first', name: '精准控分', desc: '单局结束以小于等于27000的分数拿到1位', type: '对局分数', difficulty: '四星', difficultyLevel: 4, icon: '🎯' },
  { _id: 'ach_score_26k_first', name: '精准控分king', desc: '单局结束以小于等于26000的分数拿到1位', type: '对局分数', difficulty: '五星', difficultyLevel: 5, icon: '👑' },
  { _id: 'ach_score_3same', name: '三缺一', desc: '单局结束时，三人分数相同，三人同时获得这个成就', type: '对局分数', difficulty: '五星', difficultyLevel: 5, icon: '🍵' },

  // ===== 房间分数 =====
  { _id: 'ach_room_near_zero', name: '逃单小子', desc: '单房间大于等于4局，当解散房间时，单人累计总分大于-1且小于1', type: '房间分数', difficulty: '两星', difficultyLevel: 2, icon: '🏃' },
  { _id: 'ach_room_zero', name: '逃单王', desc: '单房间大于等于4局，当解散房间时，单人累计总分刚为0', type: '房间分数', difficulty: '四星', difficultyLevel: 4, icon: '🏆' },

  // ===== cos🦀 =====
  { _id: 'ach_yakuman_1m', name: '脸都不要了max', desc: '两次和到役满的时间间隔不足1个月', type: 'cos🦀', difficulty: '四星', difficultyLevel: 4, icon: '🦀' },
  { _id: 'ach_yakuman_1w', name: '脸都不要了ultra', desc: '两次和到役满的时间间隔不足1周', type: 'cos🦀', difficulty: '五星', difficultyLevel: 5, icon: '🦀' },

  // ===== 对局顺位 =====
  { _id: 'ach_rank_1_4', name: '小羊人', desc: '连续4个半庄获得1位', type: '对局顺位', difficulty: '三星', difficultyLevel: 3, icon: '🐑' },
  { _id: 'ach_rank_1_6', name: '羊村首领', desc: '连续6个半庄获得1位', type: '对局顺位', difficulty: '四星', difficultyLevel: 4, icon: '🐏' },
  { _id: 'ach_rank_4_4', name: '菜包Lv1', desc: '连续4个半庄获得4位', type: '对局顺位', difficulty: '三星', difficultyLevel: 3, icon: '🥬' },
  { _id: 'ach_rank_4_6', name: '菜包Lv2', desc: '连续6个半庄获得4位', type: '对局顺位', difficulty: '四星', difficultyLevel: 4, icon: '🥬' },
  { _id: 'ach_rank_no1_10', name: '霉pLv1', desc: '连续10个半庄没有吃到1位', type: '对局顺位', difficulty: '一星', difficultyLevel: 1, icon: '🍄' },
  { _id: 'ach_rank_no1_15', name: '霉pLv2', desc: '连续15个半庄没有吃到1位', type: '对局顺位', difficulty: '两星', difficultyLevel: 2, icon: '🍄' },
  { _id: 'ach_rank_no1_20', name: '霉pLv3', desc: '连续20个半庄没有吃到1位', type: '对局顺位', difficulty: '三星', difficultyLevel: 3, icon: '🍄' },
  { _id: 'ach_rank_no1_30', name: '霉pLv4', desc: '连续30个半庄没有吃到1位', type: '对局顺位', difficulty: '四星', difficultyLevel: 4, icon: '🍄' },
  { _id: 'ach_rank_no1_50', name: '霉pLv5', desc: '连续50个半庄没有吃到1位', type: '对局顺位', difficulty: '五星', difficultyLevel: 5, icon: '🍄' },
  { _id: 'ach_rank_no4_15', name: '稳如老狗Lv1', desc: '连续15个半庄没有吃到4位', type: '对局顺位', difficulty: '一星', difficultyLevel: 1, icon: '🛡️' },
  { _id: 'ach_rank_no4_20', name: '稳如老狗Lv2', desc: '连续20个半庄没有吃到4位', type: '对局顺位', difficulty: '两星', difficultyLevel: 2, icon: '🛡️' },
  { _id: 'ach_rank_no4_30', name: '稳如老狗Lv3', desc: '连续30个半庄没有吃到4位', type: '对局顺位', difficulty: '三星', difficultyLevel: 3, icon: '🛡️' },
  { _id: 'ach_rank_no4_50', name: '稳如老狗Lv4', desc: '连续50个半庄没有吃到4位', type: '对局顺位', difficulty: '五星', difficultyLevel: 5, icon: '🛡️' },
  { _id: 'ach_rank_23_10', name: '中庸之道Lv1', desc: '连续10个半庄获得2位或者3位', type: '对局顺位', difficulty: '两星', difficultyLevel: 2, icon: '☯️' },
  { _id: 'ach_rank_23_15', name: '中庸之道Lv2', desc: '连续15个半庄获得2位或者3位', type: '对局顺位', difficulty: '三星', difficultyLevel: 3, icon: '☯️' },
  { _id: 'ach_rank_23_20', name: '中庸之道Lv3', desc: '连续20个半庄获得2位或者3位', type: '对局顺位', difficulty: '四星', difficultyLevel: 4, icon: '☯️' },
  { _id: 'ach_rank_pentakill', name: '五杀', desc: '在当日超过8个半庄的战斗后，对同房间的五个对手完成通杀', type: '对局顺位', difficulty: '五星', difficultyLevel: 5, icon: '5️⃣' },

  // ===== 对局数量 =====
  { _id: 'ach_month_100', name: '劳模Lv1', desc: '单月（从每月1日开始算截止到下月1日），对局数大于等于100半庄', type: '对局数量', difficulty: '一星', difficultyLevel: 1, icon: '🏋️' },
  { _id: 'ach_month_150', name: '劳模Lv2', desc: '单月（从每月1日开始算截止到下月1日），对局数大于等于150半庄', type: '对局数量', difficulty: '两星', difficultyLevel: 2, icon: '🏋️' },
  { _id: 'ach_month_200', name: '劳模Lv3', desc: '单月（从每月1日开始算截止到下月1日），对局数大于等于200半庄', type: '对局数量', difficulty: '三星', difficultyLevel: 3, icon: '🏋️' },

  // ===== 长期留存 =====
  { _id: 'ach_total_100', name: '百场老手', desc: '累计使用小程序记录对局数量达到100场。（所有规则）', type: '长期留存', difficulty: '一星', difficultyLevel: 1, icon: '💯' },
  { _id: 'ach_total_1000', name: '千场老手', desc: '累计使用小程序记录对局数量达到1000场。（所有规则）', type: '长期留存', difficulty: '三星', difficultyLevel: 3, icon: '🏅' },

  // ===== 判定赏 =====
  { _id: 'ach_triple_ron', name: '一炮三响', desc: '截图申请，后台配置，授予点炮人', type: '判定赏', difficulty: '四星', difficultyLevel: 4, icon: '💥' },
  { _id: 'ach_yakuman_special1', name: '特殊役满1', desc: '和出字一色、四暗刻单骑、小四喜、国士无双十三面授予', type: '判定赏', difficulty: '三星', difficultyLevel: 3, icon: '🎴' },
  { _id: 'ach_yakuman_special2', name: '特殊役满2', desc: '和出天和、地和、四杠子、大四喜、绿一色授予', type: '判定赏', difficulty: '四星', difficultyLevel: 4, icon: '🎴' },
  // 隐藏签专属：抽到即授予（drawFortune 内联授予 + syncHiddenFortuneAchievements 兜底补发）
  { _id: 'ach_dai_p', name: '呆P', desc: '抽到隐藏签', type: '判定赏', difficulty: '三星', difficultyLevel: 3, icon: '😿' },
  { _id: 'ach_mold_p', name: '霉P', desc: '抽到隐藏签', type: '判定赏', difficulty: '三星', difficultyLevel: 3, icon: '♣' },

  // ===== bonus =====
  { _id: 'ach_bonus_25', name: '你是猪吗？LV1', desc: '单次房间bonus超过25个，房间解散后结算', type: 'bonus', difficulty: '两星', difficultyLevel: 2, icon: '🐷' },
  { _id: 'ach_bonus_30', name: '你是猪吗？LV2', desc: '单次房间bonus超过30个，房间解散后结算', type: 'bonus', difficulty: '三星', difficultyLevel: 3, icon: '🐷' },
  { _id: 'ach_bonus_40', name: '你是猪吗？LV3', desc: '单次房间bonus超过40个，房间解散后结算', type: 'bonus', difficulty: '四星', difficultyLevel: 4, icon: '🐷' },
  { _id: 'ach_bonus_50', name: '你是猪吗？LV4', desc: '单次房间bonus超过50个，房间解散后结算', type: 'bonus', difficulty: '五星', difficultyLevel: 5, icon: '🐷' },

  // ===== 活跃时间 =====
  { _id: 'ach_late_night', name: '夜猫子', desc: '在凌晨02:00至05:00之间完成一场对局记录。（判定记录分数的时间），四个人同时获得此成就', type: '活跃时间', difficulty: '两星', difficultyLevel: 2, icon: '🦉' },

  // ===== 头衔 =====
  { _id: 'ach_title_champion', name: 'xxx冠军', desc: '水友举办或者其他官方举办比赛的冠军，授予相应的头衔和头像框（定制）', type: '头衔', difficulty: '四星', difficultyLevel: 4, icon: '👑' },
  { _id: 'ach_title_zongzi', name: '粽子王', desc: '端午节当日综点最高者，管理员后台授予', type: '头衔', difficulty: '四星', difficultyLevel: 4, icon: '🫔' },
  { _id: 'ach_title_monthly_champion', name: '单月冠军', desc: '7月对局超过20半庄，综点第一的人，后台发放', type: '头衔', difficulty: '五星', difficultyLevel: 5, icon: '🏆' },

  // ===== 收集党 =====
  { _id: 'ach_fortune_daji', name: '妲己王', desc: '收集到10种以上不同的大吉签，可进行兑换', type: '收集党', difficulty: '三星', difficultyLevel: 3, icon: '🦊' },
  { _id: 'ach_fortune_bear', name: '大熊王', desc: '收集到10种以上不同的大凶签，可进行兑换', type: '收集党', difficulty: '三星', difficultyLevel: 3, icon: '🐻' },
]

exports.main = async (event, context) => {
  try {
    const collection = db.collection('achievement_defs')
    let inserted = 0
    let skipped = 0

    for (const ach of ACHIEVEMENTS) {
      let exist = false
      try {
        const existRes = await collection.doc(ach._id).get()
        if (existRes.data) exist = true
      } catch (e) {
        // 文档不存在，继续插入
      }
      if (exist) {
        skipped++
        continue
      }
      await collection.add({ data: ach })
      inserted++
    }

    return {
      success: true,
      inserted,
      skipped,
      total: ACHIEVEMENTS.length,
    }
  } catch (err) {
    console.error('[initAchievements]', err)
    return { success: false, message: err.message }
  }
}
