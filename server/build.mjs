// 1. 把前台的規則（core／notify／roster）包成後端可以呼叫的模組，規則只有一份
// 2. 把前台網頁複製到 public/，並標記成「接上後端」的版本
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url)), root = join(here, '..');
const read = f => readFileSync(join(root, f), 'utf8');
const put = (f, s) => { let old; try { old = readFileSync(f, 'utf8'); } catch { /* 新檔 */ } if (old !== s) writeFileSync(f, s); };   // 內容沒變就不寫，避免 dev 一直重建

const EXPORTS = ['seed', 'ensureNotifyState', 'ensureRosterState', 'ensureCaseState', 'seedStaffMsgs', 'ensureRosterMonths', 'runJob', 'JOBS', 'splitState', 'joinState',
  'PERMS', 'permRoles', 'mayRole', 'isAdmin', 'ADMIN_ROLES', 'QUICK', 'shiftText', 'shiftDef', 'setShiftTime', 'addShift', 'attendanceOf', 'autoRoster', 'worksAt', 'suggestMachine', 'pickTech', 'techNotes', 'stepBack', 'undoStep', 'checklist', 'advance', 'reopenCase', 'switchPlan', 'setSharePaid', 'setFee', 'activePlans', 'STORE', 'getCase', 'staff', 'staffName', 'isActive', 'normPhone', 'stage', 'stageIdx', 'isDone', 'resource', 'nice', 'today', 'nowDT', 'dayOffset', 'dowLabel', 'slotForOwner', 'addLog',
  'managers', 'staffNotify', 'staffQuery', 'staffPunch', 'staffCallout', 'openCallout', 'isOncall', 'requestLeave', 'ackMsg', 'quickMsg', 'pendingAck', 'boneWaiting', 'ownerBoneOk', 'ownerBoneAsk', 'autoStaff', 'staffConflicts', 'resourceConflicts', 'noStaffWhy', 'dispatchPickup'];
put(join(here, 'src/engine.gen.js'), `// 由 build.mjs 產生，不要直接修改
import { taipeiDate, fakeDocument, FakePath2D as Path2D } from './shim.js';
export function createEngine(now) {
  const Date = taipeiDate(now), document = fakeDocument;
${['icons.js', 'sync.js', 'core.js', 'notify.js', 'roster.js'].map(f => `/* ---- ${f} ---- */\n${read(f)}`).join('\n')}
  return { get S() { return S; }, set S(v) { S = v; }, get LIVE() { return LIVE; }, set LIVE(v) { LIVE = v; }, ${EXPORTS.join(', ')} };
}
`);

mkdirSync(join(here, 'public'), { recursive: true });
const FILES = ['styles.css', 'icons.js', 'sync.js', 'core.js', 'notify.js', 'roster.js', 'admin.js', 'portal.js', 'live.js'];
const ver = createHash('sha256').update(FILES.map(read).join('\n')).digest('hex').slice(0, 10);   // 內容有改，版本號就會變，員工不會拿到舊檔
const html = read('index.html').replace(/\?v=[\w]+/g, '?v=' + ver).replace('<script src="icons.js', '<script>window.AQUA_LIVE = true;</script>\n<script src="icons.js').replace('｜原型</title>', '</title>').replace(' <span class="tag">原型</span>', '');
if (!html.includes('AQUA_LIVE')) throw new Error('index.html 的格式變了，找不到插入位置');
put(join(here, 'public/index.html'), html);
FILES.forEach(f => put(join(here, 'public', f), read(f)));
put(join(here, 'public/_headers'), '/*\n  X-Content-Type-Options: nosniff\n  X-Frame-Options: DENY\n  Referrer-Policy: no-referrer\n  X-Robots-Tag: noindex\n');
