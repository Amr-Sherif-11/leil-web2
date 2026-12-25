/* كتالوج الموديلات — أحجام وsha256 حقيقية من HuggingFace (اتأكدت منها من HF API) */
window.LeilModels = (function () {
  const CATALOG = [
    { id:'qwen05',  name:'Qwen2.5 0.5B Instruct',  params:'0.5B', bytes:491400032,  file:'qwen2.5-0.5b-instruct-q4_k_m.gguf', sha256:'74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db', url:'https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/main/qwen2.5-0.5b-instruct-q4_k_m.gguf', note:'أصغر وأسرع — للأسئلة القصيرة' },
    { id:'qwen15',  name:'Qwen2.5 1.5B Instruct',  params:'1.5B', bytes:1117320736, file:'qwen2.5-1.5b-instruct-q4_k_m.gguf', sha256:'6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e', url:'https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q4_k_m.gguf', note:'توازن كويس بين الحجم والجودة' },
    { id:'qwen3b',  name:'Qwen2.5 3B Instruct',    params:'3B',   bytes:2104932768, file:'qwen2.5-3b-instruct-q4_k_m.gguf', sha256:'626b4a6678b86442240e33df819e00132d3ba7dddfe1cdc4fbb18e0a9615c62d', url:'https://huggingface.co/Qwen/Qwen2.5-3B-Instruct-GGUF/resolve/main/qwen2.5-3b-instruct-q4_k_m.gguf', note:'أقوى — محتاج رام أكتر' },
    { id:'llama3b', name:'Llama 3.2 3B Instruct',  params:'3B',   bytes:2019377696, file:'Llama-3.2-3B-Instruct-Q4_K_M.gguf', sha256:'6c1a2b41161032677be168d354123594c0e6e67d2b9227c84f296ad037c728ff', url:'https://huggingface.co/bartowski/Llama-3.2-3B-Instruct-GGUF/resolve/main/Llama-3.2-3B-Instruct-Q4_K_M.gguf', note:'أسلوب مختلف — جرّبه وقارن' },
    { id:'phi35',   name:'Phi-3.5 mini Instruct',  params:'3.8B', bytes:2393232672, file:'Phi-3.5-mini-instruct-Q4_K_M.gguf', sha256:'e4165e3a71af97f1b4820da61079826d8752a2088e313af0c7d346796c38eff5', url:'https://huggingface.co/bartowski/Phi-3.5-mini-instruct-GGUF/resolve/main/Phi-3.5-mini-instruct-Q4_K_M.gguf', note:'أقوى في الاستدلال — أثقل' },
    { id:'jais09',  name:'Jais 3 0.9B',  params:'0.9B', bytes:666192384,  file:'Jais-3-0.9B-Q4_K_M.gguf', sha256:'e56a4b769c397a1fd2620cf1eec94513debb1664092d0dfad4af01083c2ac3b0', url:'https://huggingface.co/IFM/Jais-3-0.9B-GGUF/resolve/main/Jais-3-0.9B-Q4_K_M.gguf', note:'عربي أصلي (MBZUAI/IFM) — أصغر واحد في العائلة' },
    { id:'jais37',  name:'Jais 3 3.7B',  params:'3.7B', bytes:3156606176, file:'Jais-3-3.7B-Q4_K_M.gguf', sha256:'d2039e169049f0646f79bc27aec82ffc0842ff9af1bf75bfc16628929636e09a', url:'https://huggingface.co/IFM/Jais-3-3.7B-GGUF/resolve/main/Jais-3-3.7B-Q4_K_M.gguf', note:'عربي أصلي — الافتراضي المقترح', def:true },
    { id:'jais7',   name:'Jais 3 7B',    params:'7B',   bytes:5592226016, file:'Jais-3-7B-Q4_K_M.gguf', sha256:'a8caa7fecf38d064f216f66d3d59641c1fbefdca9756af0703f4a872ab852eeb', url:'https://huggingface.co/IFM/Jais-3-7B-GGUF/resolve/main/Jais-3-7B-Q4_K_M.gguf', note:'عربي أصلي — ثقيل، محتاج رام كتير' },
    { id:'falcon3', name:'Falcon-H1 3B Instruct', params:'3B', bytes:1888612384, file:'Falcon-H1-3B-Instruct-Q4_K_M.gguf', sha256:'1926265eab19b0e47f0c2739e499a18e388373a616d71a218b924d5b95bdf702', url:'https://huggingface.co/tiiuae/Falcon-H1-3B-Instruct-GGUF/resolve/main/Falcon-H1-3B-Instruct-Q4_K_M.gguf', note:'TII — متعدد اللغات، عربي ضمنه' },
    { id:'falcon7', name:'Falcon-H1 7B Instruct', params:'7B', bytes:4598344960, file:'Falcon-H1-7B-Instruct-Q4_K_M.gguf', sha256:'145def0b4cd36500bf538ed7ac895b5c1851e02e802b2d1c12ffa6afdbaff25d', url:'https://huggingface.co/tiiuae/Falcon-H1-7B-Instruct-GGUF/resolve/main/Falcon-H1-7B-Instruct-Q4_K_M.gguf', note:'TII — ثقيل على 8 جيجا (4.28 جيجا)' }
  ];

  function gb(bytes) { return Math.round(bytes / 1073741824 * 100) / 100; }
  function ramNeed(m) { return Math.round((gb(m.bytes) * 1.2 + 0.4) * 10) / 10; }
  function deviceRam() { return navigator.deviceMemory || 0; }
  function fits(m) {
    const ram = deviceRam();
    if (!ram) return { ok: null, why: 'المتصفح مش بيقول الرام' };
    const need = ramNeed(m);
    const budget = ram * 0.6;
    return { ok: need <= budget, why: 'محتاج ~' + need + ' جيجا · عندك ' + ram + ' جيجا (٦٠٪ = ' + (Math.round(budget * 10) / 10) + ')' };
  }
  function byId(id) { return CATALOG.find(m => m.id === id) || null; }
  function byFile(name) { return CATALOG.find(m => m.file === name) || null; }
  /* الأنسب للجهاز حسب الرام الحقيقية اللي الجسر بيقولها (مش تقدير المتصفح) */
  function pickForRam(memGB) {
    const mem = Number(memGB) || 8;
    if (mem >= 12) return byId('jais37');   /* 3 جيجا نت — للي عنده رام كتير */
    return byId('jais09');                  /* 0.62 جيجا · عربي · أسرع طريق لأول تجربة */
  }

  return { CATALOG, gb, ramNeed, deviceRam, fits, byId, byFile, pickForRam };
})();
