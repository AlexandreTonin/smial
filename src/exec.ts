import { spawn } from "node:child_process";

export type Execution = { code: number | null; stdout: string; failure?: string };
export type ExecOptions = { cwd?: string; input?: string; seconds: number; env?: NodeJS.ProcessEnv; stderr?: "inherit" | "merge" | "ignore" };

export function execute(file: string, args: string[], { cwd, input = "", seconds, env, stderr = "inherit" }: ExecOptions): Promise<Execution> {
  return new Promise((resolve) => {
    const child = spawn(file, args, { cwd, env, detached: true, stdio: ["pipe", "pipe", stderr === "merge" ? "pipe" : stderr] });
    let stdout = "";
    const timer = setTimeout(() => {
      try {
        process.kill(-child.pid!, "SIGKILL");
      } catch {}
      resolve({ code: null, stdout, failure: `timed out after ${seconds}s` });
    }, seconds * 1000);
    child.stdout!.on("data", (chunk) => (stdout += chunk));
    if (stderr === "merge") child.stderr!.on("data", (chunk) => (stdout += chunk));
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({ code: null, stdout, failure: error.message });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, ...(code !== 0 && { failure: `exited with code ${code}` }) });
    });
    child.stdin!.on("error", () => {});
    child.stdin!.end(input);
  });
}

export const shell = (command: string, options: ExecOptions) => execute("sh", ["-c", command], options);
