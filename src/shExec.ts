import { exec } from "node:child_process";
import { promisify } from "node:util";
import { Effect } from "effect";

const execAsync = promisify(exec);

/**
 * Executes a shell command and returns the output.
 * If the command fails, returns error information in LLM-friendly format:
 *
 * ```
 * Error running command: <command>
 *
 * stderr: <stderr output> (if any)
 *
 * stdout: <stdout output> (if any)
 *
 * message: <error message> (if any - should be empty)
 * ```
 */
export default (command: string) =>
  Effect.tryPromise({
    try: async (signal) => {
      const { stdout, stderr } = await execAsync(command, { signal });
      const result = [];
      if (stdout) {
        result.push(stdout);
      }
      if (stderr) {
        result.push(`stderr: ${stderr}`);
      }
      return result.join("\n");
    },
    catch: (err) => {
      if (!(err instanceof Error)) {
        throw err;
      }

      const result = [`Error running command: ${command}`];
      if ("stderr" in err && err.stderr) {
        result.push(`stderr: ${err.stderr}`);
      }
      if ("stdout" in err && err.stdout) {
        result.push(`stdout: ${err.stdout}`);
      }
      if ("message" in err && err.message) {
        result.push(`message: ${err.message}`);
      }
      return result.join("\n\n");
    },
  });
