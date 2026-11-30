/**
 * announcement 云函数 — 版本公告（多 action 模式，参照 reservation）
 *
 * actions:
 *   check  — 极轻量探测：只返回最新公告的变更时间与 id（首页轮询红点用）
 *   latest — 最新已发布公告全文 + 最近 20 条已发布公告（弹窗内切换历史，一次拉全）
 *   list   — 管理员：全部公告（含草稿），供后台列表
 *   save   — 管理员：新建 / 编辑（status: published | draft）
 *   remove — 管理员：软删（status='deleted'，数据保留可回退）
 *
 * 设计要点：
 *   - 集合 announcements 可能尚未创建：读操作按空处理，写操作自动建集合
 *   - 所有写 action 都有参数守卫（createRoom/drawFortune 无守卫的教训）
 *   - 只存时间戳，格式化交给前端（服务器 UTC+0，避免时区坑）
 *   - publishedAt 只在首次发布时写入；已发布再编辑保持原发布时间，只更新 updatedAt
 */
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

const COL = 'announcements'

// 管理员 openid（与 reservation / getRoomDetail 等保持一致）
// 管理员 openid 白名单：读云函数环境变量 ADMIN_OPENIDS（逗号分隔）
// 未配置时为空数组 —— 管理员功能全部关闭。开源版不写死任何 openid
const ADMIN_OPENIDS = (process.env.ADMIN_OPENIDS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)

const TITLE_MAX = 40
const VERSION_MAX = 20
const ITEM_MAX = 120
const ITEMS_MAX = 12
const RECENT_LIMIT = 20

/** 集合不存在的错误识别 */
function isNoCollection(err) {
  const s = String(
    (err && (err.errCode || err.code || err.errMsg || err.message)) || err || ''
  )
  return s.indexOf('-502005') >= 0 ||
    s.indexOf('COLLECTION_NOT_EXIST') >= 0 ||
    s.indexOf('collection not exists') >= 0
}

/** 读：集合不存在时返回空结果，不让首页报错 */
async function safeGet(query) {
  try {
    return await query.get()
  } catch (err) {
    if (isNoCollection(err)) return { data: [] }
    throw err
  }
}

/** 写前确保集合存在（已存在时 createCollection 会报错，忽略即可） */
async function ensureCollection() {
  try {
    await db.createCollection(COL)
    console.log('[announcement] collection created:', COL)
  } catch (err) {
    // 已存在 / 并发创建：忽略
  }
}

function normStr(v, max) {
  if (typeof v !== 'string') return ''
  return v.trim().slice(0, max)
}

function normItems(v) {
  if (!Array.isArray(v)) return []
  const out = []
  for (const item of v) {
    if (typeof item !== 'string') continue
    // 允许提交带换行的多行文本，但单条内部折行统一成空格
    const t = item.replace(/\s+/g, ' ').trim()
    if (t) out.push(t.slice(0, ITEM_MAX))
    if (out.length >= ITEMS_MAX) break
  }
  return out
}

/** 统一对外字段（不下发 updatedBy 等内部信息） */
function toPublic(doc) {
  return {
    id: doc._id,
    version: doc.version || '',
    title: doc.title || '',
    items: Array.isArray(doc.items) ? doc.items : [],
    status: doc.status || 'published',
    publishedAt: doc.publishedAt || 0,
    updatedAt: doc.updatedAt || 0,
  }
}

const BASE_FIELDS = {
  version: true,
  title: true,
  items: true,
  status: true,
  publishedAt: true,
  updatedAt: true,
}

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext()
  const isAdmin = ADMIN_OPENIDS.includes(OPENID)
  const action = event && event.action

  if (!action || typeof action !== 'string') {
    return { success: false, message: '缺少 action' }
  }

  try {
    // ========== check：首页轮询红点（极轻量） ==========
    if (action === 'check') {
      const res = await safeGet(
        db.collection(COL)
          .where({ status: 'published' })
          .field({ version: true, updatedAt: true, publishedAt: true })
          .orderBy('publishedAt', 'desc')
          .limit(1)
      )
      const doc = res.data[0]
      if (!doc) {
        return { success: true, data: { ts: 0, id: '', version: '', canManage: isAdmin } }
      }
      return {
        success: true,
        data: {
          ts: Math.max(doc.updatedAt || 0, doc.publishedAt || 0),
          id: doc._id,
          version: doc.version || '',
          // 是否公告管理员：前端据此决定要不要显示「管理公告」按钮，
          // 与下面的写权限校验同源，避免前端 isAdmin 字段与 openid 白名单不一致
          canManage: isAdmin,
        },
      }
    }

    // ========== latest：最新公告 + 最近历史 ==========
    if (action === 'latest') {
      const res = await safeGet(
        db.collection(COL)
          .where({ status: 'published' })
          .field(BASE_FIELDS)
          .orderBy('publishedAt', 'desc')
          .limit(RECENT_LIMIT)
      )
      const rows = res.data.map(toPublic)
      return {
        success: true,
        data: {
          latest: rows[0] || null,
          list: rows,
          total: rows.length,
          canManage: isAdmin,
        },
      }
    }

    // ========== 以下为管理端，需要管理员身份 ==========
    if (!isAdmin) {
      return { success: false, message: '无权限：仅管理员可操作公告' }
    }

    // ========== list：管理员全部列表（含草稿） ==========
    if (action === 'list') {
      const res = await safeGet(
        db.collection(COL)
          .where({ status: _.neq('deleted') })
          .field(BASE_FIELDS)
          .orderBy('updatedAt', 'desc')
          .limit(50)
      )
      return { success: true, data: { list: res.data.map(toPublic) } }
    }

    // ========== save：新建 / 编辑 ==========
    if (action === 'save') {
      const id = normStr(event.id, 64)
      const version = normStr(event.version, VERSION_MAX)
      const title = normStr(event.title, TITLE_MAX)
      const items = normItems(event.items)
      const status = event.status === 'draft' ? 'draft' : 'published'

      if (!title) return { success: false, message: '标题不能为空' }
      if (items.length === 0) return { success: false, message: '至少填写一条更新内容' }

      await ensureCollection()

      const now = Date.now()

      if (id) {
        // 编辑：先确认存在
        const cur = await safeGet(
          db.collection(COL).where({ _id: id }).field({ publishedAt: true, status: true }).limit(1)
        )
        if (cur.data.length === 0) {
          return { success: false, message: '公告不存在（可能已被删除）' }
        }
        const prev = cur.data[0]
        const wasPublished = prev.status === 'published'
        const data = {
          version,
          title,
          items,
          status,
          updatedAt: now,
          updatedBy: OPENID,
        }
        // 首次从草稿转为发布时记发布时间；已发布过则保留原时间
        if (status === 'published' && (!wasPublished || !prev.publishedAt)) {
          data.publishedAt = now
        }
        await db.collection(COL).doc(id).update({ data })
        return { success: true, data: { id, updatedAt: now } }
      }

      const addRes = await db.collection(COL).add({
        data: {
          version,
          title,
          items,
          status,
          publishedAt: status === 'published' ? now : 0,
          createdAt: now,
          updatedAt: now,
          updatedBy: OPENID,
        },
      })
      return { success: true, data: { id: addRes._id, updatedAt: now } }
    }

    // ========== remove：软删 ==========
    if (action === 'remove') {
      const id = normStr(event.id, 64)
      if (!id) return { success: false, message: '缺少公告 id' }
      const cur = await safeGet(
        db.collection(COL).where({ _id: id }).field({ title: true }).limit(1)
      )
      if (cur.data.length === 0) {
        return { success: false, message: '公告不存在' }
      }
      await db.collection(COL).doc(id).update({
        data: { status: 'deleted', updatedAt: Date.now(), updatedBy: OPENID },
      })
      return { success: true }
    }

    return { success: false, message: '未知 action: ' + action }
  } catch (err) {
    console.error('[announcement] error:', err)
    return { success: false, message: '服务异常：' + (err.errMsg || err.message || String(err)) }
  }
}
