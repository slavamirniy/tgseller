import { getDb } from "../db/connection.js";

export interface User {
  id: number;
  telegram_id: number;
  username: string | null;
  lang: string;
  created_at: string;
}

export function registerUser(telegramId: number, username: string | null): User {
  const db = getDb();
  const existing = db.prepare(`SELECT * FROM users WHERE telegram_id = ?`).get(telegramId) as User | undefined;
  if (existing) {
    if (username && username !== existing.username) {
      db.prepare(`UPDATE users SET username = ? WHERE id = ?`).run(username, existing.id);
    }
    return existing;
  }
  const result = db.prepare(`INSERT INTO users (telegram_id, username) VALUES (?, ?)`).run(telegramId, username);
  return db.prepare(`SELECT * FROM users WHERE id = ?`).get(result.lastInsertRowid) as User;
}

export function getUserByTelegramId(telegramId: number): User | undefined {
  return getDb().prepare(`SELECT * FROM users WHERE telegram_id = ?`).get(telegramId) as User | undefined;
}

export function getUserById(id: number): User | undefined {
  return getDb().prepare(`SELECT * FROM users WHERE id = ?`).get(id) as User | undefined;
}
