const BEGIN = "<!-- smial:begin -->";
const END = "<!-- smial:end -->";
const BLOCK = /\n?<!-- smial:begin -->\n([\s\S]*?)\n<!-- smial:end -->\n?/;

export function readBlock(content: string): string | undefined {
  return BLOCK.exec(content)?.[1];
}

export function writeBlock(content: string, value: string): string {
  const block = `${BEGIN}\n${value}\n${END}\n`;
  if (BLOCK.test(content)) return content.replace(/<!-- smial:begin -->\n[\s\S]*?\n<!-- smial:end -->\n?/, block);
  if (!content) return block;
  return `${content}${content.endsWith("\n") ? "" : "\n"}\n${block}`;
}

export function removeBlock(content: string): string {
  const match = BLOCK.exec(content);
  if (!match) return content;
  const before = content.slice(0, match.index).replace(/\n$/, "");
  const after = content.slice(match.index + match[0].length);
  return before && after ? `${before}\n\n${after}` : before ? `${before}\n` : after;
}
