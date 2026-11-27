#!/usr/bin/env node
// Scrollback pre-commit privacy guard. Scans the STAGED version of every file.
// Exits non-zero (blocking the commit) if anything looks like personal export data.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const git = (args, opts = {}) => execFileSync('git', args, { cwd: root, maxBuffer: 256 * 1024 * 1024, ...opts });

const staged = git(['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z'], { encoding: 'utf8' })
  .split('\0')
  .filter(Boolean);

const problems = [];
const flag = (path, why) => problems.push(`  ${path}: ${why}`);

// 1. Forbidden paths (mirror of .gitignore data rules)
const forbiddenPath = [
  [/^data\/(raw|cache)\//, 'personal data folder'],
  [/^src\/generated\//, 'generated stats (personal)'],
  [/^public\/data\//, 'generated media/data (personal)'],
  [/\.zip$/i, 'ZIP archive'],
  [/(^|\/)instagram-[^/]*-20\d\d-[^/]*\//i, 'Instagram export folder'],
  [/(^|\/)(your_instagram_activity|personal_information|connections|logged_information|security_and_login_information|ads_information|apps_and_websites_off_of_instagram|preferences\/your_topics)\//, 'Instagram export folder name'],
  [/(^|\/)messages\/inbox\//, 'DM inbox folder'],
  [/^config\/[^/]*\.local\.json$/, 'local config (real usernames)'],
  [/(^|\/)\.env(\.(?!example$)[^/]*)?$/, 'env file'],
  [/(^|\/)\.claude\/settings\.local\.json$/, 'local Claude settings'],
];

// 2. Export-file content markers (checked on .json/.html outside fixtures/)
const EXPORT_JSON_KEYS = [
  'string_list_data', 'string_map_data', 'media_map_data', 'label_values',
  'relationships_following', 'relationships_followers', 'relationships_close_friends',
  'relationships_blocked_users', 'relationships_follow_requests_sent', 'relationships_unfollowed_users',
  'likes_media_likes', 'likes_comment_likes', 'comments_media_comments', 'saved_saved_media',
  'searches_user', 'searches_keyword', 'account_history_login_history', 'profile_user',
  'ig_profile', 'topics_your_topics', 'inferred_data_ig_interest', 'impressions_history_posts_seen',
];
const EXPORT_HTML_MARKERS = [
  /_a6-g|_a6-h|_a6-i|_a6-o|_a6-p|_a6-q|_a706|_3-95|_2pim|_2lek|_2lel/, // Meta export page CSS classes
  /<title>[^<]*(Instagram|Followers|Following|Liked posts|Comments|Saved posts|Login activity|Personal information)[^<]*<\/title>/i,
];

// 3. Secret / PII patterns (all staged files except lockfiles)
const LOCKFILE = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?)$/;
const FAKE_HANDLES = ['moonbase_renovations', 'cactus_whisperer', 'sir_loafs_a_lot'];
const ALLOWED_EMAIL_DOMAINS = /@(example\.(com|org|net)|test\.invalid|users\.noreply\.github\.com)$/i;
const piiPatterns = [
  ['email address', /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g, (m) => {
    const local = m.split('@')[0].toLowerCase();
    return ALLOWED_EMAIL_DOMAINS.test(m) || FAKE_HANDLES.includes(local);
  }],
  // Separators required, so epoch timestamps (e.g. 1717000000) don't trip it.
  ['phone number', /(?<![\d.])(\+?\d{1,3}[\s.-])?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}(?![\d.])|\+\d{10,14}(?!\d)/g, () => false],
  ['IPv4 address', /(?<![\d.])(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}(?![\d.])/g, (m) => /^(0\.0\.0\.0|127\.0\.0\.1)$/.test(m)],
  ['Bearer token', /Bearer\s+[A-Za-z0-9\-._~+/]{16,}=*/g, () => false],
  ['access_token value', /access_token=[^\s&"'`<>]{8,}/g, () => false],
];

// 4. Local denylist of real handles (gitignored, generated during inspection)
let denylist = [];
const denyPath = join(root, 'config', 'denylist.local.json');
if (existsSync(denyPath)) {
  try {
    const raw = JSON.parse(readFileSync(denyPath, 'utf8'));
    denylist = (Array.isArray(raw) ? raw : raw.terms || [])
      .map((t) => String(t).trim().toLowerCase())
      .filter((t) => t.length >= 3 && !FAKE_HANDLES.includes(t));
  } catch (e) {
    flag('config/denylist.local.json', `could not parse (${e.message}); fix it so the denylist check can run`);
  }
}
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const denyRes = denylist.map((t) => [t, new RegExp(`(?<![A-Za-z0-9_.])${escapeRe(t)}(?![A-Za-z0-9_])`, 'i')]);

for (const path of staged) {
  for (const [re, why] of forbiddenPath) if (re.test(path)) flag(path, `forbidden path (${why})`);

  let buf;
  try { buf = git(['show', `:${path}`]); } catch { continue; }
  if (buf.includes(0)) continue; // binary
  const text = buf.toString('utf8');
  const inFixtures = path.startsWith('fixtures/');
  const isSelf = path.startsWith('.githooks/');

  if (!inFixtures && /\.(json|html?)$/i.test(path)) {
    if (/\.json$/i.test(path)) {
      try {
        const obj = JSON.parse(text);
        const keys = new Set();
        const walk = (v, d) => {
          if (d > 3 || v === null || typeof v !== 'object') return;
          if (Array.isArray(v)) return v.slice(0, 5).forEach((x) => walk(x, d + 1));
          for (const k of Object.keys(v)) { keys.add(k); walk(v[k], d + 1); }
        };
        walk(obj, 0);
        const hit = EXPORT_JSON_KEYS.filter((k) => keys.has(k));
        if (hit.length) flag(path, `looks like an Instagram export JSON (keys: ${hit.join(', ')})`);
        if (keys.has('participants') && keys.has('messages')) flag(path, 'looks like a DM thread export');
      } catch { /* not JSON, ignore */ }
    } else if (EXPORT_HTML_MARKERS.some((re) => re.test(text))) {
      flag(path, 'looks like an Instagram export HTML page');
    }
  }

  if (!LOCKFILE.test(path) && !isSelf) {
    for (const [name, re, allowed] of piiPatterns) {
      for (const m of text.matchAll(re)) {
        if (!allowed(m[0])) { flag(path, `contains ${name}`); break; }
      }
    }
  }

  for (const [term, re] of denyRes) {
    if (re.test(text) || re.test(path)) { flag(path, `contains a denylisted handle (${term.slice(0, 2)}…)`); break; }
  }
}

if (problems.length) {
  console.error('\n✖ Scrollback privacy guard blocked this commit:\n');
  console.error(problems.join('\n'));
  console.error('\nUnstage the file(s) (git restore --staged <path>) or remove the personal data.');
  console.error('Matched values are not printed, on purpose.\n');
  process.exit(1);
}
