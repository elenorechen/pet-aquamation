/** Workers 的時區固定是 UTC；前台規則都用「當地時間」，這裡讓 Date 一律以台北時間（UTC+8，沒有夏令時間）運作 */
const OFF = 8 * 36e5;
export function taipeiDate(now = () => Date.now()) {
  const Real = Date, loc = d => new Real(d.getTime() + OFF);
  class TPE extends Real {
    constructor(...a) {
      if (!a.length) super(now());
      else if (a.length > 1) super(Real.UTC(...a) - OFF);
      else if (typeof a[0] === 'string' && /T\d/.test(a[0]) && !/(Z|[+-]\d\d:?\d\d)$/.test(a[0])) super(a[0] + '+08:00');
      else super(a[0]);
    }
    static now() { return now(); }
    getFullYear() { return loc(this).getUTCFullYear(); }
    getMonth() { return loc(this).getUTCMonth(); }
    getDate() { return loc(this).getUTCDate(); }
    getDay() { return loc(this).getUTCDay(); }
    getHours() { return loc(this).getUTCHours(); }
    getMinutes() { return loc(this).getUTCMinutes(); }
    getTimezoneOffset() { return -480; }
    setDate(n) { const t = loc(this); t.setUTCDate(n); return this.setTime(t.getTime() - OFF); }
    setHours(...h) { const t = loc(this); t.setUTCHours(...h); return this.setTime(t.getTime() - OFF); }
  }
  return TPE;
}
/** 規則裡少數會碰到畫面的地方（提示訊息、示範照片）在後端什麼都不做 */
const PHOTO = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 320 240'%3E%3Crect width='320' height='240' fill='%23d9d2e6'/%3E%3C/svg%3E";
export class FakePath2D {}
const el = () => new Proxy(function () {}, { get: (t, k) => k === Symbol.toPrimitive ? () => '' : k === 'toDataURL' ? () => PHOTO : k === 'dataset' ? {} : el(), set: () => true, apply: () => el() });
export const fakeDocument = { body: { dataset: {} }, querySelector: el, createElement: el };
