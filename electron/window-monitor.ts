import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { normalizeWatchedApps } from './app-names';

export interface WindowMonitorCallbacks {
  onUpdate: (active: boolean, activeApp: string | null) => void;
  log: (message: string) => void;
}

export class WindowMonitor {
  private child: ChildProcess | null = null;
  private stopped = false;

  constructor(
    private readonly apps: string[],
    private readonly excludePids: number[],
    private readonly pollIntervalMs: number,
    private readonly scriptPath: string,
    private readonly tempDir: string,
    private readonly callbacks: WindowMonitorCallbacks,
  ) {}

  start(): void {
    const appNames = normalizeWatchedApps(this.apps);
    if (!appNames.length) {
      this.callbacks.onUpdate(false, null);
      return;
    }
    fs.mkdirSync(this.tempDir, { recursive: true });
    this.callbacks.log(`starting window monitor for [${appNames.join(', ')}] every ${this.pollIntervalMs}ms`);
    const child = spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        this.scriptPath,
        '-Processes',
        appNames.join(','),
        '-ExcludePids',
        this.excludePids.join(','),
        '-IntervalMs',
        String(this.pollIntervalMs),
      ],
      {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, TEMP: this.tempDir, TMP: this.tempDir },
      },
    );
    this.child = child;

    const stdout = createInterface({ input: child.stdout! });
    stdout.on('line', (line) => {
      if (!line.startsWith('STATE\t')) return;
      const parts = line.split('\t');
      const active = parts[1] === '1';
      this.callbacks.onUpdate(active, active ? parts[2] || 'unknown' : null);
    });
    child.stderr!.setEncoding('utf8');
    child.stderr!.on('data', (chunk: string) => {
      const trimmed = chunk.trim();
      if (trimmed) this.callbacks.log(`window-monitor stderr: ${trimmed}`);
    });
    child.on('error', (error) => {
      this.callbacks.log(`window-monitor failed to start: ${error.message}`);
      this.callbacks.onUpdate(false, null);
    });
    child.on('exit', (code) => {
      if (!this.stopped) {
        this.callbacks.log(`window-monitor exited unexpectedly with code ${code}`);
        this.callbacks.onUpdate(false, null);
      }
    });
  }

  stop(): void {
    this.stopped = true;
    if (this.child && !this.child.killed) {
      this.child.kill();
    }
    this.child = null;
  }
}
