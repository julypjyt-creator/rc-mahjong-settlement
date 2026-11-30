/**
 * mediaSecurityCheck 云函数
 * 对上传到云存储的图片进行内容安全检测
 *
 * 使用方式：
 *   - 参数 fileId: string（云存储文件 ID，如 cloud://xxx）
 *   - 返回 { success: true, pass: boolean, message?: string }
 *
 * 支持两种检测方式（优先同步检测）：
 *   1. imgSecCheck — 同步图片检测，立即返回结果
 *   2. mediaCheckAsync — 异步检测，返回 traceId（备用）
 */

const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

// 支持的图片 MIME 类型映射
const EXT_TO_MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.webp': 'image/webp',
}

function getMimeType(filePath) {
  const lower = (filePath || '').toLowerCase()
  for (const ext of Object.keys(EXT_TO_MIME)) {
    if (lower.endsWith(ext)) return EXT_TO_MIME[ext]
  }
  return 'image/jpeg' // 默认
}

/**
 * 同步图片安全检测（imgSecCheck）
 */
async function syncImageCheck(fileId) {
  // 1. 从云存储下载文件到本地临时路径
  const downloadRes = await cloud.downloadFile({ fileList: [fileId] })
  const tempFilePath = downloadRes.fileList[0].tempFilePath

  const fs = require('fs')
  const buffer = fs.readFileSync(tempFilePath)

  // 2. 调用微信同步图片检测 API
  const result = await cloud.openapi.security.imgSecCheck({
    media: {
      contentType: getMimeType(tempFilePath),
      value: buffer,
    },
  })

  // errcode: 0 = 通过, 87014 = 内容违规, 其他 = 调用错误
  return {
    pass: result.errcode === 0,
    errcode: result.errcode,
    errmsg: result.errmsg,
  }
}

/**
 * 异步媒体安全检测（mediaCheckAsync）备用
 */
async function asyncMediaCheck(fileId) {
  // 获取临时 HTTPS URL
  const tempRes = await cloud.getTempFileURL({ fileList: [fileId] })
  const mediaUrl = tempRes.fileList[0].tempFileURL

  const result = await cloud.openapi.security.mediaCheckAsync({
    mediaUrl,
    mediaType: 2, // 2 = image
  })

  return {
    pass: null, // 异步结果稍后推送
    traceId: result.traceId,
    isAsync: true,
  }
}

exports.main = async (event, context) => {
  const { fileId } = event

  if (!fileId || typeof fileId !== 'string') {
    return { success: false, message: '请提供 fileId' }
  }

  try {
    // 优先尝试同步检测
    const checkRes = await syncImageCheck(fileId)

    if (checkRes.errcode === 87014) {
      // 内容违规：删除云存储文件
      try {
        await cloud.deleteFile({ fileList: [fileId] })
      } catch (e) {
        console.warn('[mediaSecurityCheck] 删除违规文件失败:', e.message)
      }
      return {
        success: true,
        pass: false,
        message: '图片包含违规内容，已拦截并删除',
      }
    }

    if (checkRes.errcode !== 0) {
      // 调用出错（非违规），降级为异步检测
      console.warn('[mediaSecurityCheck] 同步检测失败，降级异步:', checkRes.errmsg)
      const asyncRes = await asyncMediaCheck(fileId)
      return {
        success: true,
        pass: null,
        traceId: asyncRes.traceId,
        message: '同步检测不可用，已提交异步检测',
      }
    }

    // 检测通过
    return {
      success: true,
      pass: true,
      message: '图片检测通过',
    }
  } catch (err) {
    console.error('[mediaSecurityCheck] 检测异常:', err)
    return { success: false, message: '检测服务异常: ' + err.message }
  }
}