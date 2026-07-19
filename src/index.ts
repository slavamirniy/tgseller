import { Bot } from "grammy";
import { config } from "./config.js";
import { getDb, closeDb } from "./db/connection.js";
import { handleCallback, onStart, onReset } from "./bot/client.js";

const bot = new Bot(config.botToken);

bot.command("start", onStart);
bot.command("reset", onReset);
bot.on("callback_query:data", handleCallback);

bot.on("message", async (ctx) => {
  if (!ctx.from) return;
  const text = "text" in ctx.message && typeof ctx.message.text === "string" ? ctx.message.text : "";
  if (text === "/start" || text === "/reset") return;
  await ctx.reply("Нажмите /start");
});

async function main() {
  console.log("Starting tgseller...");
  getDb();
  console.log("Database ready");

  const shutdown = async (signal: string) => {
    console.log(`${signal}, shutting down...`);
    bot.stop();
    closeDb();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  bot.start({
    onStart: (info) => console.log(`Bot started as @${info.username}`),
  });
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
