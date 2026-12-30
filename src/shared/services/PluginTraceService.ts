import type { DataverseClient } from '../dataverse/DataverseClient';
import { odataString } from '../dataverse/DataverseClient';
import { normalizeGuid } from '../utils/guid';
import { FORMATTED } from './RecordService';

export interface PluginTrace {
  id: string;
  createdOn: string;
  typeName: string;
  messageName: string;
  primaryEntity: string;
  mode: string;
  operationType: string;
  depth: number;
  durationMs: number | null;
  startTime?: string;
  correlationId?: string;
  requestId?: string;
  exception?: string;
  messageBlock?: string;
  profile?: string;
  hasException: boolean;
  pluginStepId?: string;
}

export interface TraceFilter {
  typeName?: string;
  correlationId?: string;
  exceptionText?: string;
  messageName?: string;
  entity?: string;
  /** ISO, included. */
  from?: string;
  /** ISO, not included. */
  before?: string;
  onlyExceptions?: boolean;
}

export type TraceLevel = 0 | 1 | 2;
export const TRACE_LEVELS: Record<TraceLevel, { label: string; hint: string }> = {
  0: { label: 'Off', hint: 'Nothing is written. Existing logs stay until deleted.' },
  1: { label: 'Exception', hint: 'Only runs that throw are logged. The normal setting for production.' },
  2: { label: 'All', hint: 'Every plug-in and workflow-activity run is logged, including its trace text. For short debugging sessions: it fills storage quickly and slows busy environments.' },
};

export function buildTraceFilter(f: TraceFilter): string {
  const parts: string[] = [];
  if (f.typeName) parts.push(`contains(typename,${odataString(f.typeName)})`);
  if (f.correlationId) parts.push(`correlationid eq ${normalizeGuid(f.correlationId) || '00000000-0000-0000-0000-000000000000'}`);
  if (f.exceptionText) parts.push(`contains(exceptiondetails,${odataString(f.exceptionText)})`);
  if (f.messageName) parts.push(`messagename eq ${odataString(f.messageName)}`);
  if (f.entity) parts.push(`primaryentity eq ${odataString(f.entity)}`);
  if (f.from) parts.push(`createdon ge ${new Date(f.from).toISOString()}`);
  if (f.before) parts.push(`createdon lt ${new Date(f.before).toISOString()}`);
  if (f.onlyExceptions) parts.push(`exceptiondetails ne null and exceptiondetails ne ''`);
  return parts.join(' and ');
}

export function mapTrace(r: Record<string, any>): PluginTrace {
  return {
    id: r.plugintracelogid,
    createdOn: r.createdon,
    typeName: r.typename ?? '',
    messageName: r.messagename ?? '',
    primaryEntity: r.primaryentity ?? '',
    mode: r[`mode${FORMATTED}`] ?? (r.mode === 1 ? 'Asynchronous' : 'Synchronous'),
    operationType: r[`operationtype${FORMATTED}`] ?? String(r.operationtype ?? ''),
    depth: r.depth ?? 0,
    durationMs: r.performanceexecutionduration ?? null,
    startTime: r.performanceexecutionstarttime,
    correlationId: r.correlationid,
    requestId: r.requestid,
    exception: r.exceptiondetails || undefined,
    messageBlock: r.messageblock || undefined,
    profile: r.profile || undefined,
    hasException: !!r.exceptiondetails,
    pluginStepId: r.pluginstepid,
  };
}

export const PluginTraceService = {
  async page(client: DataverseClient, filter: TraceFilter, pageSize = 50, nextLink?: string): Promise<{ traces: PluginTrace[]; nextLink?: string; count?: number }> {
    const f = buildTraceFilter(filter);
    const path =
      nextLink ??
      'plugintracelogs?$select=plugintracelogid,createdon,typename,messagename,primaryentity,mode,operationtype,depth,performanceexecutionduration,performanceexecutionstarttime,correlationid,requestid,exceptiondetails,messageblock,profile,pluginstepid' +
        `${f ? `&$filter=${encodeURIComponent(f)}` : ''}&$orderby=createdon desc&$count=true`;
    const page = await client.getPage<Record<string, any>>(path, pageSize);
    return { traces: page.value.map(mapTrace), nextLink: page['@odata.nextLink'], count: page['@odata.count'] };
  },

  async settings(client: DataverseClient): Promise<{ level: number; label: string }> {
    const r = await client.get<{ value: any[] }>('organizations?$select=plugintracelogsetting');
    const level = r.value[0]?.plugintracelogsetting ?? 0;
    return { level, label: r.value[0]?.[`plugintracelogsetting${FORMATTED}`] ?? ['Off', 'Exception', 'All'][level] ?? String(level) };
  },

  /** Turn organization-wide plug-in trace logging Off (0), to Exception (1) or All (2). Returns the value read back. */
  async setLevel(client: DataverseClient, level: TraceLevel): Promise<number> {
    const r = await client.get<{ value: { organizationid: string }[] }>('organizations?$select=organizationid');
    const id = r.value[0]?.organizationid;
    if (!id) throw new Error('The organization record could not be found.');
    await client.patch(`organizations(${normalizeGuid(id)})`, { plugintracelogsetting: level }, { operation: `Set plug-in trace logging to ${TRACE_LEVELS[level].label}`, headers: { 'If-Match': '*' } });
    return (await PluginTraceService.settings(client)).level;
  },
};
