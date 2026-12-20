import { describe, expect, it } from 'vitest';
import { flattenRow, rowsToRecords } from '../src/shared/services/fetchxml/FetchXmlQueryService';
import { orderKeys, toCsv } from '../src/shared/utils/csv';

const F = '@OData.Community.Display.V1.FormattedValue';
const L = '@Microsoft.Dynamics.CRM.lookuplogicalname';

describe('CSV export column order', () => {
  it('keeps label, value or GUID, then table together even when the first row is empty', () => {
    const rows = [
      flattenRow({ name: 'A', _ownerid_value: null, statuscode: null }),
      flattenRow({ name: 'B', _ownerid_value: 'u1', [`_ownerid_value${F}`]: 'Jo', [`_ownerid_value${L}`]: 'systemuser', statuscode: 1, [`statuscode${F}`]: 'Active' }),
    ];
    const csv = toCsv(rowsToRecords(rows, ['ownerid', 'statuscode', 'name'], 'csv'));
    expect(csv.split('\r\n')).toEqual([
      'ownerid,ownerid__id,ownerid__table,statuscode,statuscode__value,name',
      ',,,,,A',
      'Jo,u1,systemuser,Active,1,B',
    ]);
  });

  it('moves the name and GUID to the front', () => {
    expect(Object.keys(orderKeys({ id: '1', state: 'x', name: 'n' }, ['name', 'id']))).toEqual(['name', 'id', 'state']);
  });
});
