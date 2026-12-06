import { execFile } from "node:child_process";

export interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
}

/**
 * Run a command and collect what it printed. A non-zero exit is a result, not
 * an error: launchctl and systemctl answer "not loaded" that way. A command
 * that cannot be started at all comes back as code 127.
 */
export function exec(command: string, args: string[]): Promise<ExecResult> {
  return new Promise((resolve) => {
    execFile(command, args, { encoding: "utf8" }, (error, stdout, stderr) => {
      if (error && typeof error.code !== "number") {
        resolve({ code: 127, stdout: "", stderr: `${command}: ${error.message}` });
        return;
      }
      resolve({ code: error ? Number(error.code) : 0, stdout, stderr });
    });
  });
}

/** How the service managers run commands: `exec`, or a fake in tests. */
export type Runner = (command: string, args: string[]) => Promise<ExecResult>;

/** `run` for a command that has to succeed: throws with what it printed when it does not. */
export function mustSucceed(run: Runner) {
  return async (command: string, args: string[]): Promise<string> => {
    const result = await run(command, args);
    if (result.code !== 0) {
      const said = (result.stderr || result.stdout).trim();
      throw new Error(
        `${command} ${args.join(" ")} failed (exit ${result.code})${said ? `: ${said}` : ""}`,
      );
    }
    return result.stdout;
  };
}
