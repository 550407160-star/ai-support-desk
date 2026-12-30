// 关系型存储适配层：默认使用 Node 内置 SQLite 落盘，配置 DB_DRIVER=mysql 时切换 MySQL
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  customer_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  emotion TEXT NOT NULL DEFAULT 'neutral',
  quality_score INTEGER NOT NULL DEFAULT 100,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation_id TEXT NOT NULL,
  sender TEXT NOT NULL,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  source TEXT,
  emotion TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, id);
CREATE TABLE IF NOT EXISTS tickets (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL,
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  priority TEXT NOT NULL DEFAULT 'normal',
  status TEXT NOT NULL DEFAULT 'pending',
  assignee TEXT,
  alerts TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tickets_status ON tickets(status, created_at);
`;

const MYSQL_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS conversations (
    id VARCHAR(64) PRIMARY KEY,
    customer_name VARCHAR(64) NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'open',
    emotion VARCHAR(20) NOT NULL DEFAULT 'neutral',
    quality_score INT NOT NULL DEFAULT 100,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS messages (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    conversation_id VARCHAR(64) NOT NULL,
    sender VARCHAR(64) NOT NULL,
    role VARCHAR(20) NOT NULL,
    content TEXT NOT NULL,
    source VARCHAR(255),
    emotion VARCHAR(20),
    created_at BIGINT NOT NULL,
    INDEX idx_messages_conv (conversation_id, id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS tickets (
    id VARCHAR(64) PRIMARY KEY,
    conversation_id VARCHAR(64) NOT NULL,
    title VARCHAR(255) NOT NULL,
    category VARCHAR(64) NOT NULL,
    priority VARCHAR(20) NOT NULL DEFAULT 'normal',
    status VARCHAR(20) NOT NULL DEFAULT 'pending',
    assignee VARCHAR(64),
    alerts TEXT NOT NULL,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL,
    INDEX idx_tickets_status (status, created_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
];

function createSqliteStore() {
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data');
  fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, 'support.db'));
  db.exec(SCHEMA);
  const q = (sql, ...args) => db.prepare(sql).all(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  return {
    driver: 'sqlite',
    createConversation(id, customerName, now) {
      run('INSERT OR IGNORE INTO conversations (id, customer_name, status, emotion, quality_score, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        id, customerName, 'open', 'neutral', 100, now, now);
    },
    getConversation(id) {
      return q('SELECT * FROM conversations WHERE id = ?', id)[0] || null;
    },
    updateConversation(id, patch) {
      const fields = Object.keys(patch);
      const sets = fields.map((f) => `${f} = ?`).join(', ');
      run(`UPDATE conversations SET ${sets} WHERE id = ?`, ...fields.map((f) => patch[f]), id);
    },
    listConversations() {
      return q('SELECT * FROM conversations ORDER BY updated_at DESC LIMIT 100');
    },
    appendMessage(m) {
      run('INSERT INTO messages (conversation_id, sender, role, content, source, emotion, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        m.conversationId, m.sender, m.role, m.content, m.source || null, m.emotion || null, m.createdAt);
    },
    getMessages(conversationId) {
      return q('SELECT * FROM messages WHERE conversation_id = ? ORDER BY id ASC LIMIT 200', conversationId);
    },
    createTicket(t) {
      run('INSERT OR REPLACE INTO tickets (id, conversation_id, title, category, priority, status, assignee, alerts, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        t.id, t.conversationId, t.title, t.category, t.priority, t.status, t.assignee || null,
        JSON.stringify(t.alerts || []), t.createdAt, t.updatedAt);
      return hydrateTicket(this.getTicket(t.id));
    },
    getTicket(id) {
      return hydrateTicket(q('SELECT * FROM tickets WHERE id = ?', id)[0]);
    },
    listTickets() {
      return q('SELECT * FROM tickets ORDER BY created_at DESC LIMIT 100').map(hydrateTicket);
    },
    updateTicket(id, patch) {
      const fields = Object.keys(patch);
      const sets = fields.map((f) => `${f} = ?`).join(', ');
      run(`UPDATE tickets SET ${sets} WHERE id = ?`, ...fields.map((f) => patch[f]), id);
      return this.getTicket(id);
    },
    countMessages() {
      return q('SELECT COUNT(*) AS c FROM messages')[0].c;
    },
  };
}

function hydrateTicket(row) {
  if (!row) return null;
  return { ...row, alerts: typeof row.alerts === 'string' ? JSON.parse(row.alerts) : row.alerts };
}

async function createMysqlStore() {
  const mysql = await import('mysql2/promise');
  const pool = mysql.createPool({
    host: process.env.MYSQL_HOST || '127.0.0.1',
    port: Number(process.env.MYSQL_PORT || 3306),
    user: process.env.MYSQL_USER || 'root',
    password: process.env.MYSQL_PASSWORD || '',
    database: process.env.MYSQL_DATABASE || 'ai_support_desk',
    waitForConnections: true,
    connectionLimit: 10,
  });
  const conn = await pool.getConnection();
  for (const sql of MYSQL_SCHEMA) await conn.query(sql);
  conn.release();
  const q = async (sql, ...args) => (await pool.query(sql, args))[0];
  const run = async (sql, ...args) => (await pool.execute(sql, args))[0];
  return {
    driver: 'mysql',
    async createConversation(id, customerName, now) {
      await run('INSERT IGNORE INTO conversations (id, customer_name, status, emotion, quality_score, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        id, customerName, 'open', 'neutral', 100, now, now);
    },
    async getConversation(id) {
      return (await q('SELECT * FROM conversations WHERE id = ?', id))[0] || null;
    },
    async updateConversation(id, patch) {
      const fields = Object.keys(patch);
      const sets = fields.map((f) => `${f} = ?`).join(', ');
      await run(`UPDATE conversations SET ${sets} WHERE id = ?`, ...fields.map((f) => patch[f]), id);
    },
    async listConversations() {
      return q('SELECT * FROM conversations ORDER BY updated_at DESC LIMIT 100');
    },
    async appendMessage(m) {
      await run('INSERT INTO messages (conversation_id, sender, role, content, source, emotion, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        m.conversationId, m.sender, m.role, m.content, m.source || null, m.emotion || null, m.createdAt);
    },
    async getMessages(conversationId) {
      return q('SELECT * FROM messages WHERE conversation_id = ? ORDER BY id ASC LIMIT 200', conversationId);
    },
    async createTicket(t) {
      await run('INSERT INTO tickets (id, conversation_id, title, category, priority, status, assignee, alerts, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE status=VALUES(status), assignee=VALUES(assignee), alerts=VALUES(alerts), updated_at=VALUES(updated_at)',
        t.id, t.conversationId, t.title, t.category, t.priority, t.status, t.assignee || null,
        JSON.stringify(t.alerts || []), t.createdAt, t.updatedAt);
      return this.getTicket(t.id);
    },
    async getTicket(id) {
      return hydrateTicket((await q('SELECT * FROM tickets WHERE id = ?', id))[0]);
    },
    async listTickets() {
      return (await q('SELECT * FROM tickets ORDER BY created_at DESC LIMIT 100')).map(hydrateTicket);
    },
    async updateTicket(id, patch) {
      const fields = Object.keys(patch);
      const sets = fields.map((f) => `${f} = ?`).join(', ');
      await run(`UPDATE tickets SET ${sets} WHERE id = ?`, ...fields.map((f) => patch[f]), id);
      return this.getTicket(id);
    },
    async countMessages() {
      return (await q('SELECT COUNT(*) AS c FROM messages'))[0].c;
    },
  };
}

export async function createStore() {
  if (process.env.DB_DRIVER === 'mysql') {
    try {
      const store = await createMysqlStore();
      console.log('[store] MySQL connected');
      return store;
    } catch (err) {
      console.warn('[store] MySQL unavailable, falling back to SQLite:', err.message);
    }
  }
  const store = createSqliteStore();
  console.log('[store] SQLite ready at server/data/support.db');
  return store;
}
