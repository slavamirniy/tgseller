import { InlineKeyboard } from "grammy";
import type { Context } from "grammy";
import { getDb } from "../db/connection.js";
import { registerUser, getUserByTelegramId } from "../services/user.service.js";
import { getUserKey, createFirstKey } from "../services/key.service.js";
import {
  SUBSCRIPTION_PLANS,
  getActiveSubscription,
  getSubscriptionProgress,
  buySubscription,
  syncBalance,
} from "../services/subscription.service.js";
import { UserError } from "../errors.js";

const REFRESH_COOLDOWN_MS = 5 * 1000;
const lastRefresh = new Map<number, number>();

function formatTokens(n: number): string {
  if (n >= 1_000_000) { const m = n / 1_000_000; const s = m.toFixed(1); return (s.endsWith(".0") ? s.slice(0, -2) : s) + "M"; }
  if (n >= 1_000) { const k = n / 1_000; const s = k.toFixed(1); return (s.endsWith(".0") ? s.slice(0, -2) : s) + "K"; }
  return String(Math.round(n));
}

function emojiProgress(percent: number): string {
  const segments = 10;
  const filled = Math.round((percent / 100) * segments);
  return "🟩".repeat(filled) + "⬜".repeat(segments - filled);
}

function formatExpiry(expiresAt: string): string {
  const d = new Date(expiresAt);
  const now = Date.now();
  const diff = d.getTime() - now;
  const mins = Math.floor(diff / 60000);
  const hrs = Math.floor(mins / 60);
  if (hrs > 0) return `${hrs}ч ${mins % 60}м`;
  return `${mins}м`;
}

function errMsg(err: unknown): string {
  if (err instanceof UserError) return err.message;
  console.error("[bot]", err);
  return "Произошла ошибка. Попробуйте позже.";
}

async function safeReply(ctx: Context, text: string, markup?: object): Promise<void> {
  try {
    const opts: Record<string, unknown> = { parse_mode: "Markdown" };
    if (markup) opts.reply_markup = markup;
    await ctx.reply(text, opts);
  } catch {}
}

async function safeEdit(ctx: Context, text: string, markup?: object): Promise<void> {
  if (!ctx.callbackQuery?.message) return;
  try {
    const opts: Record<string, unknown> = { parse_mode: "Markdown" };
    if (markup) opts.reply_markup = markup;
    await ctx.editMessageText(text, opts);
  } catch {}
}

// ── /start ─────────────────────────────────────────────────

export async function onStart(ctx: Context): Promise<void> {
  if (!ctx.from) return;
  const user = registerUser(ctx.from.id, ctx.from.username ?? null);
  const key = getUserKey(user.id);

  if (!key) {
    const kb = new InlineKeyboard()
      .text("Русский", "lang:ru")
      .text("English", "lang:en");
    await safeReply(ctx, "Выберите язык / Choose language", kb);
    return;
  }

  await showMain(ctx, user.id);
}

// ── /reset ─────────────────────────────────────────────────

export async function onReset(ctx: Context): Promise<void> {
  if (!ctx.from) return;
  const user = getUserByTelegramId(ctx.from.id);
  if (!user) return;

  const db = getDb();
  db.prepare(`DELETE FROM orders WHERE user_id = ?`).run(user.id);
  db.prepare(`DELETE FROM subscriptions WHERE user_id = ?`).run(user.id);
  db.prepare(`DELETE FROM keys WHERE user_id = ?`).run(user.id);
  db.prepare(`DELETE FROM users WHERE id = ?`).run(user.id);

  await safeReply(ctx, "🗑 База данных сброшена. Нажмите /start");
}

// ── language selected → create key ─────────────────────────

export async function onLangSelect(ctx: Context, lang: string): Promise<void> {
  if (!ctx.from) return;
  const user = getUserByTelegramId(ctx.from.id);
  if (!user) return;

  getDb().prepare(`UPDATE users SET lang = ? WHERE id = ?`).run(lang, user.id);

  if (getUserKey(user.id)) {
    await showMain(ctx, user.id);
    return;
  }

  let msgId: number | undefined;
  try {
    const msg = await ctx.reply("Создаю ваш ключ...");
    msgId = msg.message_id;
  } catch {}

  try {
    await createFirstKey(user.id);
    const text = mainText(user.id, "Добро пожаловать! Ключ создан. Подписка: 5M токенов на 1 день.");
    if (msgId && ctx.chat) {
      try {
        await ctx.api.editMessageText(ctx.chat.id, msgId, text, {
          parse_mode: "Markdown",
          reply_markup: mainKb(),
        });
        return;
      } catch {}
    }
    await safeReply(ctx, text, mainKb());
  } catch (err) {
    await safeReply(ctx, errMsg(err));
  }
}

// ── main screen ────────────────────────────────────────────

function mainText(userId: number, note?: string): string {
  const sub = getActiveSubscription(userId);
  const key = getUserKey(userId);
  const lines: string[] = [];

  if (note) lines.push(note, "");

  if (sub) {
    const pct = getSubscriptionProgress(sub);
    const bar = emojiProgress(pct);
    const remaining = formatExpiry(sub.expires_at);
    lines.push(
      "📊 *Подписка*",
      bar + ` ${pct}%`,
      `Осталось: *${formatTokens(sub.remaining_tokens)}* токенов`,
      `Истекает через: ${remaining}`,
    );
  } else {
    lines.push("📊 *Подписка*: нет\nКупить подписку можно в меню ниже.");
  }

  if (key) {
    lines.push("", "🔑 *Ваш ключ:*", `\`${key.full_key}\``);
  }

  return lines.join("\n");
}

function mainKb(): InlineKeyboard {
  return new InlineKeyboard()
    .text("💳 Купить", "buy").row()
    .text("🔌 Подключить", "connect")
    .text("🔄 Обновить", "refresh").row();
}

async function showMain(ctx: Context, userId: number, note?: string): Promise<void> {
  const key = getUserKey(userId);
  if (!key) { await safeReply(ctx, "Ключ не найден. /start"); return; }
  const text = mainText(userId, note);
  if (ctx.callbackQuery) await safeEdit(ctx, text, mainKb());
  else await safeReply(ctx, text, mainKb());
}

// ── refresh balance ────────────────────────────────────────

export async function onRefresh(ctx: Context): Promise<void> {
  if (!ctx.from) return;
  const user = getUserByTelegramId(ctx.from.id);
  if (!user) return;

  const now = Date.now();
  const last = lastRefresh.get(user.id) ?? 0;
  const waitMs = REFRESH_COOLDOWN_MS - (now - last);

  if (waitMs > 0) {
    const waitSec = Math.ceil(waitMs / 1000);
    await ctx.answerCallbackQuery({ text: `Подождите ${waitSec} сек.`, show_alert: false }).catch(() => {});
    return;
  }

  await ctx.answerCallbackQuery({ text: "✅ Баланс обновлён", show_alert: false }).catch(() => {});

  try {
    await syncBalance(user.id);
    lastRefresh.set(user.id, Date.now());
  } catch (err) {
    console.error("[refresh]", err);
  }

  const text = mainText(user.id);
  try {
    await ctx.editMessageText(text, { parse_mode: "Markdown", reply_markup: mainKb() });
  } catch {}
}

// ── buy flow ───────────────────────────────────────────────

function buyKb(): InlineKeyboard {
  const kb = new InlineKeyboard();
  for (const p of SUBSCRIPTION_PLANS) {
    const hrs = Math.floor(p.minutes / 60);
    const mins = p.minutes % 60;
    const timeStr = hrs >= 24 ? `${hrs / 24}д` : `${hrs}ч ${mins > 0 ? mins + 'м' : ''}`;
    kb.text(`${formatTokens(p.tokens)} / ${timeStr.trim()} — ${p.priceRub}₽`, `buy_sub:${p.tokens}:${p.minutes}`).row();
  }
  kb.text("◀️ Назад", "main");
  return kb;
}

export async function onBuy(ctx: Context): Promise<void> {
  await safeEdit(ctx, "💳 *Купить подписку*\n\nВыберите тариф:", buyKb());
}

export async function onBuySub(ctx: Context, tokens: number, minutes: number): Promise<void> {
  const user = getUserByTelegramId(ctx.from!.id);
  if (!user) return;

  const existing = getActiveSubscription(user.id);
  let warning = "";
  if (existing) {
    warning = "⚠️ Текущая подписка будет заменена.\n\n";
  }

  const plan = SUBSCRIPTION_PLANS.find((p) => p.tokens === tokens && p.minutes === minutes);
  const hrs = Math.floor(minutes / 60);
  const mins = minutes % 60;
  const timeStr = hrs >= 24 ? `${hrs / 24}д` : `${hrs}ч ${mins > 0 ? mins + 'м' : ''}`;
  const price = plan?.priceRub ?? 0;

  const kb = new InlineKeyboard()
    .text(`✅ Подтвердить — ${price}₽`, `sub_confirm:${tokens}:${minutes}`)
    .text("❌ Отмена", "main");

  await safeEdit(ctx, `${warning}Купить: *${formatTokens(tokens)}* на *${timeStr.trim()}* — *${price}₽*?`, kb);
}

export async function onSubConfirm(ctx: Context, tokens: number, minutes: number): Promise<void> {
  const user = getUserByTelegramId(ctx.from!.id);
  if (!user) return;

  try {
    await buySubscription(user.id, tokens, minutes);
    const kb = new InlineKeyboard().text("🏠 Домой", "main");
    await safeEdit(ctx, `✅ Подписка активирована!\n*${formatTokens(tokens)}* токенов`, kb);
  } catch (err) {
    await safeReply(ctx, errMsg(err));
  }
}

// ── connect flow ───────────────────────────────────────────

export async function onConnect(ctx: Context): Promise<void> {
  const kb = new InlineKeyboard()
    .text("🟢 Новичок (авто-установка)", "connect_auto").row()
    .text("⚙️ Профи (ручная настройка)", "connect_pro").row()
    .text("◀️ Назад", "main");

  await safeEdit(ctx, "🔌 *Подключение*\n\nВыберите режим:", kb);
}

export async function onConnectAuto(ctx: Context): Promise<void> {
  const text =
    "🟢 *Авто-установка*\n\n" +
    "Скопируйте и вставьте в терминал:\n\n" +
    "`curl -fsSL https://gist.githubusercontent.com/slavamirniy/c9ad6d33c8829786d2df1d5ec2443e26/raw/install_kilo.sh | bash`\n\n" +
    "⚠️ При ошибке запустите команду ещё раз!";

  await safeEdit(ctx, text, new InlineKeyboard().text("◀️ Назад", "connect"));
}

export async function onConnectPro(ctx: Context): Promise<void> {
  if (!ctx.from) return;
  const user = getUserByTelegramId(ctx.from.id);
  if (!user) return;
  const key = getUserKey(user.id);
  if (!key) return;

  const text =
    "⚙️ *Профи-режим*\n\n" +
    `*Base URL:*\n\`${key.base_url}\`\n\n` +
    `*API Key:*\n\`${key.full_key}\``;

  await safeEdit(ctx, text, new InlineKeyboard().text("◀️ Назад", "connect"));
}

// ── router ─────────────────────────────────────────────────

export async function handleCallback(ctx: Context): Promise<void> {
  if (!ctx.from || !ctx.callbackQuery) return;
  await ctx.answerCallbackQuery().catch(() => {});
  const data = ctx.callbackQuery.data ?? "";

  if (data.startsWith("lang:"))          { await onLangSelect(ctx, data.split(":")[1]); return; }
  if (data === "main")                   { const u = getUserByTelegramId(ctx.from.id); if (u) await showMain(ctx, u.id); return; }
  if (data === "buy")                    { await onBuy(ctx); return; }
  if (data.startsWith("buy_sub:"))       { const p = data.split(":"); await onBuySub(ctx, parseInt(p[1]), parseInt(p[2])); return; }
  if (data.startsWith("sub_confirm:"))   { const p = data.split(":"); await onSubConfirm(ctx, parseInt(p[1]), parseInt(p[2])); return; }
  if (data === "connect")                { await onConnect(ctx); return; }
  if (data === "connect_auto")           { await onConnectAuto(ctx); return; }
  if (data === "connect_pro")            { await onConnectPro(ctx); return; }
  if (data === "refresh")                { await onRefresh(ctx); return; }
}
