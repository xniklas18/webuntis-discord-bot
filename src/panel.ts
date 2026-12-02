import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  ActionRowBuilder, ButtonBuilder, ButtonInteraction, ButtonStyle, ChannelType, Client, EmbedBuilder, MessageFlags, PermissionFlagsBits,
  TextChannel,
} from 'discord.js';
import { Lesson } from 'webuntis';
import { getLinkedAccount } from './userStore';
import { isEigenverantwortlichesArbeiten } from './participants';
import { berlinTime, dayLabel, dayNumber } from './untisData';
import { subjectName, teacherName, untisTimeToTimeString } from './utils/untis';

/** Panel in the channel: shared EVA week on top, buttons below. Every answer to a button is private to the person who clicked. */
export const PANEL_PREFIX = 'panel:';

export const COLORS = {
  panel: '#6366f1',
  info: '#3b82f6',
  homework: '#f59e0b',
  good: '#22c55e',
  bad: '#ef4444',
} as const;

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

// --- EVA of the week (class timetable, shared by everyone) ---
let currentEva: Lesson[] | null = null;
let lastSignature = '';

const evaLessons = (lessons: Lesson[]): Lesson[] =>
  lessons
    .filter((l) => isEigenverantwortlichesArbeiten(l) && l.code !== 'cancelled')
    .sort((a, b) => a.date - b.date || a.startTime - b.startTime);

const signature = (eva: Lesson[] | null): string =>
  JSON.stringify((eva || []).map((l) => [l.date, l.startTime, l.endTime, l.su?.[0]?.name, l.te?.[0]?.orgid ?? l.te?.[0]?.name]));

/** EVA hours per day as embed fields. */
export function evaFields(eva: Lesson[] | null): Array<{ name: string; value: string }> {
  if (eva === null) return [{ name: 'Eigenverantwortliches Arbeiten', value: 'Wird geladen …' }];
  if (!eva.length) return [{ name: 'Eigenverantwortliches Arbeiten', value: 'Diese Woche keine EVA-Stunden.' }];
  const days = new Map<number, Lesson[]>();
  for (const l of eva) days.set(l.date, [...(days.get(l.date) || []), l]);
  return [...days].slice(0, 7).map(([date, list]) => ({
    name: `EVA · ${dayLabel(date)}`,
    value: list
      .map((l) => {
        const teacher = l.te?.[0]?.orgid ? teacherName(l.te[0].orgid, true) : '';
        return `${untisTimeToTimeString(l.startTime)}–${untisTimeToTimeString(l.endTime)} · **${subjectName(l.su?.[0]?.name || '?')}**${teacher ? ` · ${teacher}` : ''}`;
      })
      .join('\n')
      .slice(0, 1000),
  }));
}

export function panelMessage(eva: Lesson[] | null = currentEva) {
  const embed = new EmbedBuilder()
    .setTitle('Schulübersicht')
    .setColor(COLORS.panel)
    .setDescription('Hier steht, wann diese Woche Eigenverantwortliches Arbeiten ist. Mit den Knöpfen siehst du deine eigenen Daten, die Antwort sieht nur du.')
    .addFields(evaFields(eva))
    .setFooter({ text: `Stand ${berlinTime()} Uhr · der Channel wird täglich um 0 Uhr geleert` });
  const button = (id: string, label: string, style = ButtonStyle.Secondary) =>
    new ButtonBuilder().setCustomId(PANEL_PREFIX + id).setLabel(label).setStyle(style);
  const site = (process.env.PUBLIC_BASE_URL || '').replace(/\/$/, '');
  const second = [button('prefs', 'Einstellungen')];
  if (site.startsWith('https://')) second.push(new ButtonBuilder().setLabel('Website').setStyle(ButtonStyle.Link).setURL(site) as unknown as ButtonBuilder);
  return {
    embeds: [embed],
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        button('overview', 'Meine Übersicht', ButtonStyle.Primary),
        button('hw', 'Hausaufgaben'),
        button('abs', 'Fehlzeiten'),
        button('plan0', 'Stundenplan heute'),
        button('plan1', 'Stundenplan morgen')
      ),
      new ActionRowBuilder<ButtonBuilder>().addComponents(second),
    ],
  };
}

/** Called after every timetable poll: remembers the EVA hours and edits the panel when they changed. */
export async function updatePanelEva(client: Client, lessons: Lesson[]): Promise<void> {
  currentEva = evaLessons(lessons);
  const sig = signature(currentEva);
  if (sig === lastSignature) return;
  lastSignature = sig;
  await refreshPanel(client);
}

/** Rewrites the panel message in place (new EVA hours, new time stamp). */
export async function refreshPanel(client: Client): Promise<void> {
  const panel = await getPanel();
  if (!panel) return;
  try {
    const channel = await client.channels.fetch(panel.channelId);
    if (channel?.type === ChannelType.GuildText) await channel.messages.edit(panel.messageId, panelMessage());
  } catch {
    console.warn('Panel konnte nicht aktualisiert werden.');
  }
}

export function listGuilds(client: Client): Array<{ id: string; name: string }> {
  return [...client.guilds.cache.values()].map((g) => ({ id: g.id, name: g.name })).sort((a, b) => a.name.localeCompare(b.name, 'de'));
}

// Posting, and clearing the channel every night
const NEEDED = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.EmbedLinks,
  PermissionFlagsBits.ManageMessages,
  PermissionFlagsBits.ReadMessageHistory,
];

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
  lastSignature = signature(currentEva);
  const config = { guildId, channelId, messageId: message.id };
  await savePanel(config);
  await deleteOld(client, old);
  return config;
}

export async function removePanel(client: Client): Promise<void> {
  await deleteOld(client, await getPanel());
  await savePanel(null);
}

/** Deletes everything in the panel channel except the panel itself; posts the panel again if it is gone. */
export async function clearPanelChannel(client: Client): Promise<void> {
  const panel = await getPanel();
  if (!panel) return;
  const channel = await client.channels.fetch(panel.channelId).catch(() => null);
  if (!channel || channel.type !== ChannelType.GuildText) return;
  const text = channel as TextChannel;
  let before: string | undefined;
  for (;;) {
    const batch = await text.messages.fetch({ limit: 100, before });
    if (!batch.size) break;
    before = batch.last()?.id;
    const doomed = batch.filter((m) => m.id !== panel.messageId);
    // Messages older than two weeks cannot be bulk-deleted
    const recent = doomed.filter((m) => Date.now() - m.createdTimestamp < 13 * 86400000);
    if (recent.size) await text.bulkDelete(recent, true).catch(() => undefined);
    for (const message of doomed.filter((m) => !recent.has(m.id)).values()) await message.delete().catch(() => undefined);
  }
  const exists = await text.messages.fetch(panel.messageId).then(() => true).catch(() => false);
  if (exists) await refreshPanel(client);
  else await savePanel({ ...panel, messageId: (await text.send({ ...panelMessage(), allowedMentions: { parse: [] } })).id });
}

let lastClear = '';

/** Clears the panel channel once a day at 0:00 (Europe/Berlin). */
export function startPanelJobs(client: Client): void {
  setInterval(() => {
    const day = String(dayNumber());
    if (berlinTime() === '00:00' && lastClear !== day) {
      lastClear = day;
      clearPanelChannel(client).catch(() => console.error('Channel konnte nicht geleert werden.'));
    }
  }, 20_000);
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
    .setColor(open.length ? COLORS.bad : COLORS.good)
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
