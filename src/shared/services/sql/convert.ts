/** Any-to-any conversion between SQL, FetchXML and OData. FetchXML is the common form. */
import type { DataverseClient } from '../../dataverse/DataverseClient';
import {
  entityForSet, fetchXmlEntities, fetchXmlToOData, loadODataContext, oDataSetName, oDataToFetchXml, type Conversion,
} from '../fetchxml/FetchXmlODataConverter';
import { formatXml } from '../fetchxml/FetchXmlModel';
import { describeWebApi } from './engine';
import { fetchXmlToSql } from './fetchToSql';
import { dataverseSchema } from './schema';
import { translateSql } from './translator';

export type QueryFormat = 'sql' | 'fetchxml' | 'odata';
export const FORMAT_LABEL: Record<QueryFormat, string> = { sql: 'SQL', fetchxml: 'FetchXML', odata: 'OData' };

export interface QueryConversion extends Conversion {
  /** The query as FetchXML, for a read-only test run. */
  fetchXml?: string;
  /** The output describes data changes; there is nothing to run or call. */
  notRunnable?: boolean;
}

async function odataToFetch(client: DataverseClient, input: string): Promise<Conversion> {
  const set = oDataSetName(input);
  const logical = set ? await entityForSet(client, set) : undefined;
  let known = logical ? [logical] : [];
  let r = oDataToFetchXml(input, await loadODataContext(client, known));
  // $expand targets need their own relationships: load the tables the result links to and convert again.
  for (let pass = 0; pass < 3 && r.output; pass++) {
    const more = fetchXmlEntities(r.output).filter((n) => !known.includes(n));
    if (!more.length) break;
    known = [...known, ...more];
    r = oDataToFetchXml(input, await loadODataContext(client, known));
  }
  return r;
}

export async function convertQuery(client: DataverseClient, from: QueryFormat, to: QueryFormat, input: string): Promise<QueryConversion> {
  if (from === to) throw new Error('Choose two different formats.');
  const warnings: string[] = [];
  let fetchXml: string;
  let notRunnable = false;

  if (from === 'sql') {
    const plan = await translateSql(input, dataverseSchema(client));
    warnings.push(...plan.warnings);
    if (plan.kind === 'metadata') return { output: '', warnings, error: 'metadata.* queries call the metadata API; they have no FetchXML or OData query form.' };
    if (plan.kind === 'select') fetchXml = plan.fetchXml;
    else {
      notRunnable = true;
      if (to === 'odata') {
        warnings.push('This is a data change: shown are the Web API requests it stands for. Nothing was sent.');
        return { output: await describeWebApi(client, plan), warnings, notRunnable };
      }
      if (plan.kind === 'insert') return { output: '', warnings, error: 'INSERT creates records; it has no FetchXML. Convert to OData to see the requests.' };
      warnings.push(`This is only the query that finds the records the ${plan.kind.toUpperCase()} would affect.`);
      fetchXml = plan.matchFetchXml;
    }
  } else if (from === 'odata') {
    const r = await odataToFetch(client, input);
    if (!r.output) return { ...r, output: '' };
    warnings.push(...r.warnings);
    fetchXml = r.output;
  } else fetchXml = input;

  if (to === 'fetchxml') {
    let output = fetchXml;
    try { output = formatXml(fetchXml); } catch { /* keep as built */ }
    return { output, warnings, fetchXml, notRunnable };
  }
  const ctx = await loadODataContext(client, fetchXmlEntities(fetchXml));
  const r: Conversion = to === 'sql' ? fetchXmlToSql(fetchXml, ctx) : fetchXmlToOData(fetchXml, ctx);
  return { ...r, warnings: [...new Set([...warnings, ...r.warnings])], fetchXml: r.output ? fetchXml : undefined, notRunnable };
}
