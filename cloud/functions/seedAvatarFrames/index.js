'use strict'
/**
 * seedAvatarFrames — 初始化头像框种子数据
 *
 * 运行一次即可，重复运行不会产生重复数据（按 name 去重）
 * 图片型头像框会自动上传到云存储，无需手动操作。
 */
const cloud = require('wx-server-sdk')
const path = require('path')
const fs = require('fs')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

// ── 图片型头像框（本地文件自动上传到云存储） ──
const IMAGE_FRAMES = [
  { name: '蓝韵花漾', file: 'flower-blue.png', cloudPath: 'assets/avatar-frames/flower-blue.png', sort: 1 },
]

// ── 纯色边框型 ──
const BORDER_FRAMES = [
  { name: '金色荣耀', borderColor: '#d4a843', borderWidth: 5, shadowColor: 'rgba(212,168,67,0.5)', sort: 2 },
  { name: '银月流光', borderColor: '#c0c0c0', borderWidth: 5, shadowColor: 'rgba(192,192,192,0.4)', sort: 3 },
  { name: '玫瑰之约', borderColor: '#e91e63', borderWidth: 5, shadowColor: 'rgba(233,30,99,0.4)', sort: 4 },
  { name: '海洋之心', borderColor: '#2196f3', borderWidth: 5, shadowColor: 'rgba(33,150,243,0.4)', sort: 5 },
  { name: '翡翠之环', borderColor: '#4caf50', borderWidth: 5, shadowColor: 'rgba(76,175,80,0.4)', sort: 6 },
  { name: '紫晶魅影', borderColor: '#9c27b0', borderWidth: 5, shadowColor: 'rgba(156,39,176,0.4)', sort: 7 },
  { name: '烈焰赤炎', borderColor: '#ff5722', borderWidth: 5, shadowColor: 'rgba(255,87,34,0.4)', sort: 8 },
  { name: '暗夜星辰', borderColor: '#37474f', borderWidth: 5, shadowColor: 'rgba(55,71,79,0.4)', sort: 9 },
]

/**
 * 安全计数：集合不存在时视为 0，不抛异常
 */
async function safeCount(name) {
  try {
    const exist = await db.collection('avatar_frames')
      .where({ name })
      .count()
    return exist.total
  } catch (err) {
    if (err && err.errCode === -502005) return 0
    throw err
  }
}

/**
 * 安全新增：集合不存在时先创建再写入
 */
async function safeAdd(data) {
  try {
    return await db.collection('avatar_frames').add({ data })
  } catch (err) {
    if (err && err.errCode === -502005) {
      // 集合不存在：先创建再重试
      await db.createCollection('avatar_frames')
      return await db.collection('avatar_frames').add({ data })
    }
    throw err
  }
}

exports.main = async (event, context) => {
  let created = 0
  let skipped = 0
  const uploads = []

  // ── 处理图片型头像框（自动上传到云存储） ──
  for (const f of IMAGE_FRAMES) {
    const count = await safeCount(f.name)
    if (count > 0) {
      skipped++
      continue
    }

    const filePath = path.join(__dirname, f.file)
    const buffer = fs.readFileSync(filePath)
    const uploadRes = await cloud.uploadFile({
      cloudPath: f.cloudPath,
      fileContent: buffer,
    })

    const imageStyle = { type: 'image', imageUrl: uploadRes.fileID }
    await safeAdd({
      name: f.name,
      type: 'image',
      imageUrl: uploadRes.fileID,
      imageStyle,
      sort: f.sort,
      createdAt: Date.now(),
    })
    uploads.push({ name: f.name, fileID: uploadRes.fileID })
    created++
  }

  // ── 处理纯色边框型 ──
  for (const f of BORDER_FRAMES) {
    const count = await safeCount(f.name)
    if (count > 0) {
      skipped++
      continue
    }
    const imageStyle = {
      type: 'border',
      borderColor: f.borderColor,
      borderWidth: f.borderWidth,
      shadowColor: f.shadowColor,
    }
    await safeAdd({
      name: f.name,
      type: 'border',
      imageStyle,
      sort: f.sort,
      createdAt: Date.now(),
    })
    created++
  }

  return { success: true, created, skipped, uploads }
}
