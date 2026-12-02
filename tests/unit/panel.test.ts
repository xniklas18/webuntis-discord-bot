import { Lesson } from 'webuntis';
import { evaFields, overviewEmbed, panelMessage, PANEL_PREFIX } from '../../src/panel';

describe('panel', () => {
  it('has several buttons, all with the panel prefix except the link', () => {
    const rows = panelMessage(null).components.map((r) => r.toJSON().components as Array<{ custom_id?: string; style: number }>);
    expect(rows[0]).toHaveLength(5);
    expect(rows.flat().filter((b) => b.custom_id).every((b) => b.custom_id?.startsWith(PANEL_PREFIX))).toBe(true);
  });

  it('lists EVA hours sorted by day with the users, and says so when there are none', () => {
    const lesson = (date: number, startTime: number, code = 'irregular') =>
      ({ date, startTime, endTime: startTime + 135, su: [{ name: 'M' }], te: [{ name: 'X' }], code, substText: 'Eigenverantwortliches Arbeiten' }) as unknown as Lesson;
    const fields = evaFields([
      { lesson: lesson(20261204, 800), users: ['111'] },
      { lesson: lesson(20261203, 1000), users: ['111', '222'] },
      { lesson: lesson(20261203, 800, 'cancelled'), users: ['222'] },
    ]);
    expect(fields.map((f) => f.name.replace('.,', ',').replace(',', ''))).toEqual(['Do 03.12.', 'Fr 04.12.']);
    expect(fields[0].value).toContain('Entfall');
    expect(fields[0].value).toContain('EVA');
    expect(fields[0].value.indexOf('08:00')).toBeLessThan(fields[0].value.indexOf('10:00'));
    expect(fields[0].value).toContain('<@222>');
    expect(evaFields([])[0].value).toContain('kein Entfall');
    expect(evaFields(null)[0].value).toContain('geladen');
  });

  it('shows three sections and turns red with open absences', () => {
    const embed = overviewEmbed({
      linked: true,
      nextDay: 'Do., 03.12.',
      exams: [{ date: 'Do., 03.12.', subject: 'Mathematik', time: '8:00' }],
      homework: [{ subject: 'Englisch', text: 'Unit 4' }],
      absences: [{ date: '12.11., 3. Stunde', reason: 'Krank' }],
    }).toJSON();
    expect(embed.fields?.map((f) => f.name)).toEqual([
      'Klausuren in den nächsten 14 Tagen',
      'Hausaufgaben für Do., 03.12.',
      'Unentschuldigte Fehlzeiten (1)',
    ]);
    expect(embed.fields?.[0].value).toContain('Mathematik, ab 8:00 Uhr');
    expect(embed.color).toBe(0xef4444);
  });

  it('says so when nothing is open', () => {
    const embed = overviewEmbed({ linked: true, exams: [], homework: [], absences: [] }).toJSON();
    expect(embed.fields?.map((f) => f.value)).toEqual(['Keine.', 'Nichts offen.', 'Keine.']);
  });
});
