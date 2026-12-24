import { spawn } from "node:child_process";

/** Runs a program and gives back its exit code. The arguments never pass through a shell. */
export const run = (command: string, args: string[], quiet = false) =>
  new Promise<number>((done) => {
    const child = spawn(command, args, { stdio: quiet ? "ignore" : "inherit" });
    child.on("error", () => done(127));
    child.on("exit", (code) => done(code ?? 1));
  });

/** A Mac notification. The text is passed as an argument, so nothing in it can run as a script. */
export async function notify(title: string, message: string) {
  if (process.platform !== "darwin") return;
  await run("osascript", ["-e", "on run argv", "-e", "display notification (item 2 of argv) with title (item 1 of argv)", "-e", "end run", title, message], true);
}

export const openPage = (file: string) => (process.platform === "darwin" ? run("open", [file], true) : Promise.resolve(0));

/** A Mac that has just woken up takes a moment to get back online. */
export async function waitFor(check: () => Promise<unknown>, tries = 10, pauseMs = 30_000) {
  for (let i = 1; ; i++) {
    try {
      return await check();
    } catch (error) {
      const offline = ["ENOTFOUND", "EAI_AGAIN", "ENETUNREACH", "ENETDOWN", "EHOSTUNREACH", "ETIMEDOUT", "ECONNREFUSED"].includes((error as NodeJS.ErrnoException).code ?? "");
      if (!offline || i >= tries) throw error;
      await new Promise((r) => setTimeout(r, pauseMs));
    }
  }
}
