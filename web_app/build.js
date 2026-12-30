// node build.js : joins the files in src/ into one file, steelcolor.html
// src/data.js holds the F290 lens correction table and the starter colors.
const fs = require('fs'), path = require('path'), rd = f => fs.readFileSync(path.join(__dirname, 'src', f), 'utf8');
let h = rd('index.html');
for (const [k, f] of [['/*CSS*/', 'style.css'], ['/*ENGINE*/', 'engine.js'], ['/*DATA*/', 'data.js'], ['/*APP*/', 'app.js']]) {
  const v = f === 'data.js' ? rd(f).trim() : rd(f);
  if (v.includes('</script')) throw new Error(f);
  h = h.replace(k, () => v);
}
fs.writeFileSync(path.join(__dirname, 'steelcolor.html'), h);
console.log('steelcolor.html', (h.length / 1024).toFixed(0) + ' KB');
