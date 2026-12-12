// The seams between belayd and the operating system (ADR 0045). Product code asks `platform/` for paths, a background service,
// a port scan and a notification; only the folders under here know about launchd, systemd, lsof, ss, netstat or osascript.

export type OsId = "darwin" | "linux" | "win32";

/** Runs a program (argv[0] is the program) and returns its exit code and output. Injected so tests spawn nothing real. */
export type Exec = (argv: string[]) => Promise<{ code: number; stdout: string }>;
/** Same, with stderr folded into `out` (for service managers, whose errors we show the person). */
export type Sh = (argv: string[]) => Promise<{ code: number; out: string }>;

export interface Paths {
  os: OsId;
  home: string;
  /** Belay's per-user data folder (sockets, app state). */
  appDir: string;
  /** belayd's socket when the app runs it. */
  belaydSocket: string;
  /** The webhook trigger socket (`belay-trigger`). */
  hooksSocket: string;
  /** The agent hook socket (`belay-hook`). */
  agentHooksSocket: string;
  /** Headless state folder (default `~/.belay/headless`). */
  headlessDir: string;
  /** belayd's socket in headless mode. */
  headlessSocket: string;
  /** Where the background-service definition is written (LaunchAgents, systemd user units, or Belay's own folder on Windows). */
  serviceDir: string;
}

export interface Listener { pid: number; command: string; port: number; address: string }
export type ScannedListener = Listener & { /** The process's working folder; absent when the OS cannot say. */ cwd?: string };

export interface PortScanner {
  /** Every TCP listener this user can see. Empty when the OS tool is missing or fails. Never throws. */
  scan(): Promise<ScannedListener[]>;
}

export type ServiceResult<T> = ({ ok: true } & T) | { ok: false; why: string };

export interface ServiceStatus { installed: boolean; ours: boolean; loaded: boolean; path: string }

/** Keeps `belayd --headless` running with nobody logged in to the app. Off unless the person installs it. */
export interface BackgroundService {
  /** Where the definition file is written. */
  path(): string;
  /** The exact text that would be written, shown before anything is. */
  definition(listen?: string): string;
  install(listen?: string): Promise<ServiceResult<{ path: string; loaded: boolean; note: string }>>;
  uninstall(): Promise<ServiceResult<{ removed: boolean }>>;
  status(): Promise<ServiceStatus>;
}

export interface Notifier {
  /** Show a system notification. False when the OS has no way to (never throws). */
  notify(n: { title: string; body: string }): Promise<boolean>;
}

export interface Platform {
  os: OsId;
  paths: Paths;
  ports: PortScanner;
  service: BackgroundService;
  notifier: Notifier;
}
