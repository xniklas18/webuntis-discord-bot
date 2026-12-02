import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  ActionRowBuilder, ButtonBuilder, ButtonInteraction, ButtonStyle, ChannelType, Client, EmbedBuilder, MessageFlags, PermissionFlagsBits,
  TextChannel,
} from 'discord.js';
import { Lesson } from 'webuntis';
import { getLinkedAccount } from './userStore';
import { COLORS, Scenario, changeEmbeds, classify, frame, kindIcon, kindLabel, notifyEmbed, scenarioLessons, scenarioNotify } from './embeds';
import { findCourseParticipants, isEigenverantwortlichesArbeiten } from './participants';
import { berlinTime, dayLabel, dayNumber } from './untisData';
import { subjectName, teacherName, untisTimeToTimeString } from './utils/untis';

/** Panel in the channel: shared EVA week on top, buttons below. Every answer to a button is private to the person who clicked. */
export const PANEL_PREFIX = 'panel:';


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

// --- EVA of the week: class timetable, only hours that concern linked users who are members of the panel guild ---
export interface EvaHour {
  lesson: Lesson;
  users: string[];
}

let rawEva: Lesson[] | null = null;
let weekRange: [Date, Date] | null = null;
let visibleEva: EvaHour[] | null = null;
let lastSignature = '';
// Looking up who takes part logs into every linked account, so it is repeated only when the EVA hours change or after 30 minutes
let participantCache: { at: number; sig: string; map: Map<string, string[]> } | null = null;

const isCancelled = (l: Lesson): boolean => l.code === 'cancelled';

// Both count: EVA hours and cancelled lessons (Entfall)
const evaLessons = (lessons: Lesson[]): Lesson[] =>
  lessons
    .filter((l) => isCancelled(l) || isEigenverantwortlichesArbeiten(l))
    .sort((a, b) => a.date - b.date || a.startTime - b.startTime);

const lessonKey = (l: Lesson): string => `${l.date}-${l.startTime}-${l.endTime}-${l.su?.[0]?.name}-${l.te?.[0]?.orgid ?? l.te?.[0]?.name}-${isCancelled(l) ? 'x' : 'e'}`;
const signature = (eva: EvaHour[] | null): string => JSON.stringify((eva || []).map((h) => [lessonKey(h.lesson), h.users]));

async function computeVisible(client: Client, guildId: string): Promise<EvaHour[] | null> {
  if (!rawEva || !weekRange) return null;
  const sig = rawEva.map(lessonKey).join('|');
  if (!participantCache || participantCache.sig !== sig || Date.now() - participantCache.at > 30 * 60 * 1000) {
    const map = await findCourseParticipants(rawEva.map((lesson) => ({ key: lessonKey(lesson), lesson })), weekRange[0], weekRange[1]);
    participantCache = { at: Date.now(), sig, map };
  }
  const map = participantCache.map;
  const guild = client.guilds.cache.get(guildId);
  const ids = [...new Set([...map.values()].flat())];
  let members = new Set<string>();
  if (guild && ids.length) {
    try {
      members = new Set((await guild.members.fetch({ user: ids })).keys());
    } catch {
      members = new Set(ids.filter((id) => guild.members.cache.has(id)));
    }
  }
  return rawEva.map((lesson) => ({ lesson, users: (map.get(lessonKey(lesson)) || []).filter((id) => members.has(id)) })).filter((h) => h.users.length);
}

/** EVA hours and cancelled lessons per day (sorted by day) as embed fields. */
export function evaFields(eva: EvaHour[] | null): Array<{ name: string; value: string }> {
  if (eva === null) return [{ name: 'EVA und Entfall', value: 'Wird geladen …' }];
  if (!eva.length) return [{ name: 'EVA und Entfall', value: 'Diese Woche keine EVA-Stunden und kein Entfall.' }];
  const days = new Map<number, EvaHour[]>();
  for (const h of [...eva].sort((a, b) => a.lesson.date - b.lesson.date || a.lesson.startTime - b.lesson.startTime)) {
    days.set(h.lesson.date, [...(days.get(h.lesson.date) || []), h]);
  }
  return [...days].slice(0, 7).map(([date, list]) => ({
    name: dayLabel(date),
    value: list
      .map(({ lesson: l, users }) => {
        const teacher = l.te?.[0]?.orgid ? teacherName(l.te[0].orgid, true) : '';
        const who = users.length > 6 ? `${users.length} Personen` : users.map((id) => `<@${id}>`).join(' ');
        const kind = classify(l);
        return `${kindIcon(kind)} \`${untisTimeToTimeString(l.startTime)}–${untisTimeToTimeString(l.endTime)}\` **${subjectName(l.su?.[0]?.name || '?')}**${teacher ? ` · ${teacher}` : ''} · ${kindLabel(kind)}\n${who}`;
      })
      .join('\n')
      .slice(0, 1000),
  }));
}

export function panelMessage(eva: EvaHour[] | null = visibleEva) {
  const anyCancelled = (eva || []).some((h) => isCancelled(h.lesson));
  const embed = frame(anyCancelled ? COLORS.bad : COLORS.panel)
    .setTitle('Schulübersicht')
    .setDescription('Hier stehen diese Woche EVA und Entfall. Mit den Knöpfen siehst du deine eigenen Daten, die Antwort sieht nur du.')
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

/** Called after every timetable poll: remembers the EVA hours and edits the panel when what it shows changed. */
export async function updatePanelEva(client: Client, lessons: Lesson[], start: Date, end: Date): Promise<void> {
  rawEva = evaLessons(lessons);
  weekRange = [start, end];
  const panel = await getPanel();
  if (!panel) return;
  visibleEva = await computeVisible(client, panel.guildId);
  const sig = signature(visibleEva);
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
  // The EVA part is filled by the next timetable poll (a lookup of all accounts takes too long for this request)
  visibleEva = null;
  lastSignature = '';
  const message = await channel.send({ ...panelMessage(null), allowedMentions: { parse: [] } });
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

/** Admin test: sends the scenario as DMs and returns what was sent, so the website can show a preview. */
export async function sendScenario(client: Client, scenario: Scenario, userId: string) {
  const lessons = scenarioLessons(scenario);
  const user = await client.users.fetch(userId);
  const none: ActionRowBuilder<ButtonBuilder>[] = [];
  const messages = [
    ...changeEmbeds(lessons.map((lesson) => ({ lesson, users: classify(lesson) === 'eva' ? [userId] : [] }))).map((embeds) => ({
      title: 'Stundenplan-Änderung im Channel',
      embeds,
      components: none,
    })),
    {
      title: 'Panel im Channel',
      ...panelMessage(lessons.filter((l) => ['entfall', 'eva'].includes(classify(l))).map((lesson) => ({ lesson, users: [userId] }))),
    },
    { title: 'Nachricht von der Website (DM)', embeds: [notifyEmbed(scenarioNotify(scenario))], components: none },
  ];
  for (const m of messages) {
    await user.send({ content: `**Test · ${m.title}**`, embeds: m.embeds, components: m.components, allowedMentions: { parse: [] } });
  }
  return messages.map((m) => ({
    title: m.title,
    embeds: m.embeds.map((e) => e.toJSON()),
    buttons: m.components.flatMap((row) => row.toJSON().components.map((c) => (c as { label?: string }).label || '')),
  }));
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
  return frame()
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
