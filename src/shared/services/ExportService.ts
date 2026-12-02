import { downloadText, timestampForFile } from '../utils/browser';
import { toCsv } from '../utils/csv';

/** Uniform export helpers so every module produces consistent files. */
export const ExportService = {
  json(name: string, data: unknown) {
    downloadText(`${name}-${timestampForFile()}.json`, JSON.stringify(data, null, 2), 'application/json');
  },
  csv(name: string, rows: Record<string, unknown>[], columns?: string[]) {
    downloadText(`${name}-${timestampForFile()}.csv`, toCsv(rows, columns), 'text/csv;charset=utf-8', true);
  },
  text(fileName: string, text: string, mime = 'text/plain;charset=utf-8') {
    downloadText(fileName, text, mime);
  },
};

export const ImportService = {
  /** Open a file picker and resolve with the chosen file's text. */
  pickText(accept: string): Promise<{ name: string; text: string } | null> {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = accept;
      input.onchange = async () => {
        const f = input.files?.[0];
        if (!f) return resolve(null);
        resolve({ name: f.name, text: await f.text() });
      };
      input.click();
    });
  },
};
