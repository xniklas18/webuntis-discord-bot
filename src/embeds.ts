import { EmbedBuilder } from 'discord.js';
import { Lesson } from 'webuntis';
import { berlinTime, dayLabel } from './untisData';
import { subjectName, teacherName, untisTimeToTimeString } from './utils/untis';
import { isEigenverantwortlichesArbeiten } from './participants';

/** One look for every message of the bot: colour and icon by kind, author line, time stamp. */
// Only EVA hours and cancelled lessons are reported; substitutions and room changes are not
export type Kind = 'entfall' | 'eva';

export const COLORS = {
  panel: '#6366f1',
  info: '#3b82f6',
  homework: '#f59e0b',
  good: '#22c55e',
  bad: '#ef4444',
  evening: '#14b8a6',
  eva: '#eab308',
} as const;

const KINDS: Record<Kind, { icon: string; label: string; color: string }> = {
  entfall: { icon: '❌', label: 'Entfall', color: COLORS.bad },
  eva: { icon: '📝', label: 'EVA', color: COLORS.eva },
};

export const kindIcon = (kind: Kind): string => KINDS[kind].icon;
export const kindLabel = (kind: Kind): string => KINDS[kind].label;

/** Common frame: author, time stamp. */
export function frame(color: string = COLORS.info): EmbedBuilder {
  return new EmbedBuilder().setColor(color as `#${string}`).setAuthor({ name: 'Schulassistent' }).setTimestamp();
}

// --- Timetable changes ---
/** The kind to report, or null for lessons that are not reported (substitutions, room changes ...). */
export function classify(lesson: Lesson): Kind | null {
  if (lesson.code === 'cancelled') return 'entfall';
  if (isEigenverantwortlichesArbeiten(lesson)) return 'eva';
  return null;
}

const teacherLine = (lesson: Lesson): string => {
  const teacher = lesson.te?.[0];
  if (!teacher) return '';
  return (teacher.orgid ? teacherName(teacher.orgid, true) : '') || teacher.name || '';
};

const roomLine = (lesson: Lesson): string => lesson.ro?.[0]?.name || '';

/** One embed per changed lesson. */
export function changeEmbed(lesson: Lesson, users: string[] = []): EmbedBuilder {
  const { icon, label, color } = KINDS[classify(lesson) || 'eva'];
  const embed = frame(color)
    .setTitle(`${icon} ${label} · ${subjectName(lesson.su?.[0]?.name || '?')}`)
    .addFields(
      { name: 'Wann', value: `${dayLabel(lesson.date)}\n${untisTimeToTimeString(lesson.startTime)}–${untisTimeToTimeString(lesson.endTime)}`, inline: true }
    );
  const teacher = teacherLine(lesson);
  const room = roomLine(lesson);
  if (teacher) embed.addFields({ name: 'Lehrkraft', value: teacher, inline: true });
  if (room) embed.addFields({ name: 'Raum', value: room, inline: true });
  if (lesson.substText) embed.setDescription(lesson.substText.slice(0, 500));
  if (users.length) embed.addFields({ name: 'Betrifft', value: users.map((id) => `<@${id}>`).join(' ').slice(0, 1000) });
  return embed;
}

/** WebUntis changes as embeds, ten per message at most. */
export function changeEmbeds(changes: Array<{ lesson: Lesson; users?: string[] }>): EmbedBuilder[][] {
  const embeds = changes.map((c) => changeEmbed(c.lesson, c.users));
  const chunks: EmbedBuilder[][] = [];
  for (let i = 0; i < embeds.length; i += 10) chunks.push(embeds.slice(i, i + 10));
  return chunks;
}

// --- Messages the website sends as DMs (substitution alert, evening summary) ---
export interface NotifyItem {
  /** Substitution alert */
  time?: string;
  subject: string;
  change?: Kind;
  detail?: string;
  /** Evening summary */
  text?: string;
}

export function notifyEmbed(payload: { title: string; text: string; kind?: string; items?: NotifyItem[]; link?: string }): EmbedBuilder {
  const items = payload.items || [];
  let embed: EmbedBuilder;
  if (payload.kind === 'vertretung' && items.length) {
    const cancelled = items.some((i) => i.change === 'entfall');
    embed = frame(cancelled ? COLORS.bad : COLORS.eva)
      .setTitle(payload.title)
      .setDescription(
        items
          .map((i) => {
            const kind: Kind = i.change || 'eva';
            return `${kindIcon(kind)} \`${i.time || ''}\` **${i.subject}** · ${i.detail || kindLabel(kind)}`;
          })
          .join('\n')
          .slice(0, 4000)
      )
      .setFooter({ text: `${items.length} ${items.length === 1 ? 'Änderung' : 'Änderungen'} · Stand ${berlinTime()} Uhr` });
  } else if (payload.kind === 'abend' && items.length) {
    embed = frame(COLORS.evening)
      .setTitle(`🌙 ${payload.title}`)
      .setDescription(items.map((i) => `• **${i.subject}** · ${i.text || ''}`).join('\n').slice(0, 4000))
      .setFooter({ text: 'Abhaken kannst du auf der Website.' });
  } else {
    embed = frame(COLORS.info).setTitle(payload.title).setDescription(payload.text);
  }
  if (payload.link) embed.setURL(payload.link);
  return embed;
}

// --- Test scenarios for the admin page ---
const lesson = (over: Record<string, unknown>): Lesson =>
  ({
    id: 1,
    date: Number(new Date().toISOString().slice(0, 10).replaceAll('-', '')),
    startTime: 800,
    endTime: 935,
    su: [{ name: 'M' }],
    te: [{ name: 'KRA', orgname: 'KRA', orgid: 0 }],
    ro: [{ name: 'R 204' }],
    code: 'regular',
    ...over,
  }) as unknown as Lesson;

export const SCENARIOS = ['entfall', 'eva'] as const;
export type Scenario = (typeof SCENARIOS)[number];

export function scenarioLessons(scenario: Scenario): Lesson[] {
  if (scenario === 'entfall') return [lesson({ code: 'cancelled', substText: 'Lehrkraft erkrankt' })];
  return [lesson({ substText: 'Eigenverantwortliches Arbeiten', code: 'irregular' })];
}

export function scenarioNotify(scenario: Scenario) {
  const items: NotifyItem[] =
    scenario === 'entfall'
      ? [{ time: '08:00–09:35', subject: 'Mathematik', change: 'entfall', detail: 'entfällt' }]
      : [{ time: '08:00–09:35', subject: 'Mathematik', change: 'eva', detail: 'EVA' }];
  return { title: 'Vertretungsplan: Heute', text: items.map((i) => `${i.time} ${i.subject}: ${i.detail}`).join('\n'), kind: 'vertretung', items };
}
