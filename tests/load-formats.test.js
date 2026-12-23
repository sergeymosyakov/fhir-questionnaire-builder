// @vitest-environment jsdom
// "Load from file": each source format is a registered handler; the base class runs it and reports.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const showError = vi.fn();
const show = vi.fn();
const progress = { show: vi.fn(), hide: vi.fn(), update: vi.fn() };
const chooseVersion = vi.fn();
vi.mock('../js/ui/toast.js', () => ({ showError, showWarn: vi.fn(), showInfo: vi.fn() }));
vi.mock('../js/ui/modals/validate-modal.js', () => ({ show }));
vi.mock('../js/ui/progress.js', () => progress);
vi.mock('../js/ui/modals/odm-version-modal.js', () => ({ odmVersionModal: { open: chooseVersion } }));

const { loadFormats } = await import('../js/ui/load-formats/index.js');
const { LoadFormat } = await import('../js/ui/load-formats/load-format.js');

const file = (name, text) => ({ name, text: async () => text, arrayBuffer: async () => new TextEncoder().encode(text).buffer });
const run = async (id, f) => { const got = []; await loadFormats.get(id).run(f, (q, n) => got.push([q, n])); return got; };
const ODM = (versions = 1) => `<?xml version="1.0"?><ODM xmlns="http://www.cdisc.org/ns/odm/v1.3" ODMVersion="1.3.2" FileOID="F" FileType="Snapshot" CreationDateTime="2026-01-01T00:00:00Z"><Study OID="S"><GlobalVariables><StudyName>T</StudyName></GlobalVariables>`
  + Array.from({ length: versions }, (_, i) => `<MetaDataVersion OID="M${i + 1}" Name="V${i + 1}"><FormDef OID="F${i + 1}" Name="F"><ItemGroupRef ItemGroupOID="G" OrderNumber="1"/></FormDef><ItemGroupDef OID="G" Name="G"><ItemRef ItemOID="I" OrderNumber="1"/></ItemGroupDef><ItemDef OID="I" Name="I" DataType="text"/></MetaDataVersion>`).join('') + '</Study></ODM>';

beforeEach(() => { vi.clearAllMocks(); });

describe('the registry', () => {
  it('lists the formats in the order of the select, each with its own id, accepted files and test id', () => {
    const all = loadFormats.all();
    expect(all.map((f) => f.id)).toEqual(['fhir', 'redcap', 'xlsform', 'odm', 'sd']);
    expect(new Set(all.map((f) => f.testid)).size).toBe(all.length);
    expect(all.every((f) => f.label && f.accept && f.failure)).toBe(true);
    expect(all.find((f) => f.id === 'odm').testid).toBe('odm-file-input');
    expect(loadFormats.get('nope')).toBeUndefined();
  });
});

describe('the base class', () => {
  class Ok extends LoadFormat { id = 'ok'; async load() { return { questionnaire: { a: 1 } }; } }
  class Nothing extends LoadFormat { id = 'nothing'; async load() { return null; } }
  class Fails extends LoadFormat { id = 'fails'; failure = 'Boom: '; async load() { throw new Error('bad'); } }
  it('shows progress, delivers the questionnaire with the file name, and hides the bar', async () => {
    const got = []; await new Ok().run(file('x.dat', ''), (q, n) => got.push([q, n]));
    expect(got).toEqual([[{ a: 1 }, 'x.dat']]);
    expect(progress.show).toHaveBeenCalledWith('Reading x.dat\u2026');
    expect(progress.hide).toHaveBeenCalled();
  });
  it('delivers nothing when the handler says there is nothing to open', async () => {
    const got = []; await new Nothing().run(file('x', ''), (q) => got.push(q));
    expect(got).toEqual([]);
  });
  it('reports a failure with the format\'s own message, and hides the bar', async () => {
    const got = []; await new Fails().run(file('x', ''), (q) => got.push(q));
    expect(got).toEqual([]);
    expect(showError).toHaveBeenCalledWith('Boom: bad');
    expect(progress.hide).toHaveBeenCalled();
  });
  it('refuses to be used without load()', async () => {
    class Bare extends LoadFormat { id = 'bare'; }
    await new Bare().run(file('x', ''), () => {});
    expect(showError).toHaveBeenCalledWith(expect.stringContaining('not implemented'));
  });
});

describe('FHIR JSON', () => {
  it('delivers the parsed JSON and leaves the bar for the loader to hide', async () => {
    expect(await run('fhir', file('q.json', '{"resourceType":"Questionnaire"}'))).toEqual([[{ resourceType: 'Questionnaire' }, 'q.json']]);
    expect(progress.update).toHaveBeenCalledWith(0, 1);
    expect(progress.show).toHaveBeenCalledWith('Loading q.json\u2026');
  });
  it('says a file that is not JSON is a parse error', async () => {
    expect(await run('fhir', file('q.json', '{nope'))).toEqual([]);
    expect(showError.mock.calls[0][0]).toMatch(/^Parse error: /);
  });
});

describe('REDCap', () => {
  const HEAD = 'Variable / Field Name,Form Name,Section Header,Field Type,Field Label,"Choices, Calculations, OR Slider Labels",Field Note,Text Validation Type OR Show Slider Number,Text Validation Min,Text Validation Max,Identifier?,Branching Logic (Show field only if...),Required Field?,Custom Alignment,Question Number (surveys only),Matrix Group Name,Matrix Ranking?,Field Annotation';
  it('delivers a questionnaire made from a data dictionary, titled by the file name', async () => {
    const [[q, name]] = await run('redcap', file('dict.csv', `${HEAD}\nage,f,,text,Age,,,integer,,,,,,,,,,\n`));
    expect(name).toBe('dict.csv');
    expect(q.resourceType).toBe('Questionnaire');
    expect(q.title).toBe('dict');
  });
  it('stops at an error and opens the report', async () => {
    expect(await run('redcap', file('d.csv', 'only,garbage\n1,2\n'))).toEqual([]);
    expect(show).toHaveBeenCalledWith(expect.stringMatching(/REDCap Import . Validation Issues/), 'import', expect.any(Object));
  });
});

describe('ODM', () => {
  it('delivers the form of a file with one version', async () => {
    const [[q]] = await run('odm', file('s.xml', ODM(1)));
    expect(q.resourceType).toBe('Questionnaire');
    expect(chooseVersion).not.toHaveBeenCalled();
  });
  it('asks which version of several, and imports the chosen one', async () => {
    chooseVersion.mockResolvedValue('M2');
    const [[q]] = await run('odm', file('s.xml', ODM(2)));
    expect(chooseVersion).toHaveBeenCalledOnce();
    expect(JSON.stringify(q)).toContain('F2');
    expect(JSON.stringify(q)).not.toContain('"F1"');
  });
  it('imports nothing when the choice is cancelled', async () => {
    chooseVersion.mockResolvedValue(null);
    expect(await run('odm', file('s.xml', ODM(2)))).toEqual([]);
    expect(showError).not.toHaveBeenCalled();
  });
  it('reports a file that is not ODM', async () => {
    expect(await run('odm', file('s.xml', '<a/>'))).toEqual([]);
    expect(showError.mock.calls[0][0]).toMatch(/^ODM import failed: /);
  });
});

describe('XLSForm and StructureDefinition', () => {
  it('say what went wrong with their own message', async () => {
    expect(await run('xlsform', file('f.xlsx', 'not a workbook'))).toEqual([]);
    expect(showError.mock.calls[0][0]).toMatch(/^XLSForm import failed: /);
    expect(await run('sd', file('sd.json', '{nope'))).toEqual([]);
    expect(showError.mock.calls[1][0]).toMatch(/^StructureDefinition generation failed: /);
  });
  it('a StructureDefinition that gives no questionnaire opens nothing', async () => {
    expect(await run('sd', file('sd.json', '{}'))).toEqual([]);
  });
});
