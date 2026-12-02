import { EmbedBuilder } from 'discord.js';
import { Lesson } from 'webuntis';
import { berlinTime, dayLabel } from './untisData';
import { subjectName, teacherName, untisTimeToTimeString } from './utils/untis';
import { isEigenverantwortlichesArbeiten } from './participants';

/** One look for every message of the bot: colour and icon by kind, author line, time stamp. */
export type Kind = 'entfall' | 'eva' | 'vertretung' | 'raum' | 'aenderung';

export const COLORS = {
  panel: '#6366f1',
  info: '#3b82f6',
  homework: '#f59e0b',
  good: '#22c55e',
  bad: '#ef4444',
  evening: '#14b8a6',
} as const;

const KINDS: Record<Kind, { icon: string; label: string; color: string }> = {
  entfall: { icon: '❌', label: 'Entfall', color: COLORS.bad },
  eva: { icon: '📝', label: 'EVA', color: COLORS.panel },
  vertretung: { icon: '🔁', label: 'Vertretung', color: COLORS.homework },
  raum: { icon: '🚪', label: 'Raumwechsel', color: COLORS.info },
  aenderung: { icon: '📌', label: 'Änderung', color: '#8b5cf6' },
};

export const kindIcon = (kind: Kind): string => KINDS[kind].icon;
export const kindLabel = (kind: Kind): string => KINDS[kind].label;

/** Common frame: author, time stamp. */
export function frame(color: string = COLORS.info): EmbedBuilder {
  return new EmbedBuilder().setColor(color as `#${string}`).setAuthor({ name: 'Schulassistent' }).setTimestamp();
}

// --- Timetable changes ---
const names = (lesson: Lesson) => ({
  teacher: lesson.te?.[0],
  room: lesson.ro?.[0],
});

export function classify(lesson: Lesson): Kind {
  if (lesson.code === 'cancelled') return 'entfall';
  if (isEigenverantwortlichesArbeiten(lesson)) return 'eva';
  const { teacher, room } = names(lesson);
  if (teacher?.orgname && teacher.name !== teacher.orgname) return 'vertretung';
  if (room?.orgname && room.name !== room.orgname) return 'raum';
  return 'aenderung';
}

function teacherLine(lesson: Lesson): string {
  const { teacher } = names(lesson);
  if (!teacher) return '';
  const now = teacher.orgid ? teacherName(teacher.orgid, true) || teacher.name : teacher.name;
  return teacher.orgname && teacher.orgname !== teacher.name ? `${teacher.name} statt ${teacher.orgname}` : now;
}

function roomLine(lesson: Lesson): string {
  const { room } = names(lesson);
  if (!room?.name) return '';
  return room.orgname && room.orgname !== room.name ? `${room.name} statt ${room.orgname}` : room.name;
}

/** One embed per changed lesson. */
export function changeEmbed(lesson: Lesson, users: string[] = []): EmbedBuilder {
  const kind = classify(lesson);
  const { icon, label, color } = KINDS[kind];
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
  change?: 'entfall' | 'vertretung' | 'raum';
  detail?: string;
  /** Evening summary */
  text?: string;
}

export function notifyEmbed(payload: { title: string; text: string; kind?: string; items?: NotifyItem[]; link?: string }): EmbedBuilder {
  const items = payload.items || [];
  let embed: EmbedBuilder;
  if (payload.kind === 'vertretung' && items.length) {
    const cancelled = items.some((i) => i.change === 'entfall');
    embed = frame(cancelled ? COLORS.bad : COLORS.homework)
      .setTitle(payload.title)
      .setDescription(
        items
          .map((i) => {
            const kind: Kind = i.change || 'aenderung';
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

export const SCENARIOS = ['entfall', 'eva', 'vertretung'] as const;
export type Scenario = (typeof SCENARIOS)[number];

export function scenarioLessons(scenario: Scenario): Lesson[] {
  if (scenario === 'entfall') return [lesson({ code: 'cancelled', substText: 'Lehrkraft erkrankt' })];
  if (scenario === 'eva') return [lesson({ substText: 'Eigenverantwortliches Arbeiten', code: 'irregular' })];
  return [
    lesson({ te: [{ name: 'MÜL', orgname: 'KRA', orgid: 0 }], code: 'irregular', substText: 'Vertretung für Frau Kramer' }),
    lesson({ startTime: 1000, endTime: 1135, su: [{ name: 'E' }], ro: [{ name: 'R 112', orgname: 'R 204' }], code: 'irregular' }),
  ];
}

export function scenarioNotify(scenario: Scenario) {
  const items: NotifyItem[] =
    scenario === 'entfall'
      ? [{ time: '08:00–09:35', subject: 'Mathematik', change: 'entfall', detail: 'entfällt' }]
      : scenario === 'eva'
        ? [{ time: '08:00–09:35', subject: 'Mathematik', change: 'vertretung', detail: 'Eigenverantwortliches Arbeiten' }]
        : [
            { time: '08:00–09:35', subject: 'Mathematik', change: 'vertretung', detail: 'Vertretung (MÜL)' },
            { time: '10:00–11:35', subject: 'Englisch', change: 'raum', detail: 'Raum R 112' },
          ];
  return { title: 'Vertretungsplan: Heute', text: items.map((i) => `${i.time} ${i.subject}: ${i.detail}`).join('\n'), kind: 'vertretung', items };
}
