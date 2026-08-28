export function staleReadyTempPaths(readyPath: string, pid: number): string[] {
  return [`${readyPath}.${pid}.tmp`];
}

export function shouldRemoveOwnedReadyFile(raw: string, pid: number): boolean {
  try {
    const parsed = JSON.parse(raw) as { pid?: unknown };
    return parsed.pid === pid;
  } catch {
    return false;
  }
}