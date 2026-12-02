import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  ActionRowBuilder, ButtonBuilder, ButtonInteraction, ButtonStyle, ChannelType, Client, EmbedBuilder, MessageFlags, PermissionFlagsBits,
} from 'discord.js';
import { getLinkedAccount } from './userStore';

/** Panel im Channel: ein Knopf, die Antwort darauf sieht nur, wer klickt. */
export const PANEL_BUTTON = 'panel:overview';

export interface PanelConfig {
  guildId: string;
  channelId: string;
  messageId: string;
}

const panelFile = () => path.join(path.dirname(process.env.USER_DATA_FILE || '/app/data/users.json'), 'panel.json');

export async function getPanel(): Promise<PanelConfig | null> {
  try {
    const value = JSON.parse(await readFile(panelFile(), 'utf8')) as PanelConfig;
    return value && value.guildId && value.channelId && value.messageId ? value : null;
  } catch {
    return null;
  }
}

async function savePanel(config: PanelConfig | null): Promise<void> {
  await mkdir(path.dirname(panelFile()), { recursive: true });
  const temporary = `${panelFile()}.tmp`;
  await writeFile(temporary, JSON.stringify(config), 'utf8');
  await rename(temporary, panelFile());
}

export function panelMessage() {
  const embed = new EmbedBuilder()
    .setTitle('Schulübersicht')
    .setColor('#5865f2')
    .setDescription('Klausuren, Hausaufgaben und unentschuldigte Fehlzeiten. Die Antwort sieht nur du.');
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(PANEL_BUTTON).setLabel('Meine Übersicht').setStyle(ButtonStyle.Primary)
  );
  return { embeds: [embed], components: [row] };
}

export function listGuilds(client: Client): Array<{ id: string; name: string }> {
  return [...client.guilds.cache.values()].map((g) => ({ id: g.id, name: g.name })).sort((a, b) => a.name.localeCompare(b.name, 'de'));
}

const NEEDED = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks];

/** Text channels in which the bot may post. */
export async function listChannels(client: Client, guildId: string): Promise<Array<{ id: string; name: string }>> {
  const guild = client.guilds.cache.get(guildId);
  if (!guild) throw new Error('Guild unbekannt');
  const channels = await guild.channels.fetch();
  const me = guild.members.me ?? (await guild.members.fetchMe());
  return [...channels.values()]
    .filter((c): c is NonNullable<typeof c> => !!c && c.type === ChannelType.GuildText && !!c.permissionsFor(me)?.has(NEEDED))
    .sort((a, b) => a.rawPosition - b.rawPosition)
    .map((c) => ({ id: c.id, name: c.name }));
}

async function deleteOld(client: Client, old: PanelConfig | null): Promise<void> {
  if (!old) return;
  try {
    const channel = await client.channels.fetch(old.channelId);
    if (channel?.isTextBased()) await channel.messages.delete(old.messageId);
  } catch {
    /* alte Nachricht schon weg */
  }
}

/** Posts the panel and removes the previous one (only one panel exists). */
export async function setPanel(client: Client, guildId: string, channelId: string): Promise<PanelConfig> {
  const allowed = await listChannels(client, guildId);
  if (!allowed.some((c) => c.id === channelId)) throw new Error('Channel nicht erlaubt');
  const channel = await client.channels.fetch(channelId);
  if (!channel || channel.type !== ChannelType.GuildText) throw new Error('Channel nicht gefunden');
  const old = await getPanel();
  const message = await channel.send({ ...panelMessage(), allowedMentions: { parse: [] } });
  const config = { guildId, channelId, messageId: message.id };
  await savePanel(config);
  await deleteOld(client, old);
  return config;
}

export async function removePanel(client: Client): Promise<void> {
  await deleteOld(client, await getPanel());
  await savePanel(null);
}

export interface Overview {
  linked: boolean;
  setup?: boolean;
  nextDay?: string | null;
  exams?: Array<{ date: string; subject: string; time: string | null }>;
  homework?: Array<{ subject: string; text: string }>;
  absences?: Array<{ date: string; reason: string }>;
}

const lines = (items: string[], empty: string) => (items.length ? items.join('\n').slice(0, 1000) : empty);

/** The private answer: three sections, absences in red when something is open. */
export function overviewEmbed(o: Overview): EmbedBuilder {
  const open = o.absences || [];
  return new EmbedBuilder()
    .setTitle('Deine Übersicht')
    .setColor(open.length ? '#e74c3c' : '#5865f2')
    .addFields(
      {
        name: 'Klausuren in den nächsten 14 Tagen',
        value: lines((o.exams || []).map((e) => `• ${e.date} · ${e.subject}${e.time ? `, ab ${e.time} Uhr` : ''}`), 'Keine.'),
      },
      {
        name: o.nextDay ? `Hausaufgaben für ${o.nextDay}` : 'Hausaufgaben',
        value: lines((o.homework || []).map((h) => `• ${h.subject}: ${h.text}`), 'Nichts offen.'),
      },
      {
        name: `Unentschuldigte Fehlzeiten (${open.length})`,
        value: lines(open.map((a) => `• ${a.date}${a.reason ? ` · ${a.reason}` : ''}`), 'Keine.'),
      }
    );
}

async function fetchOverview(userId: string): Promise<Overview> {
  const base = (process.env.SCHULASSISTENT_URL || '').replace(/\/$/, '');
  const token = process.env.NOTIFY_TOKEN;
  if (!base || !token) throw new Error('not configured');
  const response = await fetch(`${base}/internal/overview?userId=${encodeURIComponent(userId)}`, {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) throw new Error(`status ${response.status}`);
  return (await response.json()) as Overview;
}

export async function handlePanelButton(interaction: ButtonInteraction): Promise<void> {
  const site = (process.env.PUBLIC_BASE_URL || '').replace(/\/$/, '');
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    if (!(await getLinkedAccount(interaction.user.id))) {
      await interaction.editReply(`Du bist noch nicht angemeldet: ${site}/bot-settings`);
      return;
    }
    const overview = await fetchOverview(interaction.user.id);
    if (!overview.linked) {
      await interaction.editReply(`Du bist noch nicht im Schulassistenten angemeldet: ${site}/bot-settings`);
    } else if (overview.setup === false) {
      await interaction.editReply(`Richte dich zuerst auf der Website ein (Fächer und Stufe): ${site}/setup`);
    } else {
      await interaction.editReply({ embeds: [overviewEmbed(overview)] });
    }
  } catch {
    await interaction.editReply('Die Übersicht ist gerade nicht erreichbar. Versuch es gleich noch einmal.');
  }
}
