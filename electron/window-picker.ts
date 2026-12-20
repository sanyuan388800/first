import { spawnSync } from 'node:child_process';

export interface DiscoveredWindow {
  pid: number;
  processName: string;
  title: string;
}

export function discoverVisibleWindows(scriptPath: string): DiscoveredWindow[] {
  const result = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
    { windowsHide: true, encoding: 'utf8', timeout: 15000 },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(result.stderr?.trim() || `window list script exited with ${result.status}`);
  }
  const text = (result.stdout || '').replace(/^\uFEFF/, '').trim();
  if (!text) return [];
  const parsed: unknown = JSON.parse(text);
  const rows = Array.isArray(parsed) ? parsed : [parsed];
  return rows.flatMap((row) => {
    if (!row || typeof row !== 'object') return [];
    const record = row as Record<string, unknown>;
    const processName = typeof record.processName === 'string' ? record.processName.trim() : '';
    const title = typeof record.title === 'string' ? record.title.trim() : '';
    const pid = typeof record.pid === 'number' ? record.pid : 0;
    if (!processName || !title || !Number.isInteger(pid) || pid <= 0) return [];
    return [{ pid, processName, title }];
  });
}
