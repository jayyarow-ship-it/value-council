import { existsSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { relative } from "node:path";
import { parseArgs } from "node:util";
import { main } from "./args.ts";
import { weeklyConfig } from "../../config/scorecard.ts";
import { JOBS, label, plist } from "../lib/launchd.ts";
import { run } from "../lib/system.ts";

main(async () => {
  const { values } = parseArgs({ options: { on: { type: "boolean", default: false }, off: { type: "boolean", default: false } } });
  if (process.platform !== "darwin") throw new Error("The schedule uses macOS, so run this on your Mac");
  const agents = `${homedir()}/Library/LaunchAgents`;
  const file = (job: (typeof JOBS)[number]) => `${agents}/${label(job)}.plist`;
  const domain = `gui/${process.getuid!()}`;

  if (values.on === values.off) {
    for (const job of JOBS) console.log(`${job.name}: ${existsSync(file(job)) ? "on" : "off"}`);
    return console.log("To change it: npm run schedule -- --on (or --off)");
  }
  const folder = process.cwd();
  if (values.on) {
    // macOS keeps background jobs out of these folders unless the user grants access.
    if (/^(Desktop|Documents|Downloads|Library\/Mobile Documents)(\/|$)/.test(relative(homedir(), folder))) {
      throw new Error(`macOS blocks scheduled jobs from ${folder}. Move the value-council folder to your home folder first, then run this again`);
    }
    if (!existsSync(".env")) throw new Error("No .env here. Run this from the value-council folder");
    await mkdir("logs", { recursive: true });
    await mkdir(agents, { recursive: true });
  }
  for (const job of JOBS) {
    await run("launchctl", ["bootout", `${domain}/${label(job)}`], true); // fails harmlessly if it wasn't on
    if (values.off) {
      await rm(file(job), { force: true });
      continue;
    }
    await writeFile(file(job), plist(job, folder, process.execPath));
    if ((await run("launchctl", ["bootstrap", domain, file(job)])) !== 0) throw new Error(`macOS didn't accept the ${job.name} job`);
  }
  if (values.off) return console.log("The schedule is off. Nothing will run or spend by itself");
  console.log("The schedule is on:");
  console.log("  Daily check: Tuesday to Saturday at 7:41 am, free. It only notifies you if something happened");
  console.log(`  Weekly brief: Saturday at 9:12 am, spending at most $${(weeklyConfig.analystSpend + weeklyConfig.chairSpend).toFixed(2)}`);
  console.log("If the Mac is asleep, a run starts when it wakes. If it's switched off, that run is missed.");
  console.log("To stop: npm run schedule -- --off");
});
