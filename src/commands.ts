import {
  ActionRowBuilder, ButtonBuilder, ButtonInteraction, ButtonStyle, ChatInputCommandInteraction, Client, EmbedBuilder, Interaction, MessageFlags, SlashCommandBuilder,
} from 'discord.js';
import { LinkedAccount, Prefs, getLinkedAccount, setHomeworkCompleted, setPrefs } from './userStore';
import { addDays, dayLabel, dayNumber, getAbsences, getLessons, getOpenHomework, withUntis } from './untisData';
import { dayText, homeworkText, hwButtons } from './features';
import { PANEL_PREFIX, handlePanelButton } from './panel';
import { COLORS, frame } from './embeds';

export const commands = [
  new SlashCommandBuilder().setName('ping').setDescription('Prüft, ob der Bot erreichbar ist.'),
  new SlashCommandBuilder()
    .setName('stundenplan')
    .setDescription('Dein Stundenplan')
    .addStringOption((o) =>
      o.setName('tag').setDescription('Welcher Tag').addChoices({ name: 'heute', value: '0' }, { name: 'morgen', value: '1' })
    ),
  new SlashCommandBuilder().setName('hausaufgaben').setDescription('Deine offenen Hausaufgaben'),
  new SlashCommandBuilder().setName('fehlzeiten').setDescription('Deine Fehlzeiten und offene Entschuldigungen'),
  new SlashCommandBuilder().setName('einstellungen').setDescription('Morgen-Zusammenfassung und Erinnerung ein- oder ausschalten'),
];

export const EPHEMERAL = MessageFlags.Ephemeral;
export const connectHint = () => `Verbinde zuerst dein WebUntis-Konto: ${process.env.PUBLIC_BASE_URL || ''}/bot-settings`;

function prefsMessage(prefs: Prefs) {
  const button = (key: keyof Prefs, label: string) =>
    new ButtonBuilder()
      .setCustomId(`pref:${key}`)
      .setLabel(`${label}: ${prefs[key] ? 'an' : 'aus'}`)
      .setStyle(prefs[key] ? ButtonStyle.Success : ButtonStyle.Secondary);
  return {
    content: 'Direktnachrichten, standardmäßig aus:',
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        button('morning', 'Morgen-Zusammenfassung 6:30'),
        button('reminder', 'Hausaufgaben-Erinnerung 17:00')
      ),
    ],
  };
}

/** Timetable, homework or absences of the account as a private reply; shared by the slash commands and the panel buttons. */
export async function sendData(
  interaction: ChatInputCommandInteraction | ButtonInteraction,
  account: LinkedAccount,
  name: 'stundenplan' | 'hausaufgaben' | 'fehlzeiten',
  dayOffset = 0
): Promise<void> {
  try {
    const now = new Date();
    const embed = frame(COLORS.info);
    let components: ActionRowBuilder<ButtonBuilder>[] = [];
    await withUntis(account, async (untis) => {
      if (name === 'stundenplan') {
        const day = addDays(now, dayOffset);
        const n = dayNumber(day);
        embed.setTitle(`Stundenplan ${dayLabel(n)}`).setDescription(dayText((await getLessons(untis, day, day)).filter((l) => l.date === n)));
      } else if (name === 'hausaufgaben') {
        const open = await getOpenHomework(untis, new Set(account.completedHomeworkIds || []));
        embed.setColor(COLORS.homework).setTitle('Offene Hausaufgaben').setDescription(homeworkText(open).slice(0, 4000));
        components = hwButtons(open);
      } else {
        const list = (await getAbsences(untis)).filter((a) => !a.late);
        const sum = (x: typeof list) => Math.round(x.reduce((s, a) => s + a.minutes, 0) / 45);
        const open = list.filter((a) => !a.excused);
        embed
          .setColor(open.length ? COLORS.bad : COLORS.good)
          .setTitle('Fehlzeiten')
          .setDescription(`Fehlstunden: **${sum(list)}**
Davon unentschuldigt: **${sum(open)}**`)
          .setFooter({ text: open.length ? 'Die Entschuldigung erstellst du auf der Website.' : 'Alles entschuldigt.' });
      }
    });
    await interaction.editReply({ embeds: [embed], components });
  } catch {
    await interaction.editReply('WebUntis ist gerade nicht erreichbar.');
  }
}

/** The buttons under the panel: the overview, the same views as the slash commands, and the settings. */
async function handlePanelClick(interaction: ButtonInteraction): Promise<void> {
  const action = interaction.customId.slice(PANEL_PREFIX.length);
  if (action === 'overview') {
    await handlePanelButton(interaction);
    return;
  }
  const account = await getLinkedAccount(interaction.user.id);
  if (!account) {
    await interaction.reply({ content: connectHint(), flags: EPHEMERAL });
    return;
  }
  if (action === 'prefs') {
    await interaction.reply({ ...prefsMessage(account.prefs || {}), flags: EPHEMERAL });
    return;
  }
  const views = { hw: ['hausaufgaben', 0], abs: ['fehlzeiten', 0], plan0: ['stundenplan', 0], plan1: ['stundenplan', 1] } as const;
  const view = views[action as keyof typeof views];
  if (!view) return;
  await interaction.deferReply({ flags: EPHEMERAL });
  await sendData(interaction, account, view[0], view[1]);
}

export async function handleInteraction(interaction: Interaction, client: Client): Promise<void> {
  if (interaction.isChatInputCommand()) {
    const name = interaction.commandName;
    if (name === 'ping') {
      const roundTrip = Date.now() - interaction.createdTimestamp;
      await interaction.reply({
        embeds: [new EmbedBuilder().setTitle('🏓 Pong!').setDescription(`Bot-Latenz: **${roundTrip} ms**\nGateway: **${client.ws.ping} ms**`).setColor('#2ecc71')],
        flags: EPHEMERAL,
        allowedMentions: { parse: [] },
      });
      return;
    }

    const account = await getLinkedAccount(interaction.user.id);
    if (!account) {
      await interaction.reply({ content: connectHint(), flags: EPHEMERAL });
      return;
    }
    if (name === 'einstellungen') {
      await interaction.reply({ ...prefsMessage(account.prefs || {}), flags: EPHEMERAL });
      return;
    }

    if (name !== 'stundenplan' && name !== 'hausaufgaben' && name !== 'fehlzeiten') return;
    await interaction.deferReply({ flags: EPHEMERAL });
    await sendData(interaction, account, name, Number(interaction.options.getString('tag') || 0));
    return;
  }

  if (!interaction.isButton()) return;
  const id = interaction.customId;

  if (id.startsWith(PANEL_PREFIX)) {
    await handlePanelClick(interaction);
    return;
  }

  if (id.startsWith('pref:')) {
    const key = id.slice(5);
    if (key !== 'morning' && key !== 'reminder') return;
    const account = await getLinkedAccount(interaction.user.id);
    if (!account) {
      await interaction.reply({ content: connectHint(), flags: EPHEMERAL });
      return;
    }
    const prefs = { ...account.prefs, [key]: !account.prefs?.[key] };
    await setPrefs(account.discordUserId, prefs);
    await interaction.update(prefsMessage(prefs));
    return;
  }

  if (id.startsWith('hwdone:')) {
    const hwId = Number(id.slice(7));
    if (!Number.isInteger(hwId) || !(await getLinkedAccount(interaction.user.id))) {
      await interaction.reply({ content: connectHint(), flags: EPHEMERAL });
      return;
    }
    await setHomeworkCompleted(interaction.user.id, hwId, true);
    // Remove the clicked button, keep the others
    const rows = interaction.message.components
      .map((row) => {
        const kept = (row as unknown as { components: Array<{ customId?: string; label?: string; style: number }> }).components
          .filter((c) => c.customId !== id)
          .map((c) => new ButtonBuilder().setCustomId(c.customId || '').setLabel(c.label || '').setStyle(c.style));
        return kept.length ? new ActionRowBuilder<ButtonBuilder>().addComponents(kept) : null;
      })
      .filter((r): r is ActionRowBuilder<ButtonBuilder> => r !== null);
    await interaction.update({ components: rows });
  }
}
