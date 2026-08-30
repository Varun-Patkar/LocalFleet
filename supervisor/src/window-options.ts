// Electron-free window chrome policy so the platform matrix stays testable.
// Windows/macOS use a hidden frame (the web app draws its own 60px header);
// Linux keeps the native title bar, where a hidden frame would leave the user
// with no window controls at all.
export interface MainWindowChromeOptions {
  titleBarStyle: "hidden" | "default";
  titleBarOverlay?: { color: string; symbolColor: string; height: number };
}

const HEADER_HEIGHT = 60;

export function mainWindowChromeOptions(platform: NodeJS.Platform): MainWindowChromeOptions {
  if (platform === "win32") {
    return {
      titleBarStyle: "hidden",
      titleBarOverlay: { color: "#101418", symbolColor: "#f5f7fa", height: HEADER_HEIGHT },
    };
  }
  if (platform === "darwin") {
    return { titleBarStyle: "hidden" };
  }
  return { titleBarStyle: "default" };
}

export function mainWindowUrl(baseUrl: string, platform: NodeJS.Platform): string {
  if (platform !== "win32") return baseUrl;
  const url = new URL(baseUrl);
  url.searchParams.set("titleBarOverlay", "1");
  return url.toString();
}
