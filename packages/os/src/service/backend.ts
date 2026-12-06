import type { ServiceManifest } from "./manifest.js";

/** What the OS says about a service's process right now. */
export interface RuntimeState {
  /** The OS has the unit loaded: launchd knows the job, systemd has it enabled or active. */
  loaded: boolean;
  running: boolean;
  pid: number | null;
  /** How the last process ended, when one has ended. */
  lastExit: number | null;
}

/**
 * One OS service manager. Each call does one thing and throws with the
 * manager's own words when it fails.
 */
export interface ServiceBackend {
  kind: "launchd" | "systemd";
  /** Where the unit file for `name` lives. */
  unitPath(name: string): string;
  /** Write the unit and start it, replacing a unit already installed under the name. */
  install(manifest: ServiceManifest): Promise<void>;
  /** Stop it and remove the unit. */
  uninstall(name: string): Promise<void>;
  start(name: string): Promise<void>;
  /** Stop it until the next `start`, login or boot. */
  stop(name: string): Promise<void>;
  restart(name: string): Promise<void>;
  state(name: string): Promise<RuntimeState>;
  /** What on this machine would keep services from working as expected. */
  warnings(): Promise<string[]>;
}
