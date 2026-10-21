import { SmialfileError } from "./errors";
import type { Smialfile } from "./schema";

const SECRET_REFERENCE = /\$\{([^}]*)\}/g;

function references(values: Record<string, string> | undefined): string[] {
  return Object.values(values ?? {}).flatMap((value) => [...value.matchAll(SECRET_REFERENCE)].map((match) => match[1] ?? ""));
}

export function validateFinal(smialfile: Smialfile, file: string): Smialfile {
  const declared = new Set(smialfile.secrets ?? []);
  const issues = Object.entries(smialfile.mcp ?? {}).flatMap(([name, server]) =>
    [...references(server.env), ...references(server.headers)]
      .filter((reference) => !declared.has(reference))
      .map((reference) => `${file}: mcp.${name}: \${${reference}} is not declared in secrets`),
  );
  if (!smialfile.targets?.length) issues.push(`${file}: targets: required (directly or through from)`);
  if (issues.length) throw new SmialfileError(issues);
  return smialfile;
}
