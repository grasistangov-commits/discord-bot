import {
  Client,
  GatewayIntentBits,
  Partials,
  REST,
  Routes,
  SlashCommandBuilder,
  Collection,
  EmbedBuilder,
  Colors,
  PermissionFlagsBits,
  ActivityType,
  type ChatInputCommandInteraction,
} from "discord.js";
import cron from "node-cron";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { logger } from "./logger";

const GUILD_ID = "1208691436338548746";
const ROLE_ID = "1208691436422438970";
const REPORT_CHANNEL_ID = "1500429709534691398";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_PATH = path.join(__dirname, "..", "..", "data.json");

interface BotData {
  activity: Record<string, number>;
  whitelist: string[];
}

function loadData(): BotData {
  try {
    if (fs.existsSync(DATA_PATH)) {
      return JSON.parse(fs.readFileSync(DATA_PATH, "utf-8")) as BotData;
    }
  } catch (err) {
    logger.error({ err }, "Failed to load data.json");
  }
  return { activity: {}, whitelist: [] };
}

function saveData(data: BotData): void {
  try {
    fs.writeFileSync(DATA_PATH, JSON.stringify(data, null, 2), "utf-8");
  } catch (err) {
    logger.error({ err }, "Failed to save data.json");
  }
}

const MS_PER_DAY = 1000 * 60 * 60 * 24;

function daysSince(ts: number): number {
  return Math.floor((Date.now() - ts) / MS_PER_DAY);
}

function warnStatus(days: number): string {
  if (days < 7) return "✅ Aktiv";
  if (days < 14) return "⚠️ Inaktiv (>7 Tage)";
  if (days < 21) return "🔶 Inaktiv (>14 Tage)";
  return "🔴 Inaktiv (>21 Tage)";
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.MessageContent,
  ],
  partials: [Partials.Message, Partials.Channel],
});

interface Command {
  data: SlashCommandBuilder;
  execute: (interaction: ChatInputCommandInteraction) => Promise<void>;
}

const commands: Command[] = [
  {
    data: new SlashCommandBuilder()
      .setName("test")
      .setDescription("Prüft ob der Bot korrekt eingerichtet ist")
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild) as SlashCommandBuilder,

    async execute(interaction) {
      await interaction.deferReply({ ephemeral: true });

      const guild = client.guilds.cache.get(GUILD_ID);
      const role = guild?.roles.cache.get(ROLE_ID);
      const channel = guild?.channels.cache.get(REPORT_CHANNEL_ID);
      const data = loadData();

      const ok = (v: boolean) => (v ? "✅" : "❌");

      const embed = new EmbedBuilder()
        .setTitle("🔧 Bot Konfigurationstest")
        .setColor(guild && role && channel ? Colors.Green : Colors.Red)
        .addFields(
          {
            name: "Status",
            value: guild && role && channel
              ? "✅ Bot ist korrekt eingerichtet"
              : "❌ Konfigurationsfehler gefunden",
          },
          {
            name: "Server",
            value: `${ok(!!guild)} ${guild?.name ?? `ID \`${GUILD_ID}\``}`,
            inline: true,
          },
          {
            name: "Activity Rolle",
            value: `${ok(!!role)} ${role ? `@${role.name}` : `ID \`${ROLE_ID}\``}`,
            inline: true,
          },
          {
            name: "Report Channel",
            value: `${ok(!!channel)} ${channel ? `<#${REPORT_CHANNEL_ID}>` : `ID \`${REPORT_CHANNEL_ID}\``}`,
            inline: true,
          },
          {
            name: "Activity Tracking",
            value: `${ok(true)} Aktiv – ${Object.keys(data.activity).length} User gespeichert`,
            inline: true,
          },
          {
            name: "Whitelist",
            value: `${ok(true)} ${data.whitelist.length} User whitelisted`,
            inline: true,
          },
        )
        .setFooter({ text: "Auto Activity System" })
        .setTimestamp();

      await interaction.editReply({ embeds: [embed] });
    },
  },

  {
    data: new SlashCommandBuilder()
      .setName("whitelist")
      .setDescription("User aus dem Activity Report ausschließen oder einschließen")
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
      .addSubcommand((sub) =>
        sub
          .setName("add")
          .setDescription("User zur Whitelist hinzufügen")
          .addUserOption((opt) =>
            opt.setName("user").setDescription("User").setRequired(true),
          ),
      )
      .addSubcommand((sub) =>
        sub
          .setName("remove")
          .setDescription("User von der Whitelist entfernen")
          .addUserOption((opt) =>
            opt.setName("user").setDescription("User").setRequired(true),
          ),
      )
      .addSubcommand((sub) =>
        sub.setName("list").setDescription("Alle whitelisteten User anzeigen"),
      ) as SlashCommandBuilder,

    async execute(interaction) {
      const sub = interaction.options.getSubcommand();
      const data = loadData();

      if (sub === "list") {
        const embed = new EmbedBuilder()
          .setTitle("🚫 Whitelist")
          .setColor(Colors.Blurple)
          .setDescription(
            data.whitelist.length > 0
              ? data.whitelist.map((id) => `• <@${id}>`).join("\n")
              : "Whitelist ist leer.",
          )
          .setFooter({ text: "Auto Activity System" })
          .setTimestamp();

        await interaction.reply({ embeds: [embed], ephemeral: true });
        return;
      }

      const user = interaction.options.getUser("user", true);

      if (sub === "add") {
        if (!data.whitelist.includes(user.id)) {
          data.whitelist.push(user.id);
          saveData(data);
        }
        const embed = new EmbedBuilder()
          .setTitle("✅ Whitelist aktualisiert")
          .setColor(Colors.Green)
          .setDescription(`<@${user.id}> wurde zur Whitelist hinzugefügt und wird nicht mehr getrackt.`)
          .setFooter({ text: "Auto Activity System" })
          .setTimestamp();
        await interaction.reply({ embeds: [embed], ephemeral: true });
      } else {
        data.whitelist = data.whitelist.filter((id) => id !== user.id);
        saveData(data);
        const embed = new EmbedBuilder()
          .setTitle("✅ Whitelist aktualisiert")
          .setColor(Colors.Green)
          .setDescription(`<@${user.id}> wurde von der Whitelist entfernt und wird wieder getrackt.`)
          .setFooter({ text: "Auto Activity System" })
          .setTimestamp();
        await interaction.reply({ embeds: [embed], ephemeral: true });
      }
    },
  },

  {
    data: new SlashCommandBuilder()
      .setName("lookup")
      .setDescription("Aktuelle Aktivität aller Mitglieder mit der Tracking-Rolle")
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild) as SlashCommandBuilder,

    async execute(interaction) {
      await interaction.deferReply({ ephemeral: true });

      const guild = client.guilds.cache.get(GUILD_ID);
      if (!guild) {
        await interaction.editReply("❌ Server nicht gefunden.");
        return;
      }

      await guild.members.fetch();

      const role = guild.roles.cache.get(ROLE_ID);
      if (!role) {
        await interaction.editReply("❌ Activity-Rolle nicht gefunden.");
        return;
      }

      const data = loadData();
      const now = Date.now();
      const sevenDays = 7 * MS_PER_DAY;

      const activeLines: string[] = [];
      const inactiveLines: string[] = [];

      for (const [id, member] of role.members) {
        if (data.whitelist.includes(id)) continue;

        const lastTs = data.activity[id];
        const lastActive = lastTs
          ? `<t:${Math.floor(lastTs / 1000)}:R>`
          : "Nie";
        const days = lastTs ? daysSince(lastTs) : 999;
        const status = warnStatus(days);

        const line = `• ${member.displayName} — zuletzt: ${lastActive} ${status}`;

        if (lastTs && now - lastTs < sevenDays) {
          activeLines.push(line);
        } else {
          inactiveLines.push(line);
        }
      }

      const embed = new EmbedBuilder()
        .setTitle("📊 Activity Lookup")
        .setColor(Colors.Blurple)
        .addFields(
          {
            name: `✅ Aktiv (${activeLines.length})`,
            value: activeLines.length > 0 ? activeLines.join("\n") : "—",
          },
          {
            name: `❌ Inaktiv (${inactiveLines.length})`,
            value: inactiveLines.length > 0 ? inactiveLines.join("\n") : "—",
          },
        )
        .setFooter({ text: "Auto Activity System" })
        .setTimestamp();

      await interaction.editReply({ embeds: [embed] });
    },
  },
];

const commandCollection = new Collection<string, Command>();
for (const command of commands) {
  commandCollection.set(command.data.name, command);
}

client.on("clientReady", (readyClient) => {
  readyClient.user.setActivity("Byte-V Discord", { type: ActivityType.Watching });
  logger.info({ tag: readyClient.user.tag }, "Discord bot ready");
});

client.on("messageCreate", (message) => {
  if (message.guildId !== GUILD_ID) return;
  if (message.author.bot) return;

  const member = message.member;
  if (!member) return;

  if (!member.roles.cache.has(ROLE_ID)) return;

  const data = loadData();

  if (data.whitelist.includes(message.author.id)) return;

  data.activity[message.author.id] = Date.now();
  saveData(data);
});

client.on("interactionCreate", async (interaction) => {
  if (!interaction.isChatInputCommand()) return;

  const command = commandCollection.get(interaction.commandName);
  if (!command) return;

  try {
    await command.execute(interaction);
  } catch (err) {
    logger.error({ err, command: interaction.commandName }, "Command error");
    const payload = {
      embeds: [
        new EmbedBuilder()
          .setColor(Colors.Red)
          .setDescription("❌ Ein Fehler ist aufgetreten."),
      ],
      ephemeral: true,
    };
    if (interaction.replied || interaction.deferred) {
      await interaction.followUp(payload);
    } else {
      await interaction.reply(payload);
    }
  }
});

async function postWeeklyReport() {
  const guild = client.guilds.cache.get(GUILD_ID);
  if (!guild) {
    logger.error("Guild not found for weekly report");
    return;
  }

  const channel = guild.channels.cache.get(REPORT_CHANNEL_ID);
  if (!channel || !channel.isTextBased()) {
    logger.error("Report channel not found or not text-based");
    return;
  }

  await guild.members.fetch();

  const role = guild.roles.cache.get(ROLE_ID);
  if (!role) {
    logger.error("Activity role not found");
    return;
  }

  const data = loadData();
  const now = Date.now();
  const sevenDays = 7 * MS_PER_DAY;

  const active: string[] = [];
  const inactive: string[] = [];

  for (const [id, member] of role.members) {
    if (data.whitelist.includes(id)) continue;

    const lastTs = data.activity[id];
    if (lastTs && now - lastTs < sevenDays) {
      active.push(member.displayName);
    } else {
      inactive.push(member.displayName);
    }
  }

  const embed = new EmbedBuilder()
    .setTitle("📊 Weekly Activity Report")
    .setColor(Colors.Blurple)
    .addFields(
      {
        name: `✅ Aktiv (${active.length})`,
        value: active.length > 0 ? active.map((n) => `• ${n}`).join("\n") : "—",
      },
      {
        name: `❌ Inaktiv (${inactive.length})`,
        value: inactive.length > 0 ? inactive.map((n) => `• ${n}`).join("\n") : "—",
      },
    )
    .setFooter({ text: "Auto Activity System" })
    .setTimestamp();

  await channel.send({ embeds: [embed] });
  logger.info({ active: active.length, inactive: inactive.length }, "Weekly report posted");
}

export async function startBot() {
  const token = process.env["DISCORD_TOKEN"];
  const clientId = process.env["DISCORD_CLIENT_ID"];

  if (!token || !clientId) {
    logger.error("DISCORD_TOKEN and DISCORD_CLIENT_ID must be set");
    return;
  }

  const rest = new REST().setToken(token);
  await rest.put(Routes.applicationCommands(clientId), { body: [] });
  await rest.put(Routes.applicationGuildCommands(clientId, GUILD_ID), {
    body: commands.map((c) => c.data.toJSON()),
  });
  logger.info("Slash commands registered");

  cron.schedule("0 0 * * 0", postWeeklyReport, { timezone: "Europe/Berlin" });
  logger.info("Weekly report cron scheduled (Sunday 00:00 Europe/Berlin)");

  await client.login(token);
}

export { client };
