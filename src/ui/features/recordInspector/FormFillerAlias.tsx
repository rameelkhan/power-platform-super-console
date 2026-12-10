import type { FeatureProps } from '../types';
import FormDataFiller from '../formFiller/FormDataFiller';
import RecordInspector from './RecordInspector';

/**
 * Backward-compatible entry for the old "Form Data Filler" tool id. In the popup it is
 * unchanged; in the console it opens the Record Workbench on its "Test data" view.
 */
export default function FormFillerAlias(props: FeatureProps) {
  if (props.compact) return <FormDataFiller {...props} />;
  return <RecordInspector {...props} params={{ ...(props.params ?? {}), view: 'filler' }} />;
}
