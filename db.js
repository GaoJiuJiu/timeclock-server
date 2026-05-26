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
    createdAt INTEGER
  );

  CREATE TABLE IF NOT EXISTS contents (
    content TEXT PRIMARY KEY
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT
  );
`)

// 默认数据
const defaultContents = ['剥辣条', '打料', '晾晒', '包装', '搬运']
const insertContent = db.prepare('INSERT OR IGNORE INTO contents (content) VALUES (?)')
defaultContents.forEach(c => insertContent.run(c))

db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('defaultHourlyRate', '25')").run()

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
    const num = Number(r.value)
    settings[r.key] = isNaN(num) ? r.value : num
  })
  return settings
}

function saveSettings(settings) {
  const stmt = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
  Object.entries(settings).forEach(([key, value]) => {
    stmt.run(key, String(value))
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
    settings: getSettings()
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
}

function clearAll() {
  db.exec('DELETE FROM workers; DELETE FROM records; DELETE FROM contents; DELETE FROM settings')
  // 重新插入默认数据
  defaultContents.forEach(c => insertContent.run(c))
  db.prepare("INSERT INTO settings (key, value) VALUES ('defaultHourlyRate', '25')").run()
}

module.exports = {
  getWorkers, saveWorker, deleteWorker,
  getRecords, addRecord, updateRecord, deleteRecord,
  getContents, addContent, deleteContent,
  getSettings, saveSettings,
  exportData, importData, clearAll
}
