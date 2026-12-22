import type * as React from 'react';

export interface FeatureProps {
  params?: Record<string, string>;
  /** Rendered inside the popup (compact layout). */
  compact?: boolean;
  /** Open another tool (console: new workspace tab; popup: navigate). */
  openTool?: (id: string, params?: Record<string, string>) => void;
}

export type FeatureCategory = 'Environment & Identity' | 'Record & Form' | 'Metadata' | 'Administration' | 'Data' | 'Development' | 'Power Pages' | 'API' | 'System';

export interface FeatureDefinition {
  id: string;
  title: string;
  description: string;
  category: FeatureCategory;
  icon: React.ComponentType<{ className?: string }>;
  keywords: string[];
  component: React.LazyExoticComponent<React.ComponentType<FeatureProps>>;
  /** Available as a quick action in the popup. */
  popup?: boolean;
}
