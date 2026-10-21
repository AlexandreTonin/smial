import { afterEach, beforeEach } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Env } from "../../src/paths";

export function useSandbox(): { env: Env; write: (path: string, content: string) => Promise<string>; cli: (...args: string[]) => { code: number; stdout: string; stderr: string } } {
  const env = { home: "", project: "" };
  let root = "";
  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), "smial-")));
    env.home = join(root, "home");
    env.project = join(root, "project");
    await mkdir(env.home, { recursive: true });
    await mkdir(env.project, { recursive: true });
  });
  afterEach(() => rm(root, { recursive: true, force: true }));
  return {
    env,
    async write(path, content) {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, content);
      return path;
    },
    cli(...args) {
      const proc = Bun.spawnSync(["bun", join(import.meta.dir, "../../src/cli.ts"), ...args], {
        cwd: env.project,
        env: { ...process.env, HOME: env.home, BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0" },
      });
      return { code: proc.exitCode ?? 1, stdout: proc.stdout.toString(), stderr: proc.stderr.toString() };
    },
  };
}
