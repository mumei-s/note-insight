import { readFileSync, writeFileSync } from 'node:fs';

// Update only this module in the current distribution. The legacy full builder
// predates later source-scope and quality fixes and must not overwrite them.
const path = 'public/note-profile-card-likes300-fix-v220.user.js';
const module = readFileSync('public/note-profile-card-paster-update-return.js', 'utf8').trim();
const start = '// BEGIN INCLUDED PROFILE UPDATE RETURN';
const end = '// END INCLUDED PROFILE UPDATE RETURN';
const block = start + '\n' + module + '\n' + end;
let source = readFileSync(path, 'utf8');
if (source.includes(start)) {
  const from = source.indexOf(start), to = source.indexOf(end, from);
  if (to < from || source.indexOf(start, from + start.length) !== -1) throw Error('Invalid update-return module boundary');
  source = source.slice(0, from) + block + source.slice(to + end.length);
} else {
  const anchor = source.match(/^owner\.__MUMEI_PROFILE_CARD_STANDALONE_VERSION__='[0-9.]+';$/m)?.[0];
  if (!anchor) throw Error('Standalone version anchor missing');
  source = source.replace(anchor, anchor + '\n' + block);
}
writeFileSync(path, source);
