export const shellQuote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

export const shellWord = (value: string) => (/^[\w@%+=:,./-]+$/.test(value) ? value : shellQuote(value));
