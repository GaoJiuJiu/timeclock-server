const express = require('express')
const cors = require('cors')
const path = require('path')
const crypto = require('crypto')
const db = require('./db')

const app = express()
const PORT = process.env.PORT || 3010

// ============ 安全配置 ============
// 管理员密码（生产环境应使用环境变量: process.env.ADMIN_PASSWORD）
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '427108'

// 允许的 CORS 来源（生产环境应限制为具体域名）
const ALLOWED_ORIGINS = process.env.ALLOWED_ORIGINS
  ? process.env.ALLOWED_ORIGINS.split(',')
  : ['http://localhost:3010', 'http://127.0.0.1:3010', 'http://localhost:3008', 'http://127.0.0.1:3008', 'http://localhost:3009', 'http://127.0.0.1:3009', 'http://43.160.204.99:3010']

// 速率限制存储
const rateLimitStore = new Map()
const RATE_LIMIT_WINDOW = 60 * 1000 // 1分钟
const RATE_LIMIT_MAX = 100 // 每分钟最多100次请求

// ============ 中间件 ============

// CORS 限制
app.use(cors({
  origin: (origin, callback) => {
    // 允许无 origin 的请求（如移动端、Postman）或白名单内的来源
    if (!origin || ALLOWED_ORIGINS.includes(origin)) {
      callback(null, true)
    } else {
      callback(new Error('不允许的来源'))
    }
  },
  credentials: true
}))

app.use(express.json())

// 速率限制中间件
function rateLimiter(req, res, next) {
  const ip = req.ip || req.connection.remoteAddress
  const now = Date.now()
  const record = rateLimitStore.get(ip) || { count: 0, resetTime: now + RATE_LIMIT_WINDOW }

  if (now > record.resetTime) {
    record.count = 1
    record.resetTime = now + RATE_LIMIT_WINDOW
  } else {
    record.count++
  }

  rateLimitStore.set(ip, record)

  if (record.count > RATE_LIMIT_MAX) {
    return res.status(429).json({ error: '请求过于频繁，请稍后再试' })
  }
  next()
}

app.use(rateLimiter)

// 认证中间件
function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization

  if (!authHeader) {
    return res.status(401).json({ error: '需要认证' })
  }

  // 支持 Bearer token 或 Basic auth
  const token = authHeader.replace('Bearer ', '').replace('Basic ', '')

  if (token !== ADMIN_PASSWORD) {
    return res.status(403).json({ error: '认证失败' })
  }

  next()
}

// ============ 公开 API（只读）============

// 静态文件托管（打包后的前端）
app.use(express.static(path.join(__dirname, '../timeclock-react/dist')))

// ============ 登录接口 ============
app.post('/api/login', (req, res) => {
  const { password } = req.body
  if (password === ADMIN_PASSWORD) {
    res.json({ success: true, token: password })
  } else {
    res.status(401).json({ error: '密码错误' })
  }
})

// ============ 公开 API（只读）============
// Workers API
app.get('/api/workers', (req, res) => res.json(db.getWorkers()))

// Records API
app.get('/api/records', (req, res) => {
  const { workerId, date, startDate, endDate } = req.query
  const filters = {}
  if (workerId) filters.workerId = workerId
  if (date) filters.date = Number(date)
  if (startDate && endDate) {
    filters.startDate = Number(startDate)
    filters.endDate = Number(endDate)
  }
  res.json(db.getRecords(filters))
})

// Contents API
app.get('/api/contents', (req, res) => res.json(db.getContents()))

// Settings API
app.get('/api/settings', (req, res) => res.json(db.getSettings()))

// ============ 需要认证的 API（写入操作）============

// Workers 写入
app.post('/api/workers', requireAuth, (req, res) => {
  db.saveWorker(req.body)
  res.json({ success: true })
})

app.delete('/api/workers/:id', requireAuth, (req, res) => {
  db.deleteWorker(req.params.id)
  res.json({ success: true })
})

// Records 写入
app.post('/api/records', requireAuth, (req, res) => {
  db.addRecord(req.body)
  res.json({ success: true })
})

app.delete('/api/records/:id', requireAuth, (req, res) => {
  db.deleteRecord(req.params.id)
  res.json({ success: true })
})

// Contents 写入
app.post('/api/contents', requireAuth, (req, res) => {
  db.addContent(req.body.content)
  res.json({ success: true })
})

app.delete('/api/contents/:content', requireAuth, (req, res) => {
  db.deleteContent(decodeURIComponent(req.params.content))
  res.json({ success: true })
})

// Settings 写入
app.put('/api/settings', requireAuth, (req, res) => {
  db.saveSettings(req.body)
  res.json({ success: true })
})

// ============ 高危操作（需要认证 + 确认）============

// Export - 需要认证
app.get('/api/export', requireAuth, (req, res) => res.json(db.exportData()))

// Import - 需要认证
app.post('/api/import', requireAuth, (req, res) => {
  db.importData(req.body)
  res.json({ success: true })
})

// Clear - 需要认证 + 确认参数
app.post('/api/clear', requireAuth, (req, res) => {
  const { confirm } = req.body
  if (confirm !== 'CONFIRM_CLEAR_ALL_DATA') {
    return res.status(400).json({ error: '请发送 confirm: "CONFIRM_CLEAR_ALL_DATA" 确认清空操作' })
  }
  db.clearAll()
  res.json({ success: true })
})

// Mock 数据 - 需要认证
app.post('/api/mock', requireAuth, (req, res) => {
  const now = Date.now()
  const dayMs = 24 * 60 * 60 * 1000

  const workers = [
    { id: 'w1', name: '张三', hourlyRate: 25, createdAt: now - 30 * dayMs },
    { id: 'w2', name: '李四', hourlyRate: 20, createdAt: now - 25 * dayMs },
    { id: 'w3', name: '王五', hourlyRate: 30, createdAt: now - 20 * dayMs },
    { id: 'w4', name: '赵六', hourlyRate: 22, createdAt: now - 15 * dayMs },
  ]

  workers.forEach(w => db.saveWorker(w))

  const contents = ['剥辣条', '打料', '晾晒', '包装', '搬运']

  for (let d = 0; d < 30; d++) {
    const date = new Date(now - d * dayMs)
    if (date.getDay() === 0) continue

    workers.forEach((w, wIdx) => {
      if (Math.random() > 0.8) return

      const morningStart = new Date(date)
      morningStart.setHours(8 + Math.floor(Math.random() * 1), Math.floor(Math.random() * 30), 0)
      const morningEnd = new Date(morningStart)
      morningEnd.setHours(12, Math.floor(Math.random() * 30), 0)

      db.addRecord({
        id: `r${d}-${wIdx}-1`,
        workerId: w.id,
        workerName: w.name,
        content: contents[Math.floor(Math.random() * contents.length)],
        startTime: morningStart.getTime(),
        endTime: morningEnd.getTime(),
        createdAt: morningStart.getTime()
      })

      if (Math.random() > 0.7) return

      const afternoonStart = new Date(date)
      afternoonStart.setHours(13 + Math.floor(Math.random() * 1), Math.floor(Math.random() * 30), 0)
      const afternoonEnd = new Date(afternoonStart)
      afternoonEnd.setHours(17 + Math.floor(Math.random() * 2), Math.floor(Math.random() * 30), 0)

      db.addRecord({
        id: `r${d}-${wIdx}-2`,
        workerId: w.id,
        workerName: w.name,
        content: contents[Math.floor(Math.random() * contents.length)],
        startTime: afternoonStart.getTime(),
        endTime: afternoonEnd.getTime(),
        createdAt: afternoonStart.getTime()
      })
    })
  }

  res.json({ success: true })
})

// 前端路由回退
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, '../timeclock-react/dist/index.html'))
})

app.listen(PORT, '0.0.0.0', () => {
  console.log(`考勤服务已启动: http://localhost:${PORT}`)
  console.log(`局域网访问: http://<服务器IP>:${PORT}`)
})
