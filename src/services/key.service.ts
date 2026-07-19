import { getDb } from "../db/connection.js";
import { MeAIClient } from "../api/meai-client.js";
import { config } from "../config.js";
import { UserError } from "../errors.js";
import { grantFreeSubscription } from "./subscription.service.js";

let _meai: MeAIClient | null = null;

export function getMeai(): MeAIClient {
  if (!_meai) {
    _meai = new MeAIClient({
      baseUrl: config.meai.baseUrl,
      sessionCookie: config.meai.sessionCookie,
      userId: config.meai.userId,
    });
  }
  return _meai;
}

export interface Key {
  id: number;
  user_id: number;
  meai_token_id: number;
  name: string;
  full_key: string;
  base_url: string;
  created_at: string;
}

export function getUserKey(userId: number): Key | undefined {
  return getDb().prepare(`SELECT * FROM keys WHERE user_id = ? LIMIT 1`).get(userId) as Key | undefined;
}

export function getKeyById(keyId: number): Key | undefined {
  return getDb().prepare(`SELECT * FROM keys WHERE id = ?`).get(keyId) as Key | undefined;
}

export async function getKeyBalance(keyId: number): Promise<number> {
  const key = getKeyById(keyId);
  if (!key) return 0;
  try {
    const resp = await getMeai().getToken(key.meai_token_id);
    if (resp.success && resp.data) return resp.data.remain_quota;
  } catch { /* fall through */ }
  return 0;
}

export async function createFirstKey(userId: number): Promise<Key> {
  const meai = getMeai();
  const name = `u${userId}_${Date.now()}`;
  const quota = 5_000_000;

  const createResp = await meai.createToken({
    name, remain_quota: quota, expired_time: -1,
    unlimited_quota: false, model_limits_enabled: false,
    model_limits: "", cross_group_retry: false,
    group: "default", allow_ips: "",
  });
  if (!createResp.success) throw new UserError("Не удалось создать ключ. Попробуйте позже.");

  const searchResp = await meai.searchTokens(name);
  if (!searchResp.data || searchResp.data.total === 0) throw new UserError("Не удалось создать ключ. Попробуйте позже.");
  const meaiTokenId = searchResp.data.items[0].id;

  const keyResp = await meai.getKey(meaiTokenId);
  if (!keyResp.data) throw new UserError("Не удалось создать ключ. Попробуйте позже.");
  const skKey = "sk-" + keyResp.data.key;

  const result = getDb().prepare(`
    INSERT INTO keys (user_id, meai_token_id, name, full_key, base_url)
    VALUES (?, ?, ?, ?, 'https://api.meai.cloud/v1')
  `).run(userId, meaiTokenId, name, skKey);

  getDb().prepare(`UPDATE users SET lifetime_tokens = 0 WHERE id = ?`).run(userId);
  await grantFreeSubscription(userId);

  return getDb().prepare(`SELECT * FROM keys WHERE id = ?`).get(result.lastInsertRowid) as Key;
}

export async function reissueKey(keyId: number): Promise<Key> {
  const key = getKeyById(keyId);
  if (!key) throw new UserError("Ключ не найден.");

  const tokenResp = await getMeai().getToken(key.meai_token_id);
  const currentQuota = tokenResp.data ? Math.max(tokenResp.data.remain_quota, 0) : 0;

  await getMeai().deleteToken(key.meai_token_id);

  const name = `u${key.user_id}_${Date.now()}`;
  const createResp = await getMeai().createToken({
    name, remain_quota: currentQuota, expired_time: -1,
    unlimited_quota: false, model_limits_enabled: false,
    model_limits: "", cross_group_retry: false,
    group: "default", allow_ips: "",
  });
  if (!createResp.success) throw new UserError("Не удалось перевыпустить. Попробуйте позже.");

  const searchResp = await getMeai().searchTokens(name);
  if (!searchResp.data || searchResp.data.total === 0) throw new UserError("Не удалось перевыпустить. Попробуйте позже.");
  const meaiTokenId = searchResp.data.items[0].id;

  const keyResp = await getMeai().getKey(meaiTokenId);
  if (!keyResp.data) throw new UserError("Не удалось перевыпустить. Попробуйте позже.");
  const skKey = "sk-" + keyResp.data.key;

  getDb().prepare(`
    UPDATE keys SET meai_token_id = ?, name = ?, full_key = ?, created_at = datetime('now')
    WHERE id = ?
  `).run(meaiTokenId, name, skKey, keyId);

  return getDb().prepare(`SELECT * FROM keys WHERE id = ?`).get(keyId) as Key;
}
