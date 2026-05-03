import {
  Client,
  GatewayIntentBits,
  Partials,
  REST,
  Routes,
  SlashCommandBuilder,
  Collection,
  PermissionFlagsBits,
  type ChatInputCommandInteraction,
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
const whitelistedUserIds = new Set<string>();

interface Command {
  data: SlashCommandBuilder;
  execute: (interaction: ChatInputCommandInteraction) => Promise<void>;
}

const commands: Command[] = [
  {
    data: new SlashCommandBuilder()
      .setName("test")
      .setDescription("Prüft ob alles korrekt eingestellt ist")
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild) as SlashCommandBuilder,
    async execute(interaction) {
      await interaction.deferReply({ ephemeral: true });

      const guild = client.guilds.cache.get(GUILD_ID);
      const guildOk = !!guild;

      const role = guild?.roles.cache.get(ROLE_ID);
      const roleOk = !!role;

      const channel = guild?.channels.cache.get(CHANNEL_ID);
      const channelOk = !!channel && channel.isTextBased();

      const lines = [
        "🔧 **Konfigurationstest**\n",
        `${guildOk ? "✅" : "❌"} Server gefunden: ${guildOk ? guild!.name : `ID \`${GUILD_ID}\``}`,
        `${roleOk ? "✅" : "❌"} Rolle gefunden: ${roleOk ? `@${role!.name}` : `ID \`${ROLE_ID}\``}`,
        `${channelOk ? "✅" : "❌"} Kanal gefunden: ${channelOk ? `<#${CHANNEL_ID}>` : `ID \`${CHANNEL_ID}\``}`,
        "",
        `📋 Mitglieder mit Rolle: **${role?.members.size ?? 0}**`,
        `👤 Aktiv diese Woche: **${activeUserIds.size}**`,
        `🚫 Whitelisted: **${whitelistedUserIds.size}**`,
      ];

      await interaction.editReply(lines.join("\n"));
    },
  },
  {
    data: new SlashCommandBuilder()
      .setName("whitelist")
      .setDescription("User aus dem Aktivitäts-Check entfernen oder hinzufügen")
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

      if (sub === "list") {
        if (whitelistedUserIds.size === 0) {
          await interaction.reply({
            content: "🚫 Whitelist ist leer.",
            ephemeral: true,
          });
          return;
        }
        const entries = [...whitelistedUserIds].map((id) => `<@${id}>`).join(", ");
        await interaction.reply({
          content: `🚫 **Whitelistete User:** ${entries}`,
          ephemeral: true,
        });
        return;
      }

      const user = interaction.options.getUser("user", true);

      if (sub === "add") {
        whitelistedUserIds.add(user.id);
        activeUserIds.delete(user.id);
        await interaction.reply({
          content: `✅ <@${user.id}> wurde zur Whitelist hinzugefügt und wird nicht mehr getrackt.`,
          ephemeral: true,
        });
      } else {
        whitelistedUserIds.delete(user.id);
        await interaction.reply({
          content: `✅ <@${user.id}> wurde von der Whitelist entfernt und wird wieder getrackt.`,
          ephemeral: true,
        });
      }
    },
  },
  {
    data: new SlashCommandBuilder()
      .setName("lookup")
      .setDescription("Aktuelle Aktivität aller Mitglieder mit der Tracking-Rolle anzeigen")
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild) as SlashCommandBuilder,
    async execute(interaction) {
      await interaction.deferReply({ ephemeral: true });

      const guild = client.guilds.cache.get(GUILD_ID);
      if (!guild) {
        await interaction.editReply("❌ Server nicht gefunden.");
        return;
      }

      await guild.members.fetch();

      const roleMembers = guild.roles.cache.get(ROLE_ID)?.members;
      if (!roleMembers) {
        await interaction.editReply("❌ Rolle nicht gefunden.");
        return;
      }

      const active: string[] = [];
      const inactive: string[] = [];
      const whitelisted: string[] = [];

      for (const [id, member] of roleMembers) {
        if (whitelistedUserIds.has(id)) {
          whitelisted.push(member.displayName);
        } else if (activeUserIds.has(id)) {
          active.push(member.displayName);
        } else {
          inactive.push(member.displayName);
        }
      }

      const lines: string[] = ["📊 **Aktivitäts-Übersicht (aktuelle Woche)**\n"];

      lines.push(
        active.length > 0
          ? `✅ **Aktiv (${active.length}):**\n${active.map((n) => `• ${n}`).join("\n")}`
          : "✅ **Aktiv:** —",
      );
      lines.push("");
      lines.push(
        inactive.length > 0
          ? `❌ **Inaktiv (${inactive.length}):**\n${inactive.map((n) => `• ${n}`).join("\n")}`
          : "❌ **Inaktiv:** —",
      );

      if (whitelisted.length > 0) {
        lines.push("");
        lines.push(`🚫 **Whitelisted (${whitelisted.length}):**\n${whitelisted.map((n) => `• ${n}`).join("\n")}`);
      }

      await interaction.editReply(lines.join("\n"));
    },
  },
];

const commandCollection = new Collection<string, Command>();
for (const command of commands) {
  commandCollection.set(command.data.name, command);
}

client.on("clientReady", (readyClient) => {
  logger.info({ tag: readyClient.user.tag }, "Discord bot ready");
});

client.on("messageCreate", (message) => {
  if (message.guildId !== GUILD_ID) return;
  if (message.author.bot) return;

  const member = message.member;
  if (!member) return;

  if (whitelistedUserIds.has(message.author.id)) return;

  if (member.roles.cache.has(ROLE_ID)) {
    activeUserIds.add(message.author.id);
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
    const msg = { content: "❌ Ein Fehler ist aufgetreten.", ephemeral: true };
    if (interaction.replied || interaction.deferred) {
      await interaction.followUp(msg);
    } else {
      await interaction.reply(msg);
    }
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
    if (whitelistedUserIds.has(id)) continue;
    if (activeUserIds.has(id)) {
      active.push(member.displayName);
    } else {
      inactive.push(member.displayName);
    }
  }

  const lines: string[] = ["📊 **Wöchentlicher Aktivitätsbericht**\n"];

  lines.push(
    active.length > 0
      ? `✅ **Aktiv:**\n${active.map((n) => `• ${n}`).join("\n")}`
      : "✅ **Aktiv:** —",
  );
  lines.push("");
  lines.push(
    inactive.length > 0
      ? `❌ **Inaktiv:**\n${inactive.map((n) => `• ${n}`).join("\n")}`
      : "❌ **Inaktiv:** —",
  );

  await channel.send(lines.join("\n"));
  logger.info({ active: active.length, inactive: inactive.length }, "Weekly report posted");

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
