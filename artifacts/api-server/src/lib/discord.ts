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
  ActivityType,
  type ChatInputCommandInteraction,
  type Guild,
  type GuildMember,
} from "discord.js";
import cron from "node-cron";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { logger } from "./logger";

const GUILD_ID = "1208691436338548746";
const ROLE_ID = "1208691436422438970";
const REPORT_CHANNEL_ID = "1500429709534691398";
const WARN_CHANNEL_ID = "1208691437173215256";
const OWNER_ID = "972882833079156796";
const WARN_COLOR = 0x5d00a8;

const AFK_CHANNEL_IDS = [
  "1208691438817116231",
  "1444402927769882855",
  "1495512863530553414",
];

const REQUIRED_MESSAGES = 5;
const REQUIRED_VOICE_MINUTES = 30;

const COMMAND_ROLES = [
  "1208691436481028138",
  "1208691436481028141",
  "1208691436481028143",
  "1208691436481028144",
  "1500425919087513690",
];

const WHITELIST_ROLES = [
  "1500425919087513690",
  "1208691436481028144",
];

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_PATH = path.join(__dirname, "..", "..", "data.json");

interface UserActivity {
  messages: number;
  voiceMinutes: number;
}

interface BotData {
  activity: Record<string, UserActivity>;
  whitelist: string[];
  warns: Record<string, number>;
}

function loadData(): BotData {
  try {
    if (fs.existsSync(DATA_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(DATA_PATH, "utf-8")) as Record<string, unknown>;
      const rawActivity = (parsed["activity"] ?? {}) as Record<string, unknown>;
      const activity: Record<string, UserActivity> = {};
      for (const [id, val] of Object.entries(rawActivity)) {
        if (typeof val === "number") {
          activity[id] = { messages: 0, voiceMinutes: 0 };
        } else {
          activity[id] = val as UserActivity;
        }
      }
      return {
        activity,
        whitelist: (parsed["whitelist"] as string[]) ?? [],
        warns: (parsed["warns"] as Record<string, number>) ?? {},
      };
    }
  } catch (err) {
    logger.error({ err }, "Failed to load data.json");
  }
  return { activity: {}, whitelist: [], warns: {} };
}

function saveData(data: BotData): void {
  try {
    fs.writeFileSync(DATA_PATH, JSON.stringify(data, null, 2), "utf-8");
  } catch (err) {
    logger.error({ err }, "Failed to save data.json");
  }
}

function isActive(activity: UserActivity | undefined): boolean {
  if (!activity) return false;
  return activity.messages >= REQUIRED_MESSAGES || activity.voiceMinutes >= REQUIRED_VOICE_MINUTES;
}

function activitySummary(activity: UserActivity | undefined): string {
  const msgs = activity?.messages ?? 0;
  const mins = Math.floor(activity?.voiceMinutes ?? 0);
  return `${msgs}/${REQUIRED_MESSAGES} Nachrichten • ${mins}/${REQUIRED_VOICE_MINUTES} Min. Voice`;
}

function hasAnyRole(interaction: ChatInputCommandInteraction, roleIds: string[]): boolean {
  const member = interaction.member as GuildMember | null;
  if (!member) return false;
  return roleIds.some((id) => member.roles.cache.has(id));
}

function noPermissionEmbed(): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(Colors.Red)
    .setTitle("❌ Keine Berechtigung")
    .setDescription("Du hast keine Berechtigung diesen Befehl zu verwenden.")
    .setFooter({ text: "Auto Activity System" })
    .setTimestamp();
}

const MS_PER_DAY = 1000 * 60 * 60 * 24;

function warnLabel(activity: UserActivity | undefined): string {
  if (isActive(activity)) return "✅ Aktiv";
  const msgs = activity?.messages ?? 0;
  const mins = Math.floor(activity?.voiceMinutes ?? 0);
  if (msgs === 0 && mins === 0) return "🔴 Inaktiv (keine Aktivität)";
  return "⚠️ Inaktiv (Schwellwert nicht erreicht)";
}

async function sendWarnEmbed(
  guild: Guild,
  userId: string,
  warnedById: string,
  warnLevel: number,
  reason = "Inaktivität",
): Promise<void> {
  const channel = guild.channels.cache.get(WARN_CHANNEL_ID);
  if (!channel?.isTextBased()) return;

  const member = guild.members.cache.get(userId);
  const warnedBy = guild.members.cache.get(warnedById);

  const embed = new EmbedBuilder()
    .setTitle("Team Warn")
    .setColor(WARN_COLOR)
    .addFields(
      {
        name: "👤 User",
        value: member ? `<@${userId}> (${member.user.username})` : `<@${userId}>`,
        inline: false,
      },
      {
        name: "🔨 Verwarnt von",
        value: warnedBy
          ? `<@${warnedById}> (${warnedBy.user.username})`
          : `<@${warnedById}>`,
        inline: false,
      },
      {
        name: "🔴 Warnstufe",
        value: `${warnLevel}/3`,
        inline: false,
      },
      {
        name: "📋 Grund",
        value: reason,
        inline: false,
      },
      {
        name: "📅 Datum",
        value: `<t:${Math.floor(Date.now() / 1000)}:F>`,
        inline: false,
      },
    )
    .setFooter({ text: "Teamleitung" })
    .setTimestamp();

  await channel.send({ embeds: [embed] });
}

async function sendUnwarnEmbed(
  guild: Guild,
  userId: string,
  removedById: string,
  oldLevel: number,
): Promise<void> {
  const channel = guild.channels.cache.get(WARN_CHANNEL_ID);
  if (!channel?.isTextBased()) return;

  const member = guild.members.cache.get(userId);
  const removedBy = guild.members.cache.get(removedById);

  const embed = new EmbedBuilder()
    .setTitle("Warnung entfernt")
    .setColor(WARN_COLOR)
    .addFields(
      {
        name: "👤 User",
        value: member ? `<@${userId}> (${member.user.username})` : `<@${userId}>`,
        inline: false,
      },
      {
        name: "✅ Entfernt von",
        value: removedBy
          ? `<@${removedById}> (${removedBy.user.username})`
          : `<@${removedById}>`,
        inline: false,
      },
      {
        name: "⚠️ Alte Warnstufe",
        value: `${oldLevel}/3`,
        inline: false,
      },
      {
        name: "🟢 Neue Warnstufe",
        value: "0/3",
        inline: false,
      },
      {
        name: "📋 Grund",
        value: "Kein Grund angegeben",
        inline: false,
      },
      {
        name: "📅 Datum",
        value: `<t:${Math.floor(Date.now() / 1000)}:F>`,
        inline: false,
      },
    )
    .setFooter({ text: "Teamleitung" })
    .setTimestamp();

  await channel.send({ embeds: [embed] });
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.MessageContent,
  ],
  partials: [Partials.Message, Partials.Channel],
});

const voiceJoinMap = new Map<string, number>();

interface Command {
  data: SlashCommandBuilder;
  execute: (interaction: ChatInputCommandInteraction) => Promise<void>;
}

const commands: Command[] = [
  {
    data: new SlashCommandBuilder()
      .setName("test")
      .setDescription("Prüft ob der Bot korrekt eingerichtet ist") as SlashCommandBuilder,

    async execute(interaction) {
      if (!hasAnyRole(interaction, COMMAND_ROLES)) {
        await interaction.reply({ embeds: [noPermissionEmbed()], ephemeral: true });
        return;
      }

      await interaction.deferReply({ ephemeral: true });

      const guild = client.guilds.cache.get(GUILD_ID);
      const role = guild?.roles.cache.get(ROLE_ID);
      const reportChannel = guild?.channels.cache.get(REPORT_CHANNEL_ID);
      const warnChannel = guild?.channels.cache.get(WARN_CHANNEL_ID);
      const data = loadData();

      const ok = (v: boolean) => (v ? "✅" : "❌");
      const allOk = !!(guild && role && reportChannel && warnChannel);

      const statusEmbed = new EmbedBuilder()
        .setTitle("🔧 Bot Konfigurationstest")
        .setColor(allOk ? Colors.Green : Colors.Red)
        .addFields(
          {
            name: "Status",
            value: allOk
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
            value: `${ok(!!reportChannel)} ${reportChannel ? `<#${REPORT_CHANNEL_ID}>` : `ID \`${REPORT_CHANNEL_ID}\``}`,
            inline: true,
          },
          {
            name: "Warn Channel",
            value: `${ok(!!warnChannel)} ${warnChannel ? `<#${WARN_CHANNEL_ID}>` : `ID \`${WARN_CHANNEL_ID}\``}`,
            inline: true,
          },
          {
            name: "Activity Tracking",
            value: `✅ Aktiv – ${Object.keys(data.activity).length} User gespeichert`,
            inline: true,
          },
          {
            name: "Whitelist",
            value: `✅ ${data.whitelist.length} User whitelisted`,
            inline: true,
          },
          {
            name: "Aktivitätsschwellwert",
            value: `📩 ${REQUIRED_MESSAGES} Nachrichten **oder** 🎙️ ${REQUIRED_VOICE_MINUTES} Min. Voice`,
            inline: false,
          },
        )
        .setFooter({ text: "Auto Activity System" })
        .setTimestamp();

      await interaction.editReply({ embeds: [statusEmbed] });

      if (!guild) return;

      await guild.members.fetch();

      data.warns[OWNER_ID] = 1;
      saveData(data);
      await sendWarnEmbed(guild, OWNER_ID, interaction.user.id, 1, "Bottest");

      await new Promise((resolve) => setTimeout(resolve, 3000));

      data.warns[OWNER_ID] = 0;
      saveData(data);
      await sendUnwarnEmbed(guild, OWNER_ID, interaction.user.id, 1);
    },
  },

  {
    data: new SlashCommandBuilder()
      .setName("whitelist")
      .setDescription("User aus dem Activity Report ausschließen oder einschließen")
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
      if (!hasAnyRole(interaction, WHITELIST_ROLES)) {
        await interaction.reply({ embeds: [noPermissionEmbed()], ephemeral: true });
        return;
      }

      const sub = interaction.options.getSubcommand();
      const data = loadData();

      if (sub === "list") {
        const embed = new EmbedBuilder()
          .setTitle("🚫 Whitelist")
          .setColor(WARN_COLOR)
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
          .setColor(WARN_COLOR)
          .setDescription(`<@${user.id}> wurde zur Whitelist hinzugefügt und wird nicht mehr getrackt.`)
          .setFooter({ text: "Auto Activity System" })
          .setTimestamp();
        await interaction.reply({ embeds: [embed], ephemeral: true });
      } else {
        data.whitelist = data.whitelist.filter((id) => id !== user.id);
        saveData(data);
        const embed = new EmbedBuilder()
          .setTitle("✅ Whitelist aktualisiert")
          .setColor(WARN_COLOR)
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
      .setDescription("Aktuelle Aktivität aller Mitglieder mit der Tracking-Rolle") as SlashCommandBuilder,

    async execute(interaction) {
      if (!hasAnyRole(interaction, COMMAND_ROLES)) {
        await interaction.reply({ embeds: [noPermissionEmbed()], ephemeral: true });
        return;
      }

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
      const activeLines: string[] = [];
      const inactiveLines: string[] = [];

      for (const [id, member] of role.members) {
        if (data.whitelist.includes(id)) continue;

        const activity = data.activity[id];
        const active = isActive(activity);
        const warnLevel = data.warns[id] ?? 0;
        const warnStr = warnLevel > 0 ? ` 🔴 Warn ${warnLevel}/3` : "";
        const summary = activitySummary(activity);

        const line = `• **${member.displayName}** — ${summary}${warnStr}`;

        if (active) {
          activeLines.push(line);
        } else {
          inactiveLines.push(line);
        }
      }

      const embed = new EmbedBuilder()
        .setTitle("📊 Activity Lookup")
        .setColor(WARN_COLOR)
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
        .setFooter({ text: `Aktiv = ${REQUIRED_MESSAGES} Nachrichten oder ${REQUIRED_VOICE_MINUTES} Min. Voice` })
        .setTimestamp();

      await interaction.editReply({ embeds: [embed] });
    },
  },

  {
    data: new SlashCommandBuilder()
      .setName("activity")
      .setDescription("Zeigt deinen eigenen Aktivitätsstatus dieser Woche") as SlashCommandBuilder,

    async execute(interaction) {
      const member = interaction.member as GuildMember | null;
      if (!member || !member.roles.cache.has(ROLE_ID)) {
        await interaction.reply({ embeds: [noPermissionEmbed()], ephemeral: true });
        return;
      }

      const data = loadData();
      const userId = interaction.user.id;
      const activity = data.activity[userId];
      const warnLevel = data.warns[userId] ?? 0;

      const msgs = activity?.messages ?? 0;
      const storedMins = activity?.voiceMinutes ?? 0;
      const activeSessionJoin = voiceJoinMap.get(userId);
      const activeSessionMins = activeSessionJoin
        ? (Date.now() - activeSessionJoin) / (1000 * 60)
        : 0;
      const mins = Math.floor(storedMins + activeSessionMins);
      const active = msgs >= REQUIRED_MESSAGES || mins >= REQUIRED_VOICE_MINUTES;

      const embed = new EmbedBuilder()
        .setTitle("📊 Deine Aktivität")
        .setColor(active ? Colors.Green : WARN_COLOR)
        .setThumbnail(interaction.user.displayAvatarURL())
        .addFields(
          {
            name: "📩 Nachrichten",
            value: `${msgs} / ${REQUIRED_MESSAGES} ${msgs >= REQUIRED_MESSAGES ? "✅" : "❌"}`,
            inline: true,
          },
          {
            name: "🎙️ Voice-Zeit",
            value: `${mins} / ${REQUIRED_VOICE_MINUTES} Min. ${mins >= REQUIRED_VOICE_MINUTES ? "✅" : "❌"}`,
            inline: true,
          },
          {
            name: "📋 Status",
            value: active ? "✅ Aktiv" : "❌ Inaktiv",
            inline: true,
          },
          {
            name: "🔴 Warnstufe",
            value: `${warnLevel}/3`,
            inline: true,
          },
        )
        .setFooter({ text: `Aktiv = ${REQUIRED_MESSAGES} Nachrichten oder ${REQUIRED_VOICE_MINUTES} Min. Voice` })
        .setTimestamp();

      await interaction.reply({ embeds: [embed], ephemeral: true });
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

  const guild = readyClient.guilds.cache.get(GUILD_ID);
  if (guild) {
    const data = loadData();
    guild.channels.cache.forEach((channel) => {
      if (!channel.isVoiceBased()) return;
      if (AFK_CHANNEL_IDS.includes(channel.id)) return;
      channel.members.forEach((member) => {
        if (member.user.bot) return;
        if (!member.roles.cache.has(ROLE_ID)) return;
        if (data.whitelist.includes(member.id)) return;
        voiceJoinMap.set(member.id, Date.now());
        logger.info({ userId: member.id }, "Voice session restored on startup");
      });
    });
  }
});

client.on("messageCreate", (message) => {
  logger.info({ guildId: message.guildId, authorId: message.author.id }, "messageCreate fired");
  if (message.guildId !== GUILD_ID) { logger.info("skip: wrong guild"); return; }
  if (message.author.bot) { logger.info("skip: bot"); return; }

  const member = message.member;
  if (!member) { logger.info("skip: no member"); return; }

  const hasRole = member.roles.cache.has(ROLE_ID);
  logger.info({ userId: member.id, hasRole, roles: [...member.roles.cache.keys()] }, "role check");
  if (!hasRole) return;

  const data = loadData();
  if (data.whitelist.includes(message.author.id)) { logger.info("skip: whitelisted"); return; }

  if (!data.activity[message.author.id]) {
    data.activity[message.author.id] = { messages: 0, voiceMinutes: 0 };
  }
  data.activity[message.author.id]!.messages += 1;
  saveData(data);
  logger.info({ userId: message.author.id, messages: data.activity[message.author.id]!.messages }, "message counted");
});

client.on("voiceStateUpdate", (oldState, newState) => {
  logger.info({ userId: newState.id, oldChannel: oldState.channelId, newChannel: newState.channelId }, "voiceStateUpdate fired");
  if (newState.guild.id !== GUILD_ID) { logger.info("skip: wrong guild"); return; }

  const userId = newState.id;
  const member = newState.member;
  if (!member || member.user.bot) { logger.info("skip: no member or bot"); return; }

  const hasRole = member.roles.cache.has(ROLE_ID);
  logger.info({ userId, hasRole, roles: [...member.roles.cache.keys()] }, "voice role check");
  if (!hasRole) return;

  const data = loadData();
  if (data.whitelist.includes(userId)) { logger.info("skip: whitelisted"); return; }

  const wasTracked =
    !!oldState.channelId && !AFK_CHANNEL_IDS.includes(oldState.channelId);
  const isTracked =
    !!newState.channelId && !AFK_CHANNEL_IDS.includes(newState.channelId);

  if (!wasTracked && isTracked) {
    voiceJoinMap.set(userId, Date.now());
  } else if (wasTracked && !isTracked) {
    const joinedAt = voiceJoinMap.get(userId);
    if (joinedAt) {
      const minutes = (Date.now() - joinedAt) / (1000 * 60);
      if (!data.activity[userId]) {
        data.activity[userId] = { messages: 0, voiceMinutes: 0 };
      }
      data.activity[userId]!.voiceMinutes += minutes;
      saveData(data);
      voiceJoinMap.delete(userId);
    }
  }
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

function flushVoiceTimes(data: BotData): void {
  const now = Date.now();
  for (const [userId, joinedAt] of voiceJoinMap.entries()) {
    const minutes = (now - joinedAt) / (1000 * 60);
    if (!data.activity[userId]) {
      data.activity[userId] = { messages: 0, voiceMinutes: 0 };
    }
    data.activity[userId]!.voiceMinutes += minutes;
    voiceJoinMap.set(userId, now);
  }
}

async function sendInactivityDMs(guild: Guild, role: Awaited<ReturnType<typeof guild.roles.cache.get>>) {
  if (!role) return;

  const data = loadData();

  for (const [id, member] of role.members) {
    if (data.whitelist.includes(id)) continue;
    if (isActive(data.activity[id])) continue;

    try {
      const dmEmbed = new EmbedBuilder()
        .setTitle("⚠️ Inaktivitätserinnerung")
        .setColor(WARN_COLOR)
        .setDescription(
          `Hallo **${member.displayName}**,\n\ndu wirst diese Woche als **inaktiv** eingestuft.\n\nUm eine Verwarnung zu vermeiden, erfülle bis Montag 00:00 Uhr eine der folgenden Bedingungen:\n\n📩 Mindestens **${REQUIRED_MESSAGES} Nachrichten** senden\n🎙️ Mindestens **${REQUIRED_VOICE_MINUTES} Minuten** in einem Sprachkanal (kein AFK) aktiv sein`,
        )
        .addFields({
          name: "📊 Dein aktueller Stand",
          value: activitySummary(data.activity[id]),
        })
        .setFooter({ text: "Auto Activity System" })
        .setTimestamp();

      await member.send({ embeds: [dmEmbed] });
    } catch {
      logger.warn({ userId: id }, "Could not send DM (DMs likely disabled)");
    }
  }
}

async function postWeeklyReport() {
  const guild = client.guilds.cache.get(GUILD_ID);
  if (!guild) {
    logger.error("Guild not found for weekly report");
    return;
  }

  const reportChannel = guild.channels.cache.get(REPORT_CHANNEL_ID);
  if (!reportChannel?.isTextBased()) {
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
  flushVoiceTimes(data);

  const active: string[] = [];
  const inactive: string[] = [];
  const botId = client.user!.id;

  for (const [id, member] of role.members) {
    if (data.whitelist.includes(id)) continue;

    const activity = data.activity[id];
    const memberActive = isActive(activity);

    if (memberActive) {
      active.push(`${member.displayName} *(${activitySummary(activity)})*`);

      const currentWarn = data.warns[id] ?? 0;
      if (currentWarn > 0) {
        data.warns[id] = 0;
        saveData(data);
        await sendUnwarnEmbed(guild, id, botId, currentWarn);
      }
    } else {
      inactive.push(`${member.displayName} *(${activitySummary(activity)})*`);

      const currentWarn = data.warns[id] ?? 0;
      if (currentWarn < 3) {
        const newWarn = currentWarn + 1;
        data.warns[id] = newWarn;
        saveData(data);
        await sendWarnEmbed(guild, id, botId, newWarn);
      }
    }
  }

  for (const id of Object.keys(data.activity)) {
    data.activity[id] = { messages: 0, voiceMinutes: 0 };
  }
  saveData(data);

  const embed = new EmbedBuilder()
    .setTitle("📊 Weekly Activity Report")
    .setColor(WARN_COLOR)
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
    .setFooter({ text: `Aktiv = ${REQUIRED_MESSAGES} Nachrichten oder ${REQUIRED_VOICE_MINUTES} Min. Voice` })
    .setTimestamp();

  await reportChannel.send({ embeds: [embed] });
  logger.info({ active: active.length, inactive: inactive.length }, "Weekly report posted");
}

async function runSundayDMCheck() {
  const guild = client.guilds.cache.get(GUILD_ID);
  if (!guild) return;

  await guild.members.fetch();

  const role = guild.roles.cache.get(ROLE_ID);
  await sendInactivityDMs(guild, role);
  logger.info("Sunday DM inactivity reminders sent");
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

  cron.schedule("0 0 * * 0", runSundayDMCheck, { timezone: "Europe/Berlin" });
  logger.info("Sunday DM check scheduled (Sunday 00:00 Europe/Berlin)");

  cron.schedule("0 0 * * 1", postWeeklyReport, { timezone: "Europe/Berlin" });
  logger.info("Weekly report cron scheduled (Monday 00:00 Europe/Berlin)");

  await client.login(token);
}

export { client };
