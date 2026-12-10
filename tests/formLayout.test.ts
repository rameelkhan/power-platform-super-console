import { describe, expect, it } from 'vitest';
import { parseFormLayout, pickLabel } from '../src/shared/services/recordEditor/FormLayoutService';

const XML = `<form><tabs>
<tab id="{t1}" name="general" visible="true"><labels><label description="General" languagecode="1033"/></labels><columns><column><sections>
 <section id="{s1}" name="summary"><labels><label description="Summary" languagecode="1033"/></labels><rows>
  <row><cell id="{c1}"><labels><label description="Account Name" languagecode="1033"/></labels><control id="name" classid="{4273EDBD-AC1D-40d3-9FB2-095C621B552D}" datafieldname="name"/></cell></row>
  <row><cell id="{c2}"><labels><label description="Number" languagecode="1033"/></labels><control id="accountnumber" classid="{4273EDBD-AC1D-40d3-9FB2-095C621B552D}" datafieldname="accountnumber" disabled="true"/></cell></row>
  <row><cell id="{c3}" visible="false"><labels><label description="Hidden" languagecode="1033"/></labels><control id="telephone1" datafieldname="telephone1"/></cell></row>
  <row><cell id="{c4}"><labels><label description="Contacts" languagecode="1033"/></labels><control id="contacts" classid="{E7A81278-8635-4d9e-8D4D-59480B391C5B}"/></cell></row>
  <row><cell id="{c5}"/></row>
 </rows></section></sections></column></columns></tab>
<tab id="{t2}" name="hiddentab" visible="false"><labels><label description="Secret" languagecode="1033"/></labels><columns><column><sections><section id="{s2}" name="s"><rows><row><cell id="{c6}"><labels><label description="Credit" languagecode="1033"/></labels><control id="creditlimit" datafieldname="creditlimit"/></cell></row></rows></section></sections></column></columns></tab>
</tabs><header><rows><row><cell id="{h1}"><labels><label description="Owner" languagecode="1033"/></labels><control id="header_ownerid" datafieldname="ownerid"/></cell></row></rows></header></form>`;

describe('FormLayoutService', () => {
  const l = parseFormLayout(XML);
  it('keeps tabs, sections and cell order, header included', () => {
    expect(l.tabs.map((t) => t.name)).toEqual(['general', 'hiddentab']);
    expect(l.tabs[0].sections[0].cells.map((c) => c.attribute ?? c.controlType)).toEqual(['name', 'accountnumber', 'telephone1', 'Subgrid']);
    expect(l.header?.cells[0].attribute).toBe('ownerid');
  });
  it('flags hidden and disabled controls without removing them', () => {
    const cells = l.tabs[0].sections[0].cells;
    expect(cells[1]).toMatchObject({ disabled: true, visible: true });
    expect(cells[2]).toMatchObject({ visible: false, hiddenBy: 'cell' });
    const hiddenTabCell = l.tabs[1].sections[0].cells[0];
    expect(hiddenTabCell).toMatchObject({ visible: false, hiddenBy: 'tab', attribute: 'creditlimit' });
  });
  it('identifies controls without a column and lists form attributes once', () => {
    expect(l.tabs[0].sections[0].cells[3]).toMatchObject({ attribute: undefined, controlType: 'Subgrid' });
    expect(l.attributes.sort()).toEqual(['accountnumber', 'creditlimit', 'name', 'ownerid', 'telephone1']);
  });
  it('picks labels with fallbacks and rejects invalid XML', () => {
    expect(pickLabel({ 1033: 'A', 1036: 'B' }, [1036, 1033], 'x')).toBe('B');
    expect(pickLabel({ 1033: 'A' }, [1036], 'x')).toBe('A');
    expect(pickLabel({}, [1033], 'fallback')).toBe('fallback');
    expect(() => parseFormLayout('<form>')).toThrow();
  });
});
