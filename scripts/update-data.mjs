import ts from 'typescript';

// Update only the relevant literals while preserving the checked-in table's layout.
export function updateDataSource(source, { changes, minorUnits }) {
  const file = ts.createSourceFile('data.ts', source, ts.ScriptTarget.Latest, true);
  if (file.parseDiagnostics.length) throw new Error('Cannot update invalid src/data.ts');
  const variables = file.statements.filter(ts.isVariableStatement)
    .flatMap((statement) => [...statement.declarationList.declarations]);
  const edits = [];
  function properties(variable) {
    const node = variables.find((declaration) => declaration.name.getText(file) === variable)?.initializer;
    if (!node || !ts.isObjectLiteralExpression(node)) throw new Error('Missing ' + variable + ' table');
    if (!node.properties.every(ts.isPropertyAssignment)) throw new Error('Unexpected shape of ' + variable);
    return node;
  }
  function property(node, name) {
    return node.properties.find((entry) => entry.name.getText(file) === name);
  }
  function replace(node, value) {
    if (!node) throw new Error('Missing literal to update');
    const valid = typeof value === 'string' ? ts.isStringLiteral(node) : ts.isNumericLiteral(node);
    if (!valid) throw new Error('Unexpected literal at ' + node.getText(file));
    if (node.getText(file) !== JSON.stringify(value)) {
      edits.push({ start: node.getStart(file), end: node.getEnd(), text: JSON.stringify(value) });
    }
  }

  const countryTable = properties('countries');
  for (const [iso, fields] of changes) {
    const country = property(countryTable, iso)?.initializer;
    if (!country || !ts.isObjectLiteralExpression(country)) throw new Error('Missing country ' + iso);
    for (const [field, value] of Object.entries(fields)) {
      replace(property(country, field)?.initializer, value);
    }
  }

  const unitTable = properties('minorUnits');
  const entries = [];
  for (const [currency, unit] of minorUnits) {
    const existing = property(unitTable, currency);
    if (existing) replace(existing.initializer, unit);
    else entries.push('  ' + currency + ': ' + unit + ',\n');
  }
  if (entries.length) {
    if (unitTable.properties.length && !unitTable.properties.hasTrailingComma) {
      const end = unitTable.properties.at(-1).getEnd();
      edits.push({ start: end, end, text: ',' });
    }
    const end = unitTable.getEnd() - 1;
    edits.push({ start: end, end, text: entries.sort().join('') });
  }
  for (const { start, end, text } of edits.sort((a, b) => b.start - a.start)) {
    source = source.slice(0, start) + text + source.slice(end);
  }
  return source;
}
