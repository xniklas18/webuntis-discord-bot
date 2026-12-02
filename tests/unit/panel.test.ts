import { Lesson } from 'webuntis';
import { evaFields, overviewEmbed, panelMessage, PANEL_PREFIX } from '../../src/panel';

describe('panel', () => {
  it('has several buttons, all with the panel prefix except the link', () => {
    const rows = panelMessage(null).components.map((r) => r.toJSON().components as Array<{ custom_id?: string; style: number }>);
    expect(rows[0]).toHaveLength(5);
    expect(rows.flat().filter((b) => b.custom_id).every((b) => b.custom_id?.startsWith(PANEL_PREFIX))).toBe(true);
  });

  it('lists EVA hours per day, and says so when there are none', () => {
    const lesson = { date: 20261203, startTime: 800, endTime: 935, su: [{ name: 'M' }], te: [{ name: 'X' }], code: 'irregular' } as unknown as Lesson;
    const fields = evaFields([lesson, { ...lesson, startTime: 1000, endTime: 1100 }]);
    expect(fields).toHaveLength(1);
    expect(fields[0].name).toContain('03.12.');
    expect(fields[0].value).toContain('08:00–09:35');
    expect(evaFields([])[0].value).toContain('keine EVA');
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
