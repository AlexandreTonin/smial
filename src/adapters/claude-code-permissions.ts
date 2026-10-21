const RULE = /^(\w+)\((.+)\)$/;

export function claudeCodeRules(rule: string): string[] {
  const [, action, pattern] = RULE.exec(rule) ?? [];
  switch (action) {
    case "shell":
      return [`Bash(${pattern})`];
    case "read":
      return [`Read(${pattern})`];
    case "write":
      return [`Edit(${pattern})`, `Write(${pattern})`];
    case "web":
      return [`WebFetch(domain:${pattern})`];
    case "mcp": {
      const [server, tool] = pattern!.split("/");
      return [tool && tool !== "*" ? `mcp__${server}__${tool}` : `mcp__${server}`];
    }
    default:
      throw new Error(`unknown permission action in ${rule}`);
  }
}
