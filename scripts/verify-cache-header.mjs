/** 验证 Clear-Site-Data 只加在该加的地方。 */
const B = process.argv[2] ?? 'http://127.0.0.1:8731';
let pass = 0;
let fail = 0;
const ok = (label, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS  ${label}${extra ? ' — ' + extra : ''}`); }
  else { fail++; console.log(`  FAIL  ${label}${extra ? ' — ' + extra : ''}`); }
};

const page = await fetch(`${B}/`);
const csd = page.headers.get('clear-site-data');
ok('本机打开 HTML 时带 Clear-Site-Data', csd === '"cache"', csd ?? '(无)');
ok('HTML 本身仍正常', page.status === 200 && (await page.text()).includes('<html'));

const js = await fetch(`${B}/src/main.js`);
ok('子资源不带（只清一次就够）', !js.headers.get('clear-site-data'));

const api = await fetch(`${B}/api/health`);
ok('接口不带', !api.headers.get('clear-site-data'));

const css = await fetch(`${B}/assets/styles.css`);
ok('CSS 不带', !css.headers.get('clear-site-data'));

console.log(`\n  ${fail === 0 ? '全部通过' : fail + ' 项失败'}（${pass} 通过 / ${fail} 失败）`);
process.exit(fail === 0 ? 0 : 1);
