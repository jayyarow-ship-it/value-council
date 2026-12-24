const escape = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);

export interface Job { name: "weekly" | "daily"; when: { Weekday: number; Hour: number; Minute: number }[] }
/** Local time; Weekday 0 is Sunday. A run missed while the Mac sleeps starts when it wakes. */
export const JOBS: Job[] = [
  { name: "weekly", when: [{ Weekday: 6, Hour: 9, Minute: 12 }] },
  // The mornings after trading days. Saturday's is early enough to stay clear of the weekly run.
  { name: "daily", when: [2, 3, 4, 5, 6].map((Weekday) => ({ Weekday, Hour: 7, Minute: 41 })) },
];
export const label = (job: Job) => `com.value-council.${job.name}`;

/** The file macOS reads to run a job. It holds no keys: those stay in .env. */
export function plist(job: Job, folder: string, node: string): string {
  const args = ["/usr/bin/caffeinate", "-i", node, "--import", "tsx", `src/cli/${job.name}.ts`];
  const log = `${folder}/logs/${job.name}.log`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${label(job)}</string>
  <key>ProgramArguments</key><array>${args.map((a) => `<string>${escape(a)}</string>`).join("")}</array>
  <key>WorkingDirectory</key><string>${escape(folder)}</string>
  <key>StandardOutPath</key><string>${escape(log)}</string>
  <key>StandardErrorPath</key><string>${escape(log)}</string>
  <key>StartCalendarInterval</key><array>
${job.when.map((w) => `    <dict>${Object.entries(w).map(([k, v]) => `<key>${k}</key><integer>${v}</integer>`).join("")}</dict>`).join("\n")}
  </array>
</dict></plist>
`;
}
