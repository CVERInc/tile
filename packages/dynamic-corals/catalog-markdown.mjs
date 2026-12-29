/** Whether a coral appears in a public coral catalog. `listed: false` in its metadata.json keeps a
 *  registry coral out of it: one a host injects itself (text-edit, into its own framed preview) is
 *  served by the registry but is not something a site owner installs. Absent means listed. */
export const listedInCatalog = (metadata) => !(metadata && metadata.listed === false);

export function renderUsage(metadata, heading = '##') {
  const code = value => `\`${String(value).replaceAll('|', '\\|')}\``;
  const rows = metadata.attributes.map(({ name: attribute, type, required, default: fallback, description, values, pattern }) => {
    const purpose = [description.replaceAll('|', '\\|')];
    if (values) purpose.push(`Values: ${values.map(code).join(', ')}.`);
    if (pattern) purpose.push(`Pattern: ${code(pattern)}.`);
    return `| ${code(attribute)} | ${type} | ${required ? 'yes' : 'no'} | ${fallback === null ? '—' : code(fallback)} | ${purpose.join(' ')} |`;
  });
  return [metadata.summary, '', `Author: \`${metadata.author}\`.`, '',
    ...(metadata.host ? [`Host: \`${metadata.host}\`. ${metadata.requirements}`, ''] : []),
    ...(listedInCatalog(metadata) ? [] : ['Not listed in the public coral catalog.', '']),
    ...(metadata.anyOf ? ['Requires one of: ' + metadata.anyOf.map(group => group.map(a => '`' + a + '`').join(' + ')).join(' or ') + '.', ''] : []),
    `${heading} Embed`, '', '```html', metadata.embed, '```', '', `${heading} Attributes`, '',
    '| Attribute | Type | Required | Default | Purpose |', '|---|---|---|---|---|', ...rows].join('\n');
}
