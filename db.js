const Database = require('better-sqlite3')
const path = require('path')

const db = new Database(path.join(__dirname, 'data.db'))

// 初始化表
db.exec(`
  CREATE TABLE IF NOT EXISTS workers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    payType TEXT DEFAULT 'hourly',
    rate REAL DEFAULT 25,
    phone TEXT,
    createdAt INTEGER
  );

  CREATE TABLE IF NOT EXISTS records (
    id TEXT PRIMARY KEY,
    workerId TEXT NOT NULL,
    workerName TEXT,
    content TEXT,
    startTime INTEGER,
    endTime INTEGER,
    note TEXT,
    createdAt INTEGER,
    settlementId TEXT DEFAULT NULL
  );

  CREATE TABLE IF NOT EXISTS contents (
    content TEXT PRIMARY KEY
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT
  );

  CREATE TABLE IF NOT EXISTS settlements (
    id TEXT PRIMARY KEY,
    workerId TEXT NOT NULL,
    workerName TEXT,
    startDate INTEGER NOT NULL,
    endDate INTEGER NOT NULL,
    hours REAL,
    amount REAL,
    payType TEXT,
    rate REAL,
    note TEXT,
    createdAt INTEGER
  );
`)

// 迁移：为已有records表添加settlementId字段（如果不存在）
try {
  db.exec('ALTER TABLE records ADD COLUMN settlementId TEXT DEFAULT NULL')
} catch (e) {
  // 字段已存在，忽略
}

// 默认数据
const defaultContents = ['剥辣条', '打料', '晾晒', '包装', '搬运']
const insertContent = db.prepare('INSERT OR IGNORE INTO contents (content) VALUES (?)')
defaultContents.forEach(c => insertContent.run(c))

db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('defaultHourlyRate', '10')").run()

// Workers
function getWorkers() {
  return db.prepare('SELECT * FROM workers ORDER BY createdAt DESC').all()
}

function saveWorker(worker) {
  const stmt = db.prepare(`
    INSERT INTO workers (id, name, payType, rate, phone, createdAt)
    VALUES (@id, @name, @payType, @rate, @phone, @createdAt)
    ON CONFLICT(id) DO UPDATE SET
      name = @name, payType = @payType, rate = @rate, phone = @phone
  `)
  stmt.run(worker)
}

function deleteWorker(id) {
  db.prepare('DELETE FROM workers WHERE id = ?').run(id)
}

// Records
function getRecords(filters = {}) {
  let sql = 'SELECT * FROM records WHERE 1=1'
  const params = []

  if (filters.workerId) {
    sql += ' AND workerId = ?'
    params.push(filters.workerId)
  }
  if (filters.date) {
    sql += ' AND date(startTime / 1000, "unixepoch") = date(? / 1000, "unixepoch")'
    params.push(filters.date)
  }
  if (filters.startDate && filters.endDate) {
    sql += ' AND startTime >= ? AND startTime <= ?'
    params.push(filters.startDate, filters.endDate)
  }

  sql += ' ORDER BY startTime DESC'
  return db.prepare(sql).all(...params)
}

function addRecord(record) {
  const stmt = db.prepare(`
    INSERT INTO records (id, workerId, workerName, content, startTime, endTime, note, createdAt)
    VALUES (@id, @workerId, @workerName, @content, @startTime, @endTime, @note, @createdAt)
  `)
  stmt.run(record)
}

function updateRecord(record) {
  const stmt = db.prepare(`
    UPDATE records SET
      workerId = @workerId,
      workerName = @workerName,
      content = @content,
      startTime = @startTime,
      endTime = @endTime,
      note = @note
    WHERE id = @id
  `)
  stmt.run(record)
}

function deleteRecord(id) {
  db.prepare('DELETE FROM records WHERE id = ?').run(id)
}

// Contents
function getContents() {
  return db.prepare('SELECT content FROM contents').all().map(r => r.content)
}

function addContent(content) {
  db.prepare('INSERT OR IGNORE INTO contents (content) VALUES (?)').run(content)
}

function deleteContent(content) {
  db.prepare('DELETE FROM contents WHERE content = ?').run(content)
}

// Settings
function getSettings() {
  const rows = db.prepare('SELECT * FROM settings').all()
  const settings = {}
  rows.forEach(r => {
    // 尝试解析JSON（用于settlements等嵌套对象）
    try {
      const parsed = JSON.parse(r.value)
      settings[r.key] = parsed
    } catch {
      // 不是JSON，尝试转数字
      const num = Number(r.value)
      settings[r.key] = isNaN(num) ? r.value : num
    }
  })
  return settings
}

function saveSettings(settings) {
  const stmt = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
  Object.entries(settings).forEach(([key, value]) => {
    // 对象类型需要JSON序列化
    const serialized = typeof value === 'object' ? JSON.stringify(value) : String(value)
    stmt.run(key, serialized)
  })
}

// Export / Import
function exportData() {
  return {
    version: '1.0',
    exportedAt: Date.now(),
    workers: getWorkers(),
    records: getRecords(),
    contents: getContents(),
    settings: getSettings(),
    settlements: db.prepare('SELECT * FROM settlements ORDER BY createdAt DESC').all()
  }
}

function importData(data) {
  if (data.workers) {
    data.workers.forEach(w => saveWorker(w))
  }
  if (data.records) {
    data.records.forEach(r => addRecord(r))
  }
  if (data.contents) {
    data.contents.forEach(c => addContent(c))
  }
  if (data.settings) {
    saveSettings(data.settings)
  }
  if (data.settlements) {
    const stmt = db.prepare(`
      INSERT OR REPLACE INTO settlements (id, workerId, workerName, startDate, endDate, hours, amount, payType, rate, note, createdAt)
      VALUES (@id, @workerId, @workerName, @startDate, @endDate, @hours, @amount, @payType, @rate, @note, @createdAt)
    `)
    data.settlements.forEach(s => stmt.run(s))
  }
}

function clearAll() {
  db.exec('DELETE FROM workers; DELETE FROM records; DELETE FROM contents; DELETE FROM settings; DELETE FROM settlements')
  // 重新插入默认数据
  defaultContents.forEach(c => insertContent.run(c))
  db.prepare("INSERT INTO settings (key, value) VALUES ('defaultHourlyRate', '10')").run()
}

// ========== 结算相关 ==========

// 获取某工人的未结算记录（按日期分组）
function getUnsettledRecords(workerId) {
  return db.prepare(`
    SELECT * FROM records 
    WHERE workerId = ? AND settlementId IS NULL 
    ORDER BY startTime DESC
  `).all(workerId)
}

// 获取某工人的已结算记录
function getSettlements(workerId = null) {
  let sql = 'SELECT * FROM settlements'
  const params = []
  if (workerId) {
    sql += ' WHERE workerId = ?'
    params.push(workerId)
  }
  sql += ' ORDER BY createdAt DESC'
  return db.prepare(sql).all(...params)
}

// 获取单个结算详情
function getSettlementById(id) {
  const settlement = db.prepare('SELECT * FROM settlements WHERE id = ?').get(id)
  if (settlement) {
    settlement.records = db.prepare('SELECT * FROM records WHERE settlementId = ? ORDER BY startTime').all(id)
  }
  return settlement
}

// 创建结算
function createSettlement(data) {
  const stmt = db.prepare(`
    INSERT INTO settlements (id, workerId, workerName, startDate, endDate, hours, amount, payType, rate, note, createdAt)
    VALUES (@id, @workerId, @workerName, @startDate, @endDate, @hours, @amount, @payType, @rate, @note, @createdAt)
  `)
  stmt.run(data)
  
  // 更新关联的记录
  const updateStmt = db.prepare('UPDATE records SET settlementId = ? WHERE id = ?')
  const updateMany = db.prepare('UPDATE records SET settlementId = ? WHERE workerId = ? AND startTime >= ? AND startTime <= ? AND settlementId IS NULL')
  updateMany.run(data.id, data.workerId, data.startDate, data.endDate)
  
  return getSettlementById(data.id)
}

// 撤销结算
function deleteSettlement(id) {
  // 先将关联的记录的 settlementId 设为 null
  db.prepare('UPDATE records SET settlementId = NULL WHERE settlementId = ?').run(id)
  // 删除结算记录
  db.prepare('DELETE FROM settlements WHERE id = ?').run(id)
}

module.exports = {
  // 导出数据库实例，用于 prepare 查询
  db,
  getWorkers, saveWorker, deleteWorker,
  getRecords, addRecord, updateRecord, deleteRecord,
  getContents, addContent, deleteContent,
  getSettings, saveSettings,
  exportData, importData, clearAll,
  // 结算相关
  getUnsettledRecords, getSettlements, getSettlementById, createSettlement, deleteSettlement
}
