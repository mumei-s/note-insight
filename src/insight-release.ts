import "./insight-dashboard-label-v19";
import "./insight-notification-enhancements-v17";
import "./insight-notification-ui-v18";
import "./insight-inline-updates-v1";
import "./insight-top-install-v16";
import "./insight-notification-update-route-v1";
import "./insight-update-guide-v18";

export const CURRENT_INSIGHT_APP_VERSION = "2027.01.02.3";
// App version evidence is emitted from the executing release module, not from the manifest.
// Importing release metadata outside a real browser must not block app startup.
if (typeof document !== "undefined" && typeof window !== "undefined" && document.documentElement?.setAttribute) {
  document.documentElement.setAttribute("data-mumei-insight-live-app-version", CURRENT_INSIGHT_APP_VERSION);
  window.dispatchEvent(new Event("mumei-insight-app-ready"));
}

export const CURRENT_NOTIFICATION_VERSION = "3.6.112";
export const CURRENT_DASHBOARD_VERSION = "1.8.3";
export const CURRENT_DM_VERSION = "1.4.23";
export const NOTIFICATION_VERSION_STORAGE_KEY = "mumei-notification-tool-version";
export const DASHBOARD_VERSION_STORAGE_KEY = "mumei-dashboard-tool-version";
export const DM_VERSION_STORAGE_KEY = "mumei-dm-tool-version";

export type InsightRelease = {
  appVersion: string;
  notificationVersion: string;
  dashboardVersion: string;
  dmVersion?: string;
  releasedAt?: string;
  appLabel?: string;
  notificationLabel?: string;
  dashboardLabel?: string;
  dmLabel?: string;
};

export function compareVersions(a: string, b: string) {
  const pa=String(a||"").split(".").map(v=>Number((v.match(/\d+/)||["0"])[0]));
  const pb=String(b||"").split(".").map(v=>Number((v.match(/\d+/)||["0"])[0]));
  const n=Math.max(pa.length,pb.length);
  for(let i=0;i<n;i++){const av=pa[i]||0,bv=pb[i]||0;if(av!==bv)return av>bv?1:-1}
  return 0;
}

export function versionDiffers(current: string, latest: string) {
  return Boolean(current && latest && compareVersions(current,latest)<0);
}

declare global {
  interface Window {
    MumeiInsightAutoRelease?: () => Promise<Partial<InsightRelease>>;
  }
}

async function loadReleaseManifest(): Promise<Partial<InsightRelease>> {
  const url = `${import.meta.env.BASE_URL}insight-release.json?ts=${Date.now()}`;
  const controller = new AbortController(), timer = window.setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(url, { cache: "no-store", signal: controller.signal });
    if (!response.ok) throw new Error(`RELEASE_MANIFEST_${response.status}`);
    return await response.json();
  } finally { window.clearTimeout(timer); }
}

// A blocked banner script must not make each mounted panel fetch separately.
let fallbackRequest: Promise<Partial<InsightRelease>> | undefined;
let fallbackStarted = -Infinity;
let fallbackPending = false;
function automaticManifest() {
  if (window.MumeiInsightAutoRelease) return window.MumeiInsightAutoRelease();
  const now = Date.now();
  if (!fallbackRequest || (!fallbackPending && (now < fallbackStarted || now - fallbackStarted >= 2000))) {
    fallbackStarted = now;
    fallbackPending = true;
    fallbackRequest = loadReleaseManifest().finally(() => { fallbackPending = false; });
  }
  return fallbackRequest;
}

export async function fetchInsightRelease(automatic = false): Promise<InsightRelease> {
  // Explicit checks always go to the network, even inside the resume window.
  const payload = await (automatic ? automaticManifest() : loadReleaseManifest());
  if (!payload?.appVersion || !payload.notificationVersion || !payload.dashboardVersion) {
    throw new Error("RELEASE_MANIFEST_INVALID");
  }
  return {
    appVersion: String(payload.appVersion),
    notificationVersion: String(payload.notificationVersion),
    dashboardVersion: String(payload.dashboardVersion),
    dmVersion: payload.dmVersion ? String(payload.dmVersion) : undefined,
    releasedAt: payload.releasedAt ? String(payload.releasedAt) : undefined,
    appLabel: payload.appLabel ? String(payload.appLabel) : undefined,
    notificationLabel: payload.notificationLabel ? String(payload.notificationLabel) : undefined,
    dashboardLabel: payload.dashboardLabel ? String(payload.dashboardLabel) : undefined,
    dmLabel: payload.dmLabel ? String(payload.dmLabel) : undefined,
  };
}








