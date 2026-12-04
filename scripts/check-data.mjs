import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { getAllISOCodes } from '../dist/index.mjs';
import { ISO_4217_URL, ISO_3166_URL, auditData, parseCurrencyList } from './iso-data.mjs';
import { updateDataSource } from './update-data.mjs';

async function download(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error('HTTP ' + response.status + ' from ' + url);
  return response;
}

const [xml, iso3166] = await Promise.all([
  download(ISO_4217_URL).then((response) => response.text()),
  download(ISO_3166_URL).then((response) => response.json()),
]);
const official = parseCurrencyList(xml);
const result = auditData(getAllISOCodes(), iso3166['3166-1'], official);
const { updates, review } = result;
const update = process.argv[2] === '--update';

const report = [
  'Sources: [SIX ISO 4217 list (' + official.published + ')](' + ISO_4217_URL + ') and [ISO 3166-1](' + ISO_3166_URL + ').',
  ...(updates.length ? ['', '### Suggested data changes', ...updates.map((line) => '- ' + line)] : []),
  ...(review.length ? ['', '### Manual review', ...review.map((line) => '- ' + line)] : []),
  ...(!updates.length && !review.length ? ['', 'No data changes detected.'] : []),
].join('\n') + '\n';
console.log(report);
if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, report);

if (update) {
  if (updates.length) {
    const path = new URL('../src/data.ts', import.meta.url);
    const source = await readFile(path, 'utf8');
    await writeFile(path, updateDataSource(source, result));
  }
  if (process.argv[3]) await writeFile(process.argv[3], report);
  if (process.env.GITHUB_OUTPUT) {
    await appendFile(process.env.GITHUB_OUTPUT, 'needs-review=' + Boolean(review.length) + '\n');
  }
} else if (updates.length || review.length) {
  process.exitCode = 1;
}
