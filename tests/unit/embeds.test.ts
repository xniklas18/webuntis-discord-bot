import { changeEmbed, classify, notifyEmbed, scenarioLessons, scenarioNotify, SCENARIOS } from '../../src/embeds';

describe('embeds', () => {
  it('reports only EVA and cancelled lessons, EVA in yellow', () => {
    expect(classify(scenarioLessons('entfall')[0])).toBe('entfall');
    expect(classify(scenarioLessons('eva')[0])).toBe('eva');
    expect(changeEmbed(scenarioLessons('eva')[0]).toJSON().color).toBe(0xeab308);
    // Substitutions and room changes are not reported
    const substitution = { ...scenarioLessons('eva')[0], substText: 'Vertretung', te: [{ name: 'MÜL', orgname: 'KRA' }], ro: [{ name: 'R 112', orgname: 'R 204' }] };
    expect(classify(substitution as never)).toBeNull();
  });

  it('builds a change embed with time, teacher and room', () => {
    const embed = changeEmbed(scenarioLessons('entfall')[0]).toJSON();
    expect(embed.title).toContain('Entfall');
    expect(embed.fields?.map((f) => f.name)).toEqual(['Wann', 'Lehrkraft', 'Raum']);
  });

  it('turns the alert red when a lesson is cancelled and yellow for EVA only', () => {
    expect(notifyEmbed(scenarioNotify('entfall')).toJSON().color).toBe(0xef4444);
    expect(notifyEmbed(scenarioNotify('eva')).toJSON().color).toBe(0xeab308);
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
