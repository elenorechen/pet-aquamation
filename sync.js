/* =========================================================
   把整份狀態 S 拆成一筆一筆的小文件（案件、訊息、某人的班表…），前端與後端共用。
   只傳送、比對有改到的那幾筆，所以兩個人同時改不同案件不會互相蓋掉；
   改到同一筆時，後端用版本號擋下後到的那一次。
   ========================================================= */
'use strict';
const DOC_LISTS = ['cases', 'staffMsgs', 'leaveReqs', 'punches', 'punchLog'];   // 陣列，每筆有 id
const DOC_MAPS = ['sent', 'roster', 'oncall', 'oncallPending'];                 // 物件，以 key 分開
const DOC_LOCAL = ['actorId', 'jobs'];                                          // 不共用：登入身分、各排程執行時間（後端自己記）

/** S → Map(key → JSON)。key 例：cases/abc、roster/u2、~staff */
function splitState(s) {
  const m = new Map(), put = (k, v) => { const j = JSON.stringify(v); if (j !== undefined) m.set(k, j); };
  Object.keys(s).forEach(k => {
    if (DOC_LOCAL.includes(k)) return;
    if (DOC_LISTS.includes(k)) s[k].forEach(x => put(`${k}/${x.id}`, x));
    else if (DOC_MAPS.includes(k)) Object.entries(s[k] || {}).forEach(([id, v]) => put(`${k}/${id}`, v));
    else put('~' + k, s[k]);
  });
  return m;
}
/** [key, JSON] 依建立順序 → S */
function joinState(rows) {
  const s = {}; DOC_LISTS.forEach(k => { s[k] = []; }); DOC_MAPS.forEach(k => { s[k] = {}; });
  for (const [k, j] of rows) {
    const v = JSON.parse(j);
    if (k[0] === '~') { s[k.slice(1)] = v; continue; }
    const i = k.indexOf('/'), g = k.slice(0, i), id = k.slice(i + 1);
    if (DOC_LISTS.includes(g)) s[g].push(v); else s[g][id] = v;
  }
  return s;
}
