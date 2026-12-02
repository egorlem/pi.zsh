import { createEnvContext, type EnvContext, type Profile, type StartupMode } from "./env.ts";
import { errorMessage, resolveExistingDirectory } from "./paths.ts";

export interface ToolEnvOptions {
  profile: Profile;
  startup: StartupMode;
  shellPath?: string;
  home?: string;
  zdotdir?: string;
  path?: string;
  extra?: Record<string, string>;
}

/** Resolve a tool's cwd against the session cwd and require a directory. */
export function resolveToolCwd(
  sessionCwd: string,
  cwd: string | undefined,
): string {
  return resolveExistingDirectory(sessionCwd, cwd ?? ".", "cwd");
}

/** Resolve fixtures against the session cwd and build the zsh environment. */
export async function resolveToolEnv(
  sessionCwd: string,
  options: ToolEnvOptions,
): Promise<EnvContext> {
  const home = options.home
    ? resolveExistingDirectory(sessionCwd, options.home, "home")
    : undefined;
  const zdotdir = options.zdotdir
    ? resolveExistingDirectory(sessionCwd, options.zdotdir, "zdotdir")
    : undefined;

  try {
    return await createEnvContext({
      profile: options.profile,
      startup: options.startup,
      shellPath: options.shellPath,
      home,
      zdotdir,
      path: options.path,
      extra: options.extra,
    });
  } catch (error) {
    throw new Error(`[env] ${errorMessage(error)}`);
  }
}
