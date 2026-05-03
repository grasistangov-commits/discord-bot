import {
  Client,
  GatewayIntentBits,
  Partials,
  REST,
  Routes,
} from "discord.js";
import cron from "node-cron";
import { logger } from "./logger";

const GUILD_ID = "1208691436338548746";
const ROLE_ID = "1208691436422438970";
const CHANNEL_ID = "1500429709534691398";

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.MessageContent,
  ],
  partials: [Partials.Message, Partials.Channel],
});

const activeUserIds = new Set<string>();

client.on("clientReady", (readyClient) => {
  logger.info({ tag: readyClient.user.tag }, "Discord bot ready");
});

client.on("messageCreate", (message) => {
  if (message.guildId !== GUILD_ID) return;
  if (message.author.bot) return;

  const member = message.member;
  if (!member) return;

  if (member.roles.cache.has(ROLE_ID)) {
    activeUserIds.add(message.author.id);
  }
});

async function postWeeklyReport() {
  const guild = client.guilds.cache.get(GUILD_ID);
  if (!guild) {
    logger.error("Guild not found for weekly report");
    return;
  }

  const channel = guild.channels.cache.get(CHANNEL_ID);
  if (!channel || !channel.isTextBased()) {
    logger.error("Report channel not found or not text-based");
    return;
  }

  await guild.members.fetch();

  const roleMembers = guild.roles.cache.get(ROLE_ID)?.members;
  if (!roleMembers) {
    logger.error("Role not found");
    return;
  }

  const active: string[] = [];
  const inactive: string[] = [];

  for (const [id, member] of roleMembers) {
    if (activeUserIds.has(id)) {
      active.push(member.displayName);
    } else {
      inactive.push(member.displayName);
    }
  }

  const lines: string[] = ["📊 **Wöchentlicher Aktivitätsbericht**\n"];

  if (active.length > 0) {
    lines.push("✅ **Aktiv:**");
    for (const name of active) lines.push(`• ${name}`);
  } else {
    lines.push("✅ **Aktiv:** —");
  }

  lines.push("");

  if (inactive.length > 0) {
    lines.push("❌ **Inaktiv:**");
    for (const name of inactive) lines.push(`• ${name}`);
  } else {
    lines.push("❌ **Inaktiv:** —");
  }

  await channel.send(lines.join("\n"));
  logger.info(
    { active: active.length, inactive: inactive.length },
    "Weekly report posted",
  );

  activeUserIds.clear();
}

export async function startBot() {
  const token = process.env["DISCORD_TOKEN"];
  const clientId = process.env["DISCORD_CLIENT_ID"];

  if (!token || !clientId) {
    logger.error("DISCORD_TOKEN and DISCORD_CLIENT_ID must be set");
    return;
  }

  const rest = new REST().setToken(token);
  await rest.put(Routes.applicationGuildCommands(clientId, GUILD_ID), {
    body: [],
  });
  await rest.put(Routes.applicationCommands(clientId), { body: [] });

  cron.schedule("0 0 * * 0", postWeeklyReport, { timezone: "Europe/Berlin" });
  logger.info("Weekly report cron scheduled (Sunday 00:00 Europe/Berlin)");

  await client.login(token);
}

export { client };
