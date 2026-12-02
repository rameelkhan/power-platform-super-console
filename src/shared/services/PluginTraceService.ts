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
  from?: string;
  to?: string;
  onlyExceptions?: boolean;
}

export function buildTraceFilter(f: TraceFilter): string {
  const parts: string[] = [];
  if (f.typeName) parts.push(`contains(typename,${odataString(f.typeName)})`);
  if (f.correlationId) parts.push(`correlationid eq ${normalizeGuid(f.correlationId) || '00000000-0000-0000-0000-000000000000'}`);
  if (f.exceptionText) parts.push(`contains(exceptiondetails,${odataString(f.exceptionText)})`);
  if (f.messageName) parts.push(`messagename eq ${odataString(f.messageName)}`);
  if (f.entity) parts.push(`primaryentity eq ${odataString(f.entity)}`);
  if (f.from) parts.push(`createdon ge ${new Date(f.from).toISOString()}`);
  if (f.to) parts.push(`createdon le ${new Date(f.to).toISOString()}`);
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
};
