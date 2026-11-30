/**
 * getRoomDetail 云函数
 * 一次性返回房间数据 + 成员档案 + 半庄记录
 * 前端无法直读 DB（权限限制），统一走云函数
 */
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

// 管理员 openid（与 dissolveRoom / grantAchievement 保持一致）
// 管理员 openid 白名单：读云函数环境变量 ADMIN_OPENIDS（逗号分隔）
// 未配置时为空数组 —— 管理员功能全部关闭。开源版不写死任何 openid
const ADMIN_OPENIDS = (process.env.ADMIN_OPENIDS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)

exports.main = async (event, context) => {
  const { OPENID } = cloud.getWXContext()
  const isAdmin = ADMIN_OPENIDS.includes(OPENID)
  const { roomId } = event
  if (!roomId) {
    return { success: false, message: '缺少 roomId' }
  }

  try {
    // 1. 读取房间
    const roomRes = await db.collection('rooms').doc(roomId).get()
    if (!roomRes.data) {
      return { success: false, message: '房间不存在' }
    }
    const room = roomRes.data

    // 标准化：MongoDB 用 _id，前端用 id
    room.id = room._id

    // 兜底: createdAt 可能缺失（老房间创建时未写入）
    if (!room.createdAt || typeof room.createdAt !== 'number' || room.createdAt <= 0) {
      room.createdAt = room.updatedAt || Date.now()
    }

    // 2. 读取半庄记录（先查，以便收集历史参与玩家）
    const hanchanRes = await db.collection('hanchan_records')
      .where({ roomId })
      .orderBy('createdAt', 'desc')
      .get()
    const hanchans = hanchanRes.data || []

    // 3. 收集所有参与过的 userIds：当前成员 + 半庄记录中出现过的玩家
    const currentMemberIds = room.memberUserIds || []
    const historyUserIds = new Set()
    for (const h of hanchans) {
      if (h.inputs) {
        for (const inp of h.inputs) {
          if (inp.userId) historyUserIds.add(inp.userId)
        }
      }
      if (h.calculatedScores) {
        for (const s of h.calculatedScores) {
          if (s.userId) historyUserIds.add(s.userId)
        }
      }
    }
    const allUserIds = [...new Set([...currentMemberIds, ...historyUserIds])]
    console.log('[getRoomDetail] currentMemberIds:', JSON.stringify(currentMemberIds))
    console.log('[getRoomDetail] historyUserIds:', JSON.stringify([...historyUserIds]))

    // 4. 读取所有相关玩家档案 + 转换头像 URL
    let profiles = []
    if (allUserIds.length > 0) {
      const userRes = await db.collection('users').where({
        _id: db.command.in(allUserIds)
      }).get()
      console.log('[getRoomDetail] users found:', userRes.data.length)

      // 收集需要转换的 cloud:// 头像
      const cloudAvatarList = []
      const rawProfiles = (userRes.data || []).map(u => {
        if (u.avatarUrl && typeof u.avatarUrl === 'string' && u.avatarUrl.startsWith('cloud://')) {
          cloudAvatarList.push(u.avatarUrl)
        }
          return {
            id: u._id,
            nickname: u.nickname || '',
            avatarUrl: u.avatarUrl || '',
            avatarFrameId: u.avatarFrameId || '',
          }
      })

      // 批量转换 cloud:// 为临时 HTTPS URL
      let avatarUrlMap = {}
      if (cloudAvatarList.length > 0) {
        try {
          const tempRes = await cloud.getTempFileURL({ fileList: cloudAvatarList })
          for (const item of (tempRes.fileList || [])) {
            if (item.tempFileURL) {
              avatarUrlMap[item.fileID] = item.tempFileURL
            }
          }
        } catch (e) {
          console.warn('[getRoomDetail] avatar convert failed:', e.message)
        }
      }

      // 应用转换后的 URL
      for (const p of rawProfiles) {
        if (avatarUrlMap[p.avatarUrl]) {
          p.avatarUrl = avatarUrlMap[p.avatarUrl]
        }
      }

      // 按 memberUserIds 顺序排列（当前成员在前），历史玩家在后
      const profileMap = {}
      for (const p of rawProfiles) profileMap[p.id] = p

      const orderedProfiles = []
      for (const uid of currentMemberIds) {
        if (profileMap[uid]) {
          orderedProfiles.push(profileMap[uid])
          delete profileMap[uid]
        }
      }
      // 追加历史玩家（已离开的）
      for (const uid of allUserIds) {
        if (profileMap[uid]) {
          orderedProfiles.push(profileMap[uid])
          delete profileMap[uid]
        }
      }
      profiles = orderedProfiles
    }

    // 5. 转换集锦图片 cloud:// URL → 临时 HTTPS URL
    const gallery = room.gallery || []
    if (gallery.length > 0) {
      const galleryFileIds = gallery.map(img => img.fileId).filter(f => f && f.startsWith('cloud://'))
      if (galleryFileIds.length > 0) {
        try {
          const tempRes = await cloud.getTempFileURL({ fileList: galleryFileIds })
          const urlMap = {}
          for (const item of (tempRes.fileList || [])) {
            if (item.tempFileURL) urlMap[item.fileID] = item.tempFileURL
          }
          for (const img of gallery) {
            img.tempUrl = urlMap[img.fileId] || ''
          }
        } catch (e) {
          console.warn('[getRoomDetail] gallery convert failed:', e.message)
        }
      }
    }

    return {
      success: true,
      data: {
        room,
        profiles,
        hanchans,
        isAdmin,
      }
    }
  } catch (err) {
    return { success: false, message: '读取数据失败' }
  }
}
