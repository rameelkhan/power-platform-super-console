import type { HttpMethod, RequestIdentity } from './dataverse';

export interface KeyValue {
  id: string;
  key: string;
  value: string;
  enabled: boolean;
  description?: string;
  /** Secret variables are kept in chrome.storage.session only (memory). */
  secret?: boolean;
}

export interface ApiRequestDefinition {
  id: string;
  name: string;
  description?: string;
  method: HttpMethod;
  /** Supports {{variables}}; relative paths resolve against the Web API root. */
  url: string;
  headers: KeyValue[];
  query: KeyValue[];
  body: string;
  /** 'file': the bytes of a file chosen when sending. The file itself is never saved, only its name. */
  bodyMode: 'none' | 'json' | 'raw' | 'file';
  fileName?: string;
  identity?: RequestIdentity;
  /** Unsupported Postman features preserved verbatim for re-export. */
  postmanExtras?: Record<string, unknown>;
  warnings?: string[];
  createdOn: string;
  modifiedOn: string;
}

export interface ApiFolder {
  id: string;
  name: string;
  description?: string;
  folders: ApiFolder[];
  requests: ApiRequestDefinition[];
}

export interface ApiCollection {
  id: string;
  name: string;
  description?: string;
  variables: KeyValue[];
  folders: ApiFolder[];
  requests: ApiRequestDefinition[];
  importedFrom?: 'postman-v2.0' | 'postman-v2.1';
  importWarnings?: string[];
  postmanExtras?: Record<string, unknown>;
  createdOn: string;
  modifiedOn: string;
}

export interface RequestHistoryEntry {
  id: string;
  at: string;
  environmentId: string;
  method: HttpMethod;
  url: string;
  status: number;
  durationMs: number;
  request: ApiRequestDefinition;
  impersonatedAs?: string;
}
