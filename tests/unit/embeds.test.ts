import { changeEmbed, classify, notifyEmbed, scenarioLessons, scenarioNotify, SCENARIOS } from '../../src/embeds';

describe('embeds', () => {
  it('classifies the three scenarios', () => {
    expect(classify(scenarioLessons('entfall')[0])).toBe('entfall');
    expect(classify(scenarioLessons('eva')[0])).toBe('eva');
    expect(scenarioLessons('vertretung').map(classify)).toEqual(['vertretung', 'raum']);
  });

  it('builds a change embed with time, teacher and room', () => {
    const embed = changeEmbed(scenarioLessons('vertretung')[0]).toJSON();
    expect(embed.title).toContain('Vertretung');
    expect(embed.fields?.map((f) => f.name)).toEqual(['Wann', 'Lehrkraft', 'Raum']);
    expect(embed.fields?.[1].value).toContain('statt KRA');
  });

  it('turns the substitution alert red when a lesson is cancelled', () => {
    expect(notifyEmbed(scenarioNotify('entfall')).toJSON().color).toBe(0xef4444);
    expect(notifyEmbed(scenarioNotify('vertretung')).toJSON().color).toBe(0xf59e0b);
  });

  it('formats the evening summary and falls back to plain text without items', () => {
    const evening = notifyEmbed({ title: '2 Aufgaben für morgen', text: 'x', kind: 'abend', items: [{ subject: 'Mathe', text: 'S. 5' }] }).toJSON();
    expect(evening.description).toContain('**Mathe** · S. 5');
    expect(notifyEmbed({ title: 'T', text: 'nur Text' }).toJSON().description).toBe('nur Text');
  });

  it('has a notify example for every scenario', () => {
    for (const s of SCENARIOS) expect(scenarioNotify(s).items.length).toBeGreaterThan(0);
  });
});
