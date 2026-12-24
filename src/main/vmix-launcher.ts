import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { win32 } from "node:path";

/** Loading a big preset can take a while; after this the console says something is wrong. */
const OPEN_TIMEOUT_MS = 120_000;

export type VmixLauncherOptions = {
  /** What the church chose: a preset to open, and where vMix is if not the usual place. */
  getFiles: () => { preset?: string; program?: string };
  /** Is vMix answering right now? */
  isConnected: () => Promise<boolean>;
  isRunning: () => Promise<boolean>;
  findProgram: () => string | undefined;
  fileExists: (path: string) => boolean;
  /** Open a file as if double-clicked; returns an error message, or "" when it worked. */
  openPath: (path: string) => Promise<string>;
  onChange: () => void;
  timeoutMs?: number;
};

export type VmixLauncher = {
  /** auto: asked for by the setting, not a person, so only once each time the app runs. */
  open: (auto: boolean) => Promise<void>;
  /** Call when vMix answers. True if it was the console that opened it. */
  arrived: () => boolean;
  opening: () => boolean;
  problem: () => string | undefined;
  stop: () => void;
};

export function createVmixLauncher(options: VmixLauncherOptions): VmixLauncher {
  let opening = false;
  let autoTried = false;
  let problem: string | undefined;
  let timer: NodeJS.Timeout | null = null;

  const finish = (message?: string) => {
    if (timer) clearTimeout(timer);
    timer = null;
    opening = false;
    problem = message;
    options.onChange();
  };

  return {
    async open(auto) {
      if (opening || (auto && autoTried)) return;
      if (auto) autoTried = true;
      opening = true;
      problem = undefined;
      options.onChange();
      try {
        if (await options.isConnected()) return finish();
        // A second copy of vMix would fight the first one for the cameras.
        if (await options.isRunning()) {
          return finish("vMix is already open, but its Web Controller isn't answering. In vMix, open Settings, Web Controller, and tick Enable.");
        }
        const { preset, program } = options.getFiles();
        if (preset && !options.fileExists(preset)) return finish(`Can't find the preset ${win32.basename(preset)}. Choose it again in Settings, Stream.`);
        const target = preset ?? (program && options.fileExists(program) ? program : options.findProgram());
        if (!target) return finish("Can't find vMix on this computer. Choose where it is in Settings, Stream.");
        const error = await options.openPath(target);
        if (error) return finish(`Couldn't open vMix (${error}).`);
        if (!opening) return;
        timer = setTimeout(() => finish("vMix is taking a long time. Check its window for a question, and that Web Controller is switched on."), options.timeoutMs ?? OPEN_TIMEOUT_MS);
      } catch (error) {
        finish(`Couldn't open vMix (${error instanceof Error ? error.message : "unknown error"}).`);
      }
    },
    arrived() {
      // The timer only runs once vMix has been asked to open.
      const byUs = timer !== null;
      if (byUs || problem) finish();
      return byUs;
    },
    opening: () => opening,
    problem: () => problem,
    stop() {
      if (timer) clearTimeout(timer);
      timer = null;
      opening = false;
    },
  };
}

/** Where vMix's installer puts it. */
export function findVmixProgram(env: NodeJS.ProcessEnv = process.env, exists: (path: string) => boolean = existsSync): string | undefined {
  return [env["ProgramFiles(x86)"], env.ProgramFiles, "C:\\Program Files (x86)"]
    .filter((folder): folder is string => Boolean(folder))
    .flatMap((folder) => ["vMix64.exe", "vMix.exe"].map((name) => win32.join(folder, "vMix", name)))
    .find((path) => exists(path));
}

export function isVmixRunning(): Promise<boolean> {
  return new Promise((resolve) => {
    execFile("tasklist", ["/NH", "/FO", "CSV"], { windowsHide: true, maxBuffer: 4_000_000 }, (error, output) => {
      resolve(!error && /"vmix(64)?\.exe"/i.test(output));
    });
  });
}
