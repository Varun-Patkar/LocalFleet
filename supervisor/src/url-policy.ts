const HARNESS_PORT = 8799;

export const APP_URL = `http://127.0.0.1:${HARNESS_PORT}`;

export type UrlTargetDisposition = "internal" | "external-http" | "deny";

function parseUrl(target: string): URL | undefined {
  try {
    return new URL(target);
  } catch {
    return undefined;
  }
}

function isInternalAppUrl(target: string): boolean {
  const appUrl = parseUrl(APP_URL);
  const url = parseUrl(target);
  return appUrl !== undefined && url !== undefined && url.origin === appUrl.origin;
}

function isExternalHttpUrl(target: string): boolean {
  const url = parseUrl(target);
  return url !== undefined && (url.protocol === "http:" || url.protocol === "https:") && !isInternalAppUrl(target);
}

export function classifyNavigationTarget(target: string): UrlTargetDisposition {
  if (isInternalAppUrl(target)) {
    return "internal";
  }
  if (isExternalHttpUrl(target)) {
    return "external-http";
  }
  return "deny";
}

export function classifyOpenLinkTarget(target: string): UrlTargetDisposition {
  return classifyNavigationTarget(target);
}
