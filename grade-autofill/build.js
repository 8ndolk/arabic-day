// يبني index.html من القالب بعد ضغط autofill.js. التشغيل: node build.js
const fs = require('fs'), path = require('path'), { execSync } = require('child_process');
const dir = __dirname;
let code;
try {
  code = execSync('npx -y terser@5 autofill.js -c -m --comments false', { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
} catch (e) {
  console.warn('terser غير متاح، سيُستخدم الكود بدون ضغط');
  code = fs.readFileSync(path.join(dir, 'autofill.js'), 'utf8');
}
const safe = s => JSON.stringify(s).replace(/<\/script/gi, '<\\/script');
const sample = fs.readFileSync(path.join(dir, 'sample-grades.tsv'), 'utf8');
const html = fs.readFileSync(path.join(dir, 'index.template.html'), 'utf8')
  .replace('/*__CODE__*/""', () => safe(code.trim()))
  .replace('/*__SAMPLE__*/""', () => safe(sample));
fs.writeFileSync(path.join(dir, 'index.html'), html);
console.log('index.html جاهز —', code.length, 'حرف');
