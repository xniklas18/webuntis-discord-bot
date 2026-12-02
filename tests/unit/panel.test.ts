import { overviewEmbed, panelMessage, PANEL_BUTTON } from '../../src/panel';

describe('panel', () => {
  it('has one button with the panel id', () => {
    const { components } = panelMessage();
    const button = components[0].toJSON().components[0] as { custom_id?: string };
    expect(button.custom_id).toBe(PANEL_BUTTON);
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
    expect(embed.color).toBe(0xe74c3c);
  });

  it('says so when nothing is open', () => {
    const embed = overviewEmbed({ linked: true, exams: [], homework: [], absences: [] }).toJSON();
    expect(embed.fields?.map((f) => f.value)).toEqual(['Keine.', 'Nichts offen.', 'Keine.']);
  });
});
