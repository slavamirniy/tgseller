import { getDb } from "../db/connection.js";
import { getMeai } from "./key.service.js";

export interface Subscription {
  id: number;
  user_id: number;
  total_tokens: number;
  remaining_tokens: number;
  expires_at: string;
  created_at: string;
}

export const SUBSCRIPTION_PLANS = [
  { tokens: 1_000_000,  minutes: 3,       priceRub: 15 },
  { tokens: 5_000_000,  minutes: 10,      priceRub: 50 },
  { tokens: 10_000_000, minutes: 20,      priceRub: 80 },
  { tokens: 100_000_000, minutes: 30,     priceRub: 500 },
] as const;

export function getActiveSubscription(userId: number): Subscription | undefined {
  return getDb().prepare(`
    SELECT * FROM subscriptions
    WHERE user_id = ? AND remaining_tokens > 0 AND expires_at > datetime('now')
    ORDER BY expires_at DESC LIMIT 1
  `).get(userId) as Subscription | undefined;
}

export function getSubscriptionProgress(sub: Subscription): number {
  if (sub.total_tokens <= 0) return 0;
  return Math.round((sub.remaining_tokens / sub.total_tokens) * 100);
}

export async function setMyAiQuota(userId: number): Promise<void> {
  const db = getDb();
  const meai = getMeai();
  const key = db.prepare(`SELECT * FROM keys WHERE user_id = ? LIMIT 1`).get(userId) as { meai_token_id: number } | undefined;
  if (!key) return;

  const sub = getActiveSubscription(userId);
  const quota = sub ? sub.remaining_tokens : 0;

  await meai.updateToken({
    id: key.meai_token_id, remain_quota: quota, expired_time: -1,
    unlimited_quota: false, model_limits_enabled: false, model_limits: "",
    cross_group_retry: false, name: "", group: "", allow_ips: "",
  });

  db.prepare(`UPDATE users SET last_myai_remain = ? WHERE id = ?`).run(quota, userId);
}

export async function grantFreeSubscription(userId: number): Promise<void> {
  const db = getDb();
  const expiresAt = new Date(Date.now() + 5 * 60000).toISOString();
  db.prepare(`INSERT INTO subscriptions (user_id, total_tokens, remaining_tokens, expires_at) VALUES (?, ?, ?, ?)`).run(userId, 5_000_000, 5_000_000, expiresAt);
  await setMyAiQuota(userId);
}

export async function buySubscription(userId: number, tokens: number, minutes: number): Promise<void> {
  const db = getDb();
  db.prepare(`DELETE FROM subscriptions WHERE user_id = ?`).run(userId);

  const expiresAt = new Date(Date.now() + minutes * 60000).toISOString();
  db.prepare(`INSERT INTO subscriptions (user_id, total_tokens, remaining_tokens, expires_at) VALUES (?, ?, ?, ?)`).run(userId, tokens, tokens, expiresAt);

  await setMyAiQuota(userId);
  db.prepare(`INSERT INTO orders (user_id, type, tokens, price_rub, status) VALUES (?, 'subscription', ?, 0, 'done')`).run(userId, tokens);
}

export async function syncBalance(userId: number): Promise<{ subRemaining: number }> {
  const db = getDb();
  const meai = getMeai();

  const userRow = db.prepare(`SELECT * FROM users WHERE id = ?`).get(userId) as { last_myai_remain: number | null } | undefined;
  if (!userRow) return { subRemaining: 0 };

  const key = db.prepare(`SELECT * FROM keys WHERE user_id = ? LIMIT 1`).get(userId) as { meai_token_id: number } | undefined;
  if (!key) return { subRemaining: 0 };

  const resp = await meai.getToken(key.meai_token_id);
  const currentRemain = resp.data ? Math.max(resp.data.remain_quota, 0) : 0;

  const lastRemain = userRow.last_myai_remain;
  if (lastRemain === null) {
    db.prepare(`UPDATE users SET last_myai_remain = ? WHERE id = ?`).run(currentRemain, userId);
    return { subRemaining: getActiveSubscription(userId)?.remaining_tokens ?? 0 };
  }

  const consumed = lastRemain - currentRemain;

  if (consumed > 0) {
    const sub = getActiveSubscription(userId);
    if (sub) {
      const subDeduct = Math.min(consumed, sub.remaining_tokens);
      db.prepare(`UPDATE subscriptions SET remaining_tokens = remaining_tokens - ? WHERE id = ?`).run(subDeduct, sub.id);
    }
  }

  db.prepare(`UPDATE users SET last_myai_remain = ? WHERE id = ?`).run(currentRemain, userId);

  const updatedSub = getActiveSubscription(userId);
  if (!updatedSub || updatedSub.remaining_tokens <= 0) {
    await meai.updateToken({
      id: key.meai_token_id, remain_quota: 0, expired_time: -1,
      unlimited_quota: false, model_limits_enabled: false, model_limits: "",
      cross_group_retry: false, name: "", group: "", allow_ips: "",
    });
    db.prepare(`UPDATE users SET last_myai_remain = 0 WHERE id = ?`).run(userId);
  }

  return { subRemaining: updatedSub?.remaining_tokens ?? 0 };
}

export function expireOldSubscriptions(): void {
  const db = getDb();
  const expired = db.prepare(`SELECT id, user_id FROM subscriptions WHERE expires_at <= datetime('now') OR remaining_tokens <= 0`).all() as { id: number; user_id: number }[];
  if (expired.length > 0) {
    db.prepare(`DELETE FROM subscriptions WHERE expires_at <= datetime('now') OR remaining_tokens <= 0`).run();
    for (const e of expired) {
      setMyAiQuota(e.user_id).catch(() => {});
    }
  }
}
