/* أدوات أمنية محلية — كلها بتشتغل في المتصفح، مفيش أي طلب بره غير اللي انت بتحدده */
window.LeilSecurity = (function () {

  /* ---------- فحص منافذ على جهاز ---------- */
  const COMMON_PORTS = [21, 22, 23, 25, 53, 80, 443, 445, 3000, 3306, 3389, 5000, 5432, 6379, 8000, 8080, 8443, 8787, 9200, 27017];

  async function probePorts(host, ports, timeoutMs) {
    const list = (ports && ports.length ? ports : COMMON_PORTS);
    const out = [];
    for (const p of list) {
      const t0 = performance.now();
      let state = 'مقفول/مش بيرد', ms = 0;
      try {
        const ctl = new AbortController();
        const t = setTimeout(() => ctl.abort(), timeoutMs || 1200);
        await fetch('http://' + host + ':' + p + '/', { mode: 'no-cors', signal: ctl.signal, cache: 'no-store' });
        clearTimeout(t);
        state = 'مفتوح';
      } catch (e) {
        state = (String(e && e.name) === 'AbortError') ? 'مش بيرد (timeout)' : 'مقفول';
      }
      ms = Math.round(performance.now() - t0);
      out.push({ port: p, state: state, ms: ms });
    }
    return out;
  }

  /* ---------- تحليل لوغات ---------- */
  const SUSPICIOUS = [
    ['تسريب مسار (path traversal)', /\.\.\//g],
    ['محاولة SQL injection', /(union\s+select|or\s+1\s*=\s*1|'\s*or\s*'|sleep\s*\(|benchmark\s*\()/gi],
    ['XSS محتمل', /(<script|onerror\s*=|javascript:)/gi],
    ['تنفيذ أوامر', /(cmd\.exe|powershell|wget\s+http|\/bin\/sh|nc\s+-e)/gi],
    ['قراءة ملفات نظام', /(\/etc\/passwd|\/etc\/shadow|boot\.ini|win\.ini)/gi],
    ['سكانر/أداة هجوم', /(nikto|sqlmap|nmap|masscan|dirbuster|gobuster|hydra|metasploit)/gi],
    ['محاولة دخول فاشلة', /(401|403|failed password|authentication failure|invalid user)/gi]
  ];

  function analyzeLog(text) {
    const s = String(text || '');
    const ips = {}, domains = {}, emails = {}, hashes = [];
    (s.match(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g) || []).forEach(ip => ips[ip] = (ips[ip] || 0) + 1);
    (s.match(/\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\b/gi) || []).forEach(d => domains[d.toLowerCase()] = (domains[d.toLowerCase()] || 0) + 1);
    (s.match(/[\w.+-]+@[\w-]+\.[\w.-]+/g) || []).forEach(e => emails[e] = (emails[e] || 0) + 1);
    (s.match(/\b[a-f0-9]{32}\b|\b[a-f0-9]{40}\b|\b[a-f0-9]{64}\b/gi) || []).slice(0, 50).forEach(h => hashes.push(h));
    const flags = SUSPICIOUS.map(([name, re]) => { const m = s.match(re); return { name: name, count: m ? m.length : 0 }; }).filter(x => x.count);
    const top = o => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, 10);
    const lines = s.split(/\r?\n/).filter(Boolean).length;
    return { lines: lines, ips: top(ips), domains: top(domains), emails: top(emails), hashes: hashes, flags: flags };
  }

  /* ---------- مراجعة كود ---------- */
  const CODE_RULES = [
    ['مفتاح أو سر مكتوب في الكود', /(api[_-]?key|secret|password|token)\s*[:=]\s*['"][^'"]{6,}['"]/i],
    ['eval أو تنفيذ ديناميكي', /\beval\s*\(|new\s+Function\s*\(/],
    ['innerHTML (XSS محتمل)', /\.innerHTML\s*=/],
    ['SQL بالسلاسل (injection)', /(SELECT|INSERT|UPDATE|DELETE)[^;]{0,80}(\+\s*\w+|\$\{|%s)/i],
    ['تشفير ضعيف (md5/sha1)', /\b(md5|sha1)\s*\(/i],
    ['http:// غير مشفّر', /http:\/\/(?!127\.0\.0\.1|localhost)/],
    ['CORS مفتوح للكل', /Access-Control-Allow-Origin['"]?\s*[:=]\s*['"]\*/],
    ['debug مفعّل', /debug\s*[:=]\s*true/i],
    ['تحقق شهادة متوقف', /rejectUnauthorized\s*:\s*false|verify\s*=\s*False/],
    ['أمر نظام بمتغير (command injection)', /(exec|system|popen|subprocess)\s*\(\s*[^)'"]*\w+/]
  ];

  function reviewCode(code) {
    const lines = String(code || '').split(/\r?\n/);
    const out = [];
    lines.forEach((line, i) => {
      CODE_RULES.forEach(([name, re]) => {
        if (re.test(line)) out.push({ line: i + 1, rule: name, code: line.trim().slice(0, 120) });
      });
    });
    return out;
  }

  /* ---------- أدوات فك وترميز ---------- */
  function b64dec(t) { try { return decodeURIComponent(escape(atob(String(t).trim()))); } catch (e) { try { return atob(String(t).trim()); } catch (e2) { return 'مش Base64 صالح'; } } }
  function b64enc(t) { try { return btoa(unescape(encodeURIComponent(String(t)))); } catch (e) { return 'مش قادر'; } }
  function hexdec(t) {
    const h = String(t).replace(/[^0-9a-f]/gi, '');
    let o = '';
    for (let i = 0; i + 1 < h.length; i += 2) o += String.fromCharCode(parseInt(h.substr(i, 2), 16));
    return o;
  }
  function rot13(t) { return String(t).replace(/[a-zA-Z]/g, c => String.fromCharCode((c <= 'Z' ? 90 : 122) >= c.charCodeAt(0) + 13 ? c.charCodeAt(0) + 13 : c.charCodeAt(0) - 13)); }
  function caesarAll(t) {
    const out = [];
    for (let k = 1; k < 26; k++) {
      out.push({ shift: k, text: String(t).replace(/[a-zA-Z]/g, c => {
        const base = c <= 'Z' ? 65 : 97;
        return String.fromCharCode((c.charCodeAt(0) - base + k) % 26 + base);
      }) });
    }
    return out;
  }
  function jwtDecode(t) {
    const parts = String(t).trim().split('.');
    if (parts.length < 2) return null;
    const dec = p => { try { return JSON.parse(b64dec(p.replace(/-/g, '+').replace(/_/g, '/'))); } catch (e) { return null; } };
    return { header: dec(parts[0]), payload: dec(parts[1]), signature: parts[2] || '' };
  }
  function hashGuess(h) {
    const s = String(h).trim();
    if (/^\$2[aby]\$/.test(s)) return 'bcrypt';
    if (/^\$argon2/.test(s)) return 'Argon2';
    if (/^[a-f0-9]{32}$/i.test(s)) return 'MD5 أو NTLM';
    if (/^[a-f0-9]{40}$/i.test(s)) return 'SHA-1';
    if (/^[a-f0-9]{64}$/i.test(s)) return 'SHA-256';
    if (/^[a-f0-9]{128}$/i.test(s)) return 'SHA-512';
    if (/^\$1\$/.test(s)) return 'MD5-crypt';
    if (/^\$5\$/.test(s)) return 'SHA-256-crypt';
    if (/^\$6\$/.test(s)) return 'SHA-512-crypt';
    return 'مش معروف';
  }
  function extractIocs(text) {
    const s = String(text || '');
    return {
      ips: [...new Set(s.match(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g) || [])],
      domains: [...new Set(s.match(/\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\b/gi) || [])],
      urls: [...new Set(s.match(/https?:\/\/[^\s"'<>]+/g) || [])],
      hashes: [...new Set(s.match(/\b[a-f0-9]{32,128}\b/gi) || [])],
      emails: [...new Set(s.match(/[\w.+-]+@[\w-]+\.[\w.-]+/g) || [])]
    };
  }

  return { COMMON_PORTS, probePorts, analyzeLog, reviewCode, b64dec, b64enc, hexdec, rot13, caesarAll, jwtDecode, hashGuess, extractIocs };
})();
