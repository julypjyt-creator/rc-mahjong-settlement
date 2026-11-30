/**
 * seedRoom 云函数（一次性使用）
 * 模拟一个完整房间（9527）+ 4 个半庄对局，含 3 个模拟对手。
 *
 * 数据设计：
 *   4 人 A(你) B(东风战将) C(南风巧手) D(西风快手)
 *   4 局风向轮转，默认规则（顺位分 +15000/+5000/-5000/-15000, 倍数 2, 总分 100000）
 *
 *   累计得分：A=92, B=-6, C=-58, D=-28
 *
 * 执行方式：在微信开发者工具中右键上传部署，然后在云开发控制台测试一次。
 * 执行完即可删除此函数。
 */
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

// ---- 预计算的时间戳（北京时间 2026-06-01 晚间）----
const ROOM_CREATED_AT = 1780315200000 // 2026-06-01 20:00
const H1_TIME = 1780315800000          // 20:10  东风战
const H2_TIME = 1780318800000          // 21:00  南风战
const H3_TIME = 1780321800000          // 21:50  西风战
const H4_TIME = 1780324800000          // 22:40  北风战

// ---- 对局数据（finalPoint 顺序：A, B, C, D）----
const GAMES = [
  {
    createdAt: H1_TIME,
    label: '东风战',
    winds: ['east', 'south', 'west', 'north'],   // A东 B南 C西 D北
    finalPoints: [42000, 32000, 16000, 10000],
    ranks: [1, 2, 3, 4],
  },
  {
    createdAt: H2_TIME,
    label: '南风战',
    winds: ['north', 'east', 'south', 'west'],    // A北 B东 C南 D西
    finalPoints: [12000, 38000, 30000, 20000],
    ranks: [4, 1, 2, 3],
  },
  {
    createdAt: H3_TIME,
    label: '西风战',
    winds: ['west', 'north', 'east', 'south'],    // A西 B北 C东 D南
    finalPoints: [46000, 11000, 25000, 18000],
    ranks: [1, 4, 2, 3],
  },
  {
    createdAt: H4_TIME,
    label: '北风战',
    winds: ['south', 'west', 'north', 'east'],    // A南 B西 C北 D东
    finalPoints: [26000, 16000, 10000, 48000],
    ranks: [2, 3, 4, 1],
  },
]

// 默认顺位分
const RANK_POINTS = [15000, 5000, -5000, -15000]

/**
 * 计算得分：(rankPoint + finalPoint - 25000) / 1000 * 2
 */
function calcScore(rank, finalPoint) {
  const rp = RANK_POINTS[rank - 1]
  return (rp + finalPoint - 25000) / 1000 * 2
}

/**
 * 生成 4 段随机十六进制字符
 */
function randHex4() {
  return Math.floor(65536 * (1 + Math.random())).toString(16).slice(1)
}

exports.main = async (event) => {
  try {
    // ============================
    // Step 1: 创建 3 个模拟对手
    // ============================
    const now = Date.now()
    const opponentOpenIds = [
      'seed_opp_breeze_east',
      'seed_opp_breeze_south',
      'seed_opp_breeze_west',
    ]
    const opponentNicknames = ['东风战将', '南风巧手', '西风快手']

    const opponentUsers = []
    for (let i = 0; i < 3; i++) {
      const existingRes = await db.collection('users')
        .where({ _openid: opponentOpenIds[i] })
        .limit(1)
        .get()

      if (existingRes.data.length > 0) {
        // 已存在，复用
        const u = existingRes.data[0]
        // 同步昵称
        await db.collection('users').doc(u._id).update({
          data: { nickname: opponentNicknames[i], updatedAt: now },
        })
        opponentUsers.push({ _id: u._id, nickname: opponentNicknames[i] })
        console.log(`[seedRoom] 复用对手 ${i + 1}: ${u._id}`)
      } else {
        const res = await db.collection('users').add({
          data: {
            _openid: opponentOpenIds[i],
            nickname: opponentNicknames[i],
            avatarUrl: '',
            activeRoomId: '',
            createdAt: now,
            updatedAt: now,
          },
        })
        opponentUsers.push({ _id: res._id, nickname: opponentNicknames[i] })
        console.log(`[seedRoom] 创建对手 ${i + 1}: ${res._id}`)
      }
    }

    // ============================
    // Step 2: 查找当前用户（你自己）
    // ============================
    const { OPENID } = cloud.getWXContext()
    const targetOpenId = OPENID || event.openid
    if (!targetOpenId) {
      return {
        success: false,
        message: '未获取到用户身份。请在微信开发者工具中先登录，然后在 Debugger 控制台执行：\n\nwx.cloud.callFunction({ name: "seedRoom" }).then(r => console.log(r))',
      }
    }
    console.log('[seedRoom] OPENID:', targetOpenId)

    const userRes = await db.collection('users').where({ _openid: targetOpenId }).limit(1).get()
    if (userRes.data.length === 0) {
      return { success: false, message: '当前用户不存在，请先登录' }
    }
    const myUser = userRes.data[0]
    console.log('[seedRoom] 你的 userId:', myUser._id)

    // 更新昵称（便于辨识）
    await db.collection('users').doc(myUser._id).update({
      data: { nickname: '天才麻将少女', updatedAt: now },
    })

    const allUsers = [myUser, ...opponentUsers]
    const allUserIds = allUsers.map(u => u._id)
    const [userIdA, userIdB, userIdC, userIdD] = allUserIds

    console.log('[seedRoom] 四人 userIds:', { A: userIdA, B: userIdB, C: userIdC, D: userIdD })

    // ============================
    // Step 3: 检查/创建房间 9527
    // ============================
    let roomId
    const existingRoom = await db.collection('rooms')
      .where({ code: '9527' })
      .limit(1)
      .get()

    if (existingRoom.data.length > 0) {
      // 已存在，更新 memberUserIds
      roomId = existingRoom.data[0]._id
      await db.collection('rooms').doc(roomId).update({
        data: {
          memberUserIds: allUserIds,
          status: 'active',
          updatedAt: now,
        },
      })
      console.log('[seedRoom] 复用房间 9527:', roomId)
    } else {
      const addRes = await db.collection('rooms').add({
        data: {
          code: '9527',
          status: 'active',
          ownerUserId: userIdA,
          memberUserIds: allUserIds,
          rules: {
            rankPoint1: 15000,
            rankPoint2: 5000,
            rankPoint3: -5000,
            rankPoint4: -15000,
            multiplier: 2,
            bonus: 2,
            totalPoint: 100000,
            seatBreakTie: false,
          },
          seatMap: {},
          createdAt: ROOM_CREATED_AT,
          updatedAt: now,
        },
      })
      roomId = addRes._id
      console.log('[seedRoom] 创建房间 9527:', roomId)
    }

    // ============================
    // Step 4: 删除旧 hanchan_records（可重复执行的幂等设计）
    // ============================
    const oldHanchans = await db.collection('hanchan_records')
      .where({ roomId })
      .get()

    for (const h of oldHanchans.data) {
      await db.collection('hanchan_records').doc(h._id).remove()
    }
    console.log(`[seedRoom] 删除 ${oldHanchans.data.length} 条旧半庄记录`)

    // ============================
    // Step 5: 创建 4 局半庄记录
    // ============================
    for (let gi = 0; gi < GAMES.length; gi++) {
      const game = GAMES[gi]
      const userOrder = [userIdA, userIdB, userIdC, userIdD]

      const inputs = []
      const calculatedScores = []

      for (let pi = 0; pi < 4; pi++) {
        const uid = userOrder[pi]
        const seat = game.winds[pi]
        const fp = game.finalPoints[pi]
        const rank = game.ranks[pi]
        const cs = calcScore(rank, fp)

        inputs.push({
          userId: uid,
          seat,
          finalPoint: fp,
          limitTag: 'none',
          submittedAt: game.createdAt + (pi + 1) * 1000,
          updatedAt: game.createdAt + (pi + 1) * 1000,
        })

        const rp = RANK_POINTS[rank - 1]
        calculatedScores.push({
          userId: uid,
          seat,
          finalPoint: fp,
          rank,
          rankPoint: rp,
          pointDiff: fp - 25000,
          multiplier: 2,
          calculatedScore: cs,
          limitTag: 'none',
        })
      }

      await db.collection('hanchan_records').add({
        data: {
          roomId,
          status: 'confirmed',
          inputs,
          validationErrors: [],
          calculatedScores,
          createdAt: game.createdAt,
          updatedAt: game.createdAt,
          confirmedAt: game.createdAt,
        },
      })

      console.log(`[seedRoom] 创建半庄 ${gi + 1} (${game.label}), 分数: ${calculatedScores.map(s => s.calculatedScore).join(', ')}`)
    }

    // ============================
    // Step 6: 设置你的 activeRoomId（方便从首页直接进入房间）
    // ============================
    await db.collection('users').doc(userIdA).update({
      data: { activeRoomId: roomId, updatedAt: now },
    })

    return {
      success: true,
      message: `种子数据创建完成！房间码 9527，4 局已就绪`,
      data: {
        roomId,
        code: '9527',
        userIdA,
        opponents: opponentUsers.map(u => u._id),
        hanchanCount: 4,
      },
    }
  } catch (err) {
    console.error('[seedRoom] 错误:', err)
    return { success: false, message: err.message || '创建失败' }
  }
}
