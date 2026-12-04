export const ISO_4217_URL = 'https://www.six-group.com/dam/download/financial-information/data-center/iso-currrency/lists/list-one.xml';
export const ISO_3166_URL = 'https://salsa.debian.org/iso-codes-team/iso-codes/-/raw/main/data/iso_3166-1.json';

// SIX publishes entity names rather than alpha-2 codes. Match exact normalized names.
const sixAliases = {
  'CONGO (THE DEMOCRATIC REPUBLIC OF THE)': 'CD',
  'FALKLAND ISLANDS (THE) [MALVINAS]': 'FK',
  'HOLY SEE (THE)': 'VA',
  'KOREA (THE DEMOCRATIC PEOPLE’S REPUBLIC OF)': 'KP',
  'KOREA (THE REPUBLIC OF)': 'KR',
  'MOLDOVA (THE REPUBLIC OF)': 'MD',
};
const nonCountryEntities = new Set([
  'EUROPEAN UNION',
  'INTERNATIONAL MONETARY FUND (IMF)',
  'MEMBER COUNTRIES OF THE AFRICAN DEVELOPMENT BANK GROUP',
  'SISTEMA UNITARIO DE COMPENSACION REGIONAL DE PAGOS "SUCRE"',
]);

// Existing choices for countries with multiple currencies or no SIX currency.
// Record reviewed choices so stable ambiguous listings do not produce weekly alerts.
const currencyChoices = {
  BT: { currency: 'BTN', listed: ['BTN', 'INR'] },
  GS: { currency: 'GBP', listed: [] },
  HT: { currency: 'HTG', listed: ['HTG', 'USD'] },
  LS: { currency: 'LSL', listed: ['LSL', 'ZAR'] },
  NA: { currency: 'NAD', listed: ['NAD', 'ZAR'] },
  PA: { currency: 'PAB', listed: ['PAB', 'USD'] },
  PS: { currency: 'ILS', listed: [] },
  SV: { currency: 'USD', listed: ['SVC', 'USD'] },
  VE: { currency: 'VES', listed: ['VED', 'VES'] },
  XK: { currency: 'EUR', listed: null },
};

function normalizeName(name) {
  return name.normalize('NFKD').toUpperCase()
    .replace(/\(THE\)/g, '').replace(/\(THE /g, '(')
    .replace(/[^A-Z0-9]/g, '');
}

function xmlText(entry, tag) {
  const match = entry.match(new RegExp('<' + tag + '>([^<]*)</' + tag + '>'));
  return match?.[1].trim().replace(/&(?:amp|apos|quot|lt|gt);/g, (entity) => ({
    '&amp;': '&', '&apos;': "'", '&quot;': '"', '&lt;': '<', '&gt;': '>',
  })[entity]);
}

export function parseCurrencyList(xml) {
  const published = xml.match(/<ISO_4217\b[^>]*\bPblshd="(\d{4}-\d{2}-\d{2})"/)?.[1];
  if (!published || !xml.includes('</ISO_4217>')) throw new Error('Invalid SIX currency list');

  const entities = new Map();
  const currencies = new Map();
  for (const [, entry] of xml.matchAll(/<CcyNtry>([\s\S]*?)<\/CcyNtry>/g)) {
    const name = xmlText(entry, 'CtryNm');
    const currency = xmlText(entry, 'Ccy');
    const currencyName = entry.match(/<CcyNm\b([^>]*)>([^<]*)<\/CcyNm>/);
    if (!name || !currencyName) throw new Error('Invalid entity in SIX currency list');

    if (currency) {
      const number = xmlText(entry, 'CcyNbr');
      const decimals = xmlText(entry, 'CcyMnrUnts');
      if (!/^[A-Z]{3}$/.test(currency) || !/^\d{3}$/.test(number ?? '') ||
          !/^(\d|N\.A\.)$/.test(decimals ?? '')) {
        throw new Error('Invalid SIX metadata for ' + currency);
      }
      const metadata = { numericCode: Number(number), minorUnits: decimals === 'N.A.' ? null : Number(decimals) };
      const previous = currencies.get(currency);
      if (previous && (previous.numericCode !== metadata.numericCode || previous.minorUnits !== metadata.minorUnits)) {
        throw new Error('Conflicting SIX metadata for ' + currency);
      }
      currencies.set(currency, metadata);
    } else if (currencyName[2].trim() !== 'No universal currency') {
      throw new Error('Missing SIX currency code for ' + name);
    }

    if (/\bIsFund="true"/.test(currencyName[1])) continue;
    if (!entities.has(name)) entities.set(name, new Set());
    if (currency) entities.get(name).add(currency);
  }

  if (!entities.size || !currencies.size) throw new Error('Empty SIX currency list');
  return { published, entities, currencies };
}

export function auditData(countries, isoCountries, { entities, currencies }) {
  if (!Array.isArray(isoCountries) || !isoCountries.length || isoCountries.some((country) =>
    !/^[A-Z]{2}$/.test(country.alpha_2 ?? '') || !/^[A-Z]{3}$/.test(country.alpha_3 ?? '') ||
    typeof country.name !== 'string'
  )) throw new Error('Invalid ISO 3166-1 country list');

  const knownCountries = new Map(isoCountries.map((country) => [country.alpha_2, country.alpha_3]));
  knownCountries.set('XK', 'XKX');
  const currentCountries = new Set(countries.map((country) => country.iso));
  const names = new Map();
  function addName(name, code) {
    if (!name) return;
    const key = normalizeName(name);
    if (!names.has(key)) names.set(key, new Set());
    names.get(key).add(code);
  }

  for (const { alpha_2, name, official_name, common_name } of isoCountries) {
    for (const alias of [name, official_name, common_name]) addName(alias, alpha_2);
  }
  for (const country of countries) addName(country.countryName, country.iso);
  for (const [name, code] of Object.entries(sixAliases)) addName(name, code);

  const review = [];
  const listedCurrencies = new Map();
  for (const [name, codes] of entities) {
    if (nonCountryEntities.has(name) || /^ZZ\d{2}_/.test(name)) continue;
    const matches = names.get(normalizeName(name));
    if (matches?.size !== 1) {
      review.push('Match SIX entity ' + JSON.stringify(name) + ' to an ISO 3166-1 country.');
      continue;
    }
    const [iso] = matches;
    if (!listedCurrencies.has(iso)) listedCurrencies.set(iso, new Set());
    for (const currency of codes) listedCurrencies.get(iso).add(currency);
  }

  for (const iso of knownCountries.keys()) {
    // ISO 4217 lists no universal currency for Antarctica.
    if (!currentCountries.has(iso) && (iso !== 'AQ' || listedCurrencies.get(iso)?.size !== 0)) {
      review.push(iso + ' appears in ISO 3166-1 and has no package entry.');
    }
  }

  const symbols = new Map();
  for (const { currency, symbol } of countries) {
    if (!symbols.has(currency)) symbols.set(currency, new Set());
    symbols.get(currency).add(symbol);
  }

  const changes = new Map();
  const minorUnits = new Map();
  const updates = [];
  for (const country of countries) {
    const { iso, countryName, alpha3 } = country;
    const current = country.currency;
    const fields = {};
    const label = iso + ' (' + countryName + ')';
    const officialAlpha3 = knownCountries.get(iso);
    if (!officialAlpha3) {
      review.push(label + ' no longer appears in ISO 3166-1.');
      continue;
    }
    if (officialAlpha3 !== alpha3) fields.alpha3 = officialAlpha3;

    const listed = listedCurrencies.get(iso);
    const candidates = listed ? [...listed].sort() : null;
    const choice = currencyChoices[iso];
    const acceptedChoice = choice?.currency === current &&
      JSON.stringify(choice.listed) === JSON.stringify(candidates);
    let next = current;
    if (candidates?.length === 1) {
      next = candidates[0];
    } else if (!acceptedChoice) {
      const description = candidates === null ? 'no matching SIX entry' :
        candidates.length === 0 ? 'no universal currency' : candidates.join(', ');
      review.push(label + ' uses ' + current + '; SIX lists ' + description + '.');
    }

    const metadata = currencies.get(next);
    if (!metadata || metadata.minorUnits === null) {
      review.push(label + ' has no usable ISO 4217 metadata for ' + next + '.');
    } else {
      if (next !== current) {
        fields.currency = next;
        const options = symbols.get(next);
        fields.symbol = options?.size === 1 ? [...options][0] : next;
        minorUnits.set(next, metadata.minorUnits);
      }
      if (metadata.numericCode !== country.numericCode) fields.numericCode = metadata.numericCode;
      if (next === current && metadata.minorUnits !== country.minorUnits) {
        if (!minorUnits.has(next)) {
          updates.push(next + ' minor units: ' + country.minorUnits + ' → ' + metadata.minorUnits);
        }
        minorUnits.set(next, metadata.minorUnits);
      }
    }

    if (Object.keys(fields).length) {
      changes.set(iso, fields);
      updates.push(label + ': ' + Object.entries(fields).map(([field, value]) =>
        field + ' ' + country[field] + ' → ' + value
      ).join(', '));
    }
  }

  return { changes, minorUnits, updates, review };
}
