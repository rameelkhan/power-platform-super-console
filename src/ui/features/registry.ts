import { lazy } from 'react';
import {
  Activity, Bug, Copy, Database, FileCode2, FileSearch, Fingerprint, History, Languages, List, ListTree, Send, Server, Settings,
  Eraser, ScanSearch, ShieldAlert, Zap, ShieldCheck, Stethoscope, Tags, Type, UserCheck, Variable, Wand2,
} from 'lucide-react';
import type { FeatureDefinition } from './types';

/**
 * Every PPSC tool, used by the console sidebar, workspace tabs, Ctrl+K search
 * and the popup quick actions. Components are lazy-loaded per tool.
 */
export const FEATURES: FeatureDefinition[] = [
  { id: 'impersonation', title: 'Impersonation Manager', description: 'Act on behalf of another user for PPSC API requests (CallerObjectId).', category: 'Environment & Identity', icon: UserCheck, keywords: ['impersonate', 'callerobjectid', 'delegate', 'user'], component: lazy(() => import('./impersonation/ImpersonationManager')), popup: true },
  { id: 'environments', title: 'Environments', description: 'Detected and saved environments, auth and colours.', category: 'Environment & Identity', icon: Server, keywords: ['org', 'connection', 'dev', 'prod'], component: lazy(() => import('./environments/EnvironmentsManager')) },
  { id: 'copy-id', title: 'Copy ID', description: 'Record, user, business unit, organization and other GUIDs.', category: 'Record & Form', icon: Fingerprint, keywords: ['guid', 'record id', 'user id'], component: lazy(() => import('./quick/CopyIds')), popup: true },
  { id: 'open-record', title: 'Open Record by ID', description: 'Open any record by table + GUID.', category: 'Record & Form', icon: FileSearch, keywords: ['navigate', 'guid'], component: lazy(() => import('./quick/OpenRecord')), popup: true },
  { id: 'open-list', title: 'Open List', description: 'Open a table list or system view.', category: 'Record & Form', icon: List, keywords: ['view', 'grid', 'navigate'], component: lazy(() => import('./quick/OpenList')), popup: true },
  { id: 'all-attributes', title: 'All Attributes (Record Inspector)', description: 'Inspect and edit every attribute with metadata-driven editors and execution control.', category: 'Record & Form', icon: Database, keywords: ['fields', 'columns', 'values', 'edit', 'bypass', 'inspector'], component: lazy(() => import('./recordInspector/RecordInspector')), popup: true },
  { id: 'form-inspector', title: 'Form Inspector', description: 'Inspect form context, controls, process, libraries and security (read-only).', category: 'Record & Form', icon: ScanSearch, keywords: ['inspect', 'form', 'controls', 'xrm', 'formcontext', 'libraries'], component: lazy(() => import('./formInspector/FormInspector')), popup: true },
  { id: 'god-mode', title: 'GOD Mode', description: 'Show all fields, make all optional and enable all on the current form (client-side, restorable).', category: 'Record & Form', icon: Zap, keywords: ['god', 'unlock', 'show hidden', 'required', 'editable', 'enable fields'], component: lazy(() => import('./godMode/GodMode')), popup: true },
  { id: 'logical-name-display', title: 'Logical Name Display Mode', description: 'Temporarily show logical names on the live form.', category: 'Record & Form', icon: Type, keywords: ['labels', 'toggle', 'schema'], component: lazy(() => import('./logicalNames/LogicalNameDisplayMode')), popup: true },
  { id: 'form-filler', title: 'Form Data Filler', description: 'Fill the form with realistic test data; generate PDF/TXT files.', category: 'Record & Form', icon: Wand2, keywords: ['test data', 'dummy', 'pdf', 'fill'], component: lazy(() => import('./formFiller/FormDataFiller')), popup: true },
  { id: 'record-cloner', title: 'Record Cloner', description: 'Clone a record with field selection and preview.', category: 'Record & Form', icon: Copy, keywords: ['duplicate', 'copy record'], component: lazy(() => import('./cloner/RecordCloner')), popup: true },
  { id: 'logical-names', title: 'Logical Name Explorer', description: 'Copy logical names of tables, columns, relationships, forms…', category: 'Metadata', icon: Tags, keywords: ['schema', 'copy logical name', 'entity'], component: lazy(() => import('./logicalNames/LogicalNameExplorer')), popup: true },
  { id: 'option-sets', title: 'Option Set Explorer', description: 'Global and local choices with values and localized labels.', category: 'Metadata', icon: ListTree, keywords: ['choice', 'picklist', 'optionset'], component: lazy(() => import('./optionSets/OptionSetExplorer')) },
  { id: 'translations', title: 'Translation Manager', description: 'Compare, edit, import and export labels across languages.', category: 'Metadata', icon: Languages, keywords: ['localization', 'labels', 'language'], component: lazy(() => import('./translations/TranslationManager')) },
  { id: 'access-checker', title: 'Access Checker', description: 'Check a user’s record privileges, access origin and model-driven app access.', category: 'Administration', icon: ShieldCheck, keywords: ['check access', 'privileges', 'security', 'roles', 'app access', 'permissions'], component: lazy(() => import('./accessChecker/AccessChecker')), popup: true },
  { id: 'env-vars', title: 'Environment Variables', description: 'Definitions vs current values; edit, create and delete values.', category: 'Administration', icon: Variable, keywords: ['environmentvariabledefinition', 'config'], component: lazy(() => import('./envVars/EnvironmentVariables')), popup: true },
  { id: 'plugin-traces', title: 'Plugin Trace Logs', description: 'Search, filter and export plug-in trace logs.', category: 'Administration', icon: Bug, keywords: ['trace', 'exception', 'plugin'], component: lazy(() => import('./pluginTraces/PluginTraceViewer')), popup: true },
  { id: 'audit-history', title: 'Audit History', description: 'Before/after audit history for records and tables.', category: 'Administration', icon: History, keywords: ['audit', 'changes', 'history'], component: lazy(() => import('./audit/AuditHistory')) },
  { id: 'audit-admin', title: 'Audit Administration', description: 'Audit configuration, bulk review, analysis and supported deletion.', category: 'Administration', icon: ShieldAlert, keywords: ['audit', 'retention', 'compliance'], component: lazy(() => import('./audit/AuditAdmin')) },
  { id: 'javascript', title: 'JavaScript Manager', description: 'Edit, diff, preview and publish web resources.', category: 'Development', icon: FileCode2, keywords: ['web resource', 'js', 'monaco', 'publish'], component: lazy(() => import('./javascript/JavaScriptManager')) },
  { id: 'playground', title: 'Web API Playground', description: 'Postman-style Dataverse Web API client with collections.', category: 'API', icon: Send, keywords: ['api', 'odata', 'postman', 'request', 'http'], component: lazy(() => import('./playground/Playground')), popup: true },
  { id: 'clear-site-data', title: 'Clear Cookies & Cache', description: 'Remove cookies and cached data for Dataverse environments to load changes faster.', category: 'Development', icon: Eraser, keywords: ['cookies', 'cache', 'clear', 'reload', 'hard refresh', 'indexeddb'], component: lazy(() => import('./siteData/ClearSiteData')), popup: true },
  { id: 'diagnostics', title: 'Connection Diagnostics', description: 'Test every request path to Dataverse (timing, status, errors).', category: 'System', icon: Stethoscope, keywords: ['slow', 'whoami', 'connection', 'debug', 'troubleshoot'], component: lazy(() => import('./diagnostics/ConnectionDiagnostics')), popup: true },
  { id: 'operations', title: 'Operation Log', description: 'Locally logged PPSC operations and Record Inspector updates.', category: 'System', icon: Activity, keywords: ['log', 'history'], component: lazy(() => import('./settings/OperationLog')) },
  { id: 'settings', title: 'Settings', description: 'Theme, read-only mode, shortcuts and configuration export.', category: 'System', icon: Settings, keywords: ['preferences', 'theme', 'shortcuts'], component: lazy(() => import('./settings/SettingsPanel')) },
];

export const FEATURE_MAP = new Map(FEATURES.map((f) => [f.id, f]));
export const CATEGORIES = Array.from(new Set(FEATURES.map((f) => f.category)));
