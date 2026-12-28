import { execFileSync } from 'node:child_process';

const support = (p) =>
  /^tests\//.test(p) ||
  /^docs\//.test(p) ||
  /^scripts\//.test(p) ||
  /^\.github\//.test(p) ||
  /^(package|tsconfig|vite\.)/.test(p) ||
  p === 'public/insight-release.json' ||
  p === 'public/deploy-version.txt' ||
  // Data-only evidence for the 2026-09-30 recovery, not a second feature.
  p === 'public/pro-recovery-20260930.json' ||
  p === 'src/insight-release.ts' ||
  p === 'public/note-insight-notification-v3.user.js';

// A confirmed save refreshes the same owner history across these three views.
const ownerSaveViews = new Set([
  'src/insight-confirmed-save.ts',
  'src/owner-workspace.tsx',
  'src/member-insight-unified-v4.tsx',
  'src/member-insight-notifications-final.tsx',
]);
const historyDelta = new Set([
  'src/insight-page-delta.ts',
  'src/member-insight-unified-v4.tsx',
  'src/member-insight-comments-final.tsx',
  'src/member-insight-notifications-final.tsx',
  'supabase/functions/insight-member-history/index.ts',
  'supabase/functions/insight-member-extras/index.ts',
  'supabase/functions/insight-comment-events/index.ts',
  'supabase/functions/insight-notification-feed-final/index.ts',
]);
const foregroundDeltaFiles = new Set([
  'src/insight-foreground-delta.ts','src/member-insight-live-v2.tsx',
  'src/member-insight-unified-v4.tsx','src/member-insight-comments-final.tsx',
  'supabase/functions/insight-member-api/index.ts','supabase/functions/insight-member-api/note.ts',
  'supabase/functions/insight-member-api/like-delta.ts','supabase/functions/insight-comment-refresh/index.ts',
  'supabase/migrations/20261224103000_like_delta_checks.sql'
]);
const rules = [
  ["unified-analysis", p => files.includes("src/member-insight-analytics-pro-v3.tsx") && (["src/member-insight-analysis-hub.tsx","src/member-insight-analytics-pro-v3.tsx","src/member-insight-analysis-summary-client.ts"].includes(p) || p.startsWith("supabase/functions/insight-notification-analysis-summary/"))],
  ['foreground-delta-refresh', (p) => files.includes('src/insight-foreground-delta.ts') && foregroundDeltaFiles.has(p)],
  ['history-return-delta', (p) => files.includes('src/insight-page-delta.ts') && historyDelta.has(p)],
  ['owner-save-propagation', (p) => files.includes('src/insight-confirmed-save.ts') && ownerSaveViews.has(p)],
  ['owner-history', (p) => p === 'src/insight-owner-masthead.css' || /^supabase\/functions\/insight-owner-history\//.test(p) || /^src\/owner-workspace\.(tsx|css)$/.test(p) || (files.includes('src/owner-workspace.tsx') && p==='src/member-insight-live-v2.tsx')],
  // Research pilot and its exact analysis-menu wiring form one feature.
  ['algorithm-lab', (p) => /^supabase\/functions\/insight-algorithm-(?:observe|research|archive)\//.test(p) || ['src/algorithm-article-studio.tsx','src/algorithm-saved-studio.tsx','public/insight-studio-capture-v1.js','src/algorithm-knowledge-model.ts','public/algorithm-research.html','public/algorithm-research-local.mjs','public/algorithm-peer-growth.mjs'].includes(p) || /^src\/algorithm-lab(?:-model|-diagnosis|-studio|-chart|-growth|-campaign|-panorama|-editor|-knowledge|-archive|-dashboard|-impact)?\.(?:tsx?|css)$/.test(p) || ((files.includes('src/algorithm-lab.tsx') || files.includes('src/algorithm-saved-studio.tsx')) && ['src/member-insight-analysis-hub.tsx','src/member-insight-analysis-menu.css','src/member-insight-live-v2.tsx'].includes(p))],
  ['tag-discovery', (p) => p === 'src/insight-tag-discovery.tsx' || /^supabase\/functions\/insight-tag-feed\//.test(p) || (p === 'src/member-insight-unified-v4.tsx' && files.includes('src/insight-tag-discovery.tsx'))],
  ['owner-note-actions', (p) => /^src\/owner-note-[a-z-]+\.(?:tsx?|css)$/.test(p) || /^public\/insight-owner-(?:(?:wake|device|session)-v1\.js|actions(?:-runtime-v2\.js|\.user\.js))$/.test(p) || /^supabase\/functions\/insight-owner-(?:actions|patrol)\//.test(p) || ['src/member-insight-own-likes.tsx','public/insight-own-like-capture-v1.js'].includes(p) || (p==='src/member-insight-unified-v4.tsx'&&files.includes('src/member-insight-own-likes.tsx'))],
  ['profile-card-paster', (p) => p === 'public/insight-likes-export.html' || /^public\/note-profile-card-(?:paster|likes300-fix)/.test(p) || /^supabase\/functions\/insight-likes-export\//.test(p)],
  ['data-lifecycle', (p) => p === 'src/insight-view-lifecycle.ts' || p === 'src/insight-member-db-fallback.ts'],
  ['recruitment-video', (p) => /^public\/recruitment\//.test(p)],
  // The route shell and its cache lifecycle are one deployment surface.
  // Other feature bodies remain separate; do not exempt all public/src files.
  ['app-shell', (p) => p === 'src/App.tsx' || p === 'src/main.tsx' || p === 'src/insight-browser-storage.ts' || p === 'src/insight-screen-loader.ts' || /^src\/home-screen-install\.(tsx|css)$/.test(p) || ['public/sw.js', 'public/insight-editor-isolation.js', 'public/insight-owner-nav.js', 'public/recovery.html'].includes(p)],
  ['notification-installer', (p) => p === 'public/notification-browser-install.html' || p === 'public/tool-setup.html' || /^public\/notification-(?:install|update|entry).*\.html$/.test(p)],
  ['notification-filter-settings', (p) => p === 'public/notification-filter-settings.html' || p === 'public/notification-filter.html'],
  ['notification-reader', (p) => /^public\/note-insight-notification-(?:reader|autoscan|network)/.test(p) || /^public\/note-insight-outgoing-comment-(?:capture|reader)-v1\.js$/.test(p)],
  ['notification-checkpoint', (p) => /^public\/note-insight-notification-checkpoint/.test(p)],
  ['notification-shell', (p) => /^public\/note-insight-notification-(?:runtime|dock-watch|fixed-dock|launcher|surface-guard|settings-route|loader)/.test(p)],
  ['notification-insight-ui', (p) => /^src\/(?:insight-notification-ui|member-insight-notifications)/.test(p) || (p === 'src/creator-avatar.tsx' && files.includes('src/member-insight-notifications-final.tsx')) || /^src\/member-insight-outgoing-comments\.(?:tsx|css)$/.test(p) || (files.includes('src/member-insight-notifications-final.tsx') && ['src/member-insight-live-v2.tsx','src/member-insight-live-v2.css','public/note-insight-notification-status-bridge-v1.js'].includes(p))],
  ['notification-backend', (p) => /^supabase\/functions\/insight-notification-/.test(p) || /^supabase\/functions\/insight-outgoing-comment-(?:ingest|history)\//.test(p)],
  ['dashboard', (p) => /(?:^|\/)(?:insight-)?dashboard/i.test(p) || /note-insight-dashboard/i.test(p)],
  ['auth-access', (p) => /^src\/(?:access-portal|insight-account-store)/.test(p) || /^supabase\/functions\/(?:insight-access|insight-access-reactivate|insight-code-login|insight-self-account|insight-recovery)/.test(p)],
  ['directory-catalog', (p) => p === 'public/directory-member.html' || /^src\/catalog-/.test(p) || /^supabase\/functions\/insight-participants/.test(p)],
  ['favorites', (p) => /favorite/i.test(p)],
  ['dm', (p) => /^src\/member-insight-dm\.(?:tsx|css)$/.test(p) || ['public/note-insight-dm-reader-v1.js', 'public/note-insight-dm.user.js'].includes(p)],
  ['games', (p) => /(?:^|\/)(?:game-|creator-world-game|match-game|creator-game-data)/i.test(p)],
  ['comments', (p) => /member-insight-comments|insight-comment-/i.test(p)],
  ['social', (p) => /member-insight-social|insight-social/i.test(p) || /^supabase\/functions\/insight-relations\//.test(p) || (p === 'src/member-insight-live-v2.tsx' && files.includes('supabase/functions/insight-relations/index.ts'))],
  ['analysis', (p) => /member-insight-(?:analysis|analytics|completeness|opportunity)/i.test(p)],
  ['membership', (p) => /insight-member-(?:extras|history)|member-portal/i.test(p)],
];

function classify(p) {
  if (support(p)) return null;
  for (const [name, match] of rules) if (match(p)) return name;
  if (/^(public|src|supabase\/functions)\//.test(p)) return 'unclassified:' + p;
  return null;
}

let files = [];
try {
  files = execFileSync('git', ['diff', '--name-only', 'HEAD^', 'HEAD'], { encoding: 'utf8' })
    .split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
} catch {
  console.log('feature-boundary: no parent commit; skipped');
  process.exit(0);
}

const grouped = new Map();
for (const file of files) {
  const group = classify(file);
  if (!group) continue;
  if (!grouped.has(group)) grouped.set(group, []);
  grouped.get(group).push(file);
}

if (grouped.size > 1) {
  console.error('\nFEATURE BOUNDARY VIOLATION');
  console.error('1回の更新で複数機能の本体ファイルが変更されています。機能ごとにコミットを分けてください。\n');
  for (const [group, list] of grouped) {
    console.error('[' + group + ']');
    for (const file of list) console.error('  - ' + file);
  }
  console.error('\n許可: 対象機能1つ + tests/docs/release metadata/shared wrapper。');
  process.exit(1);
}

const only = [...grouped.keys()][0] || 'support-only';
console.log('feature-boundary: OK -> ' + only);

