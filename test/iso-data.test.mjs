import test from 'node:test';
import assert from 'node:assert/strict';
import { auditData, parseCurrencyList } from '../scripts/iso-data.mjs';
import { updateDataSource } from '../scripts/update-data.mjs';

const country = { iso: 'CA', countryName: 'Canada', alpha3: 'CAN', currency: 'CAD', symbol: '$', numericCode: 124, minorUnits: 2 };
const isoCountries = [{ alpha_2: 'CA', alpha_3: 'CAN', name: 'Canada' }];
const kosovo = { iso: 'XK', countryName: 'Kosovo', alpha3: 'XKX', currency: 'EUR', symbol: '€', numericCode: 978, minorUnits: 2 };

function entry(name, currency, number, units, attributes = '') {
  return '<CcyNtry><CtryNm>' + name + '</CtryNm><CcyNm' + attributes + '>Currency</CcyNm><Ccy>' +
    currency + '</Ccy><CcyNbr>' + number + '</CcyNbr><CcyMnrUnts>' + units + '</CcyMnrUnts></CcyNtry>';
}

function audit(entries) {
  const euro = entry('EUROPEAN UNION', 'EUR', '978', '2');
  const xml = '<ISO_4217 Pblshd="2026-01-01"><CcyTbl>' + euro + entries.join('') + '</CcyTbl></ISO_4217>';
  return auditData([country, kosovo], isoCountries, parseCurrencyList(xml));
}

test('detects a country switching currencies even if the old code is still active', () => {
  const report = audit([
    entry('CANADA', 'USD', '840', '2'),
    entry('CANADA', 'USN', '997', '2', ' IsFund="true"'),
    entry('ZZ01_Test', 'CAD', '124', '2'),
  ]);
  assert.deepEqual(report.review, []);
  assert.deepEqual(report.changes.get('CA'), { currency: 'USD', symbol: 'USD', numericCode: 840 });
  assert.equal(report.minorUnits.get('USD'), 2);

  const source = [
    'export const countries = {',
    '  CA: { currency: "CAD", numericCode: 124, symbol: "$" },',
    '};',
    'export const minorUnits = {',
    '  CAD: 2,',
    '};',
    '',
  ].join('\n');
  const updated = updateDataSource(source, report);
  assert.match(updated, /CA: \{ currency: "USD", numericCode: 840, symbol: "USD" \}/);
  assert.match(updated, /CAD: 2,\n  USD: 2,\n/);
  assert.equal(updateDataSource(updated, report), updated);
});

test('flags competing currencies while fixing metadata for the chosen currency', () => {
  const report = audit([
    entry('CANADA', 'CAD', '124', '0'),
    entry('CANADA', 'USD', '840', '2'),
  ]);
  assert.deepEqual(report.review, ['CA (Canada) uses CAD; SIX lists CAD, USD.']);
  assert.equal(report.changes.size, 0);
  assert.equal(report.minorUnits.get('CAD'), 0);
});

test('rejects a malformed source feed', () => {
  assert.throws(() => parseCurrencyList('<html>Service unavailable</html>'), /Invalid SIX currency list/);
});
