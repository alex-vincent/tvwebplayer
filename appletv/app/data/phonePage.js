/** The page a phone opens to type the sign-in, served by the TV itself (see SetupServer.swift and SetupServer.kt). */
import { KINDS } from './connect';
import { THIS_TV } from '../device';

const escape = (text) => String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const form = ([kind, { title, detail, fields }], i) => `
<form data-kind="${kind}"${i ? ' hidden' : ''}>
  <p class="detail">${escape(detail)}</p>
  ${fields.map(([name, label, o = {}]) => `<label>${escape(label)}<input name="${name}" type="${o.secure ? 'password' : 'text'}"
    placeholder="${escape(o.placeholder || '')}" autocapitalize="none" autocorrect="off" autocomplete="off" spellcheck="false"
    inputmode="${o.keyboardType === 'url' ? 'url' : o.keyboardType === 'number-pad' ? 'numeric' : 'text'}"${o.optional || o.secure ? '' : ' required'}></label>`).join('\n  ')}
  <button>Add ${escape(title)} to the TV</button>
</form>`;

export const phonePage = () => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Set up TVWebplayer on your TV</title>
<style>
:root{color-scheme:dark}*{box-sizing:border-box}
body{margin:0;background:#111;color:#ededed;font:17px/1.45 -apple-system,system-ui,sans-serif}
main{max-width:480px;margin:0 auto;padding:28px 20px 60px}
h1{font-size:26px;margin:0 0 6px}p{margin:0 0 18px;color:#bebebe}
label{display:block;margin:0 0 16px;color:#bebebe;font-size:15px}
input,select{display:block;width:100%;margin-top:6px;padding:14px;border-radius:12px;border:1px solid #3a3a3a;background:#1e1e1e;color:#fff;font-size:17px}
input:focus,select:focus{outline:2px solid #fff;outline-offset:1px}
button{width:100%;padding:16px;border:0;border-radius:14px;background:#fff;color:#111;font-size:17px;font-weight:600}
button:disabled{opacity:.5}.code{letter-spacing:.3em;font-size:22px;font-weight:600}
#result{margin-top:20px;padding:14px 16px;border-radius:12px;background:#1e1e1e}#result.bad{color:#f27870}#result.good{color:#7ddc9a}
.detail{margin-top:-4px}
</style></head><body><main>
<h1>Set up your TV</h1>
<p>What you type goes straight to your ${THIS_TV} over your own Wi-Fi.</p>
<label>Code on your TV<input id="code" class="code" inputmode="numeric" maxlength="6" autocomplete="off"></label>
<label>What to add<select id="kind">${Object.entries(KINDS).map(([k, v]) => `<option value="${k}">${escape(v.title)}</option>`).join('')}</select></label>
${Object.entries(KINDS).map(form).join('\n')}
<div id="result" role="status" hidden></div>
<script>
const $ = (s) => document.querySelector(s);
const code = new URLSearchParams(location.hash.slice(1)).get('code');
if (code) $('#code').value = code;
$('#kind').onchange = (e) => document.querySelectorAll('form').forEach((f) => { f.hidden = f.dataset.kind !== e.target.value; });
const say = (text, how) => { const r = $('#result'); r.hidden = false; r.className = how || ''; r.textContent = text; };
document.querySelectorAll('form').forEach((f) => f.onsubmit = async (e) => {
  e.preventDefault();
  const button = f.querySelector('button');
  button.disabled = true;
  say('Signing in on your TV…');
  try {
    const r = await fetch('/setup', { method: 'POST', headers: { 'X-Setup-Code': $('#code').value.trim() },
      body: JSON.stringify({ kind: f.dataset.kind, values: Object.fromEntries(new FormData(f)) }) });
    const answer = await r.json();
    if (answer.ok) { say(answer.name + ' is on your TV. You can add another, or close this page.', 'good'); f.reset(); }
    else say(answer.error || 'That didn\\'t work.', 'bad');
  } catch { say('Your TV didn\\'t answer. Check that the code page is still open on it, and that your phone is on the same Wi-Fi.', 'bad'); }
  button.disabled = false;
});
</script></main></body></html>`;
