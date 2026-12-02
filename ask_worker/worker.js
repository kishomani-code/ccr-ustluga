// G2 Crew Ask server v2.7 (02.12.2026: G2 summary in DATA, step-by-step answers) – v2.6 (02.12.2026: /tr pre-translation for the data search, AI-call budget per request) – v2.5 (translations by Llama 70B) – deployed by Cloudflare Workers Builds from GitHub (ask_worker/)
// G2 Crew Ask worker v2.2 (01.12.2026) – free AI model fallback list
// G2 Crew Ask – Cloudflare Worker (server part), v2 01.12.2026
// One file for both modes:
//   ANTHROPIC_KEY secret present  -> Claude answers and translates (best quality)
//   no ANTHROPIC_KEY              -> free Cloudflare Workers AI (binding AI)
// Stores the shared conversation (KV binding CHAT), answers only from the G2 data the page sends,
// keeps the sources of every answer (traceability), Paul replies / confirms / removes with his PIN.
//
// Cloudflare settings (Worker -> Settings):
//   Bindings:  CHAT = KV namespace (rhi-chat)   AI = Workers AI (only needed for the free mode)
//   Secrets:   ADMIN_PIN (required)   ANTHROPIC_KEY (optional – Claude mode)
//              TG_TOKEN + TG_CHAT (optional – Telegram notice to Paul for every waiting question)

const CLAUDE = 'claude-haiku-5-5';
const LLMS = ['@cf/meta/llama-3.3-70b-instruct-fp8-fast','@cf/meta/llama-3.1-8b-instruct-fp8','@cf/meta/llama-3.2-3b-instruct'];
// tries each free model in turn (Cloudflare retires old models) – returns {text, model}
let AIB=0;   // AI calls in this request – Cloudflare free plan allows 50 sub-requests per request
const budget = () => { if(++AIB>32) throw new Error('ai budget'); };
async function llm(env, messages, max_tokens){
  let last;
  for(const m of LLMS){
    try{ budget(); const r=await env.AI.run(m,{messages,max_tokens});
      let t=r&&r.response; if(t&&typeof t!=='string') t=JSON.stringify(t);
      if(!t&&r&&r.choices&&r.choices[0]) t=(r.choices[0].message||{}).content||r.choices[0].text;
      if(t) return {text:String(t), model:m}; last=new Error('empty '+m);
    }catch(e){ last=e; }
  }
  throw last||new Error('no model');
}
const MT = '@cf/meta/m2m100-1.2b';
const ORIGINS = ['https://kishomani-code.github.io'];
const LANGS = {en:'English',ru:'Russian',tr:'Turkish',uz:'Uzbek',hi:'Hindi'};
const MAXMSG = 500;
const hits = new Map();

// ---------- helpers ----------
const clean = (s,n) => String(s||'').replace(/[\u0000-\u0008\u000b-\u001f]/g,'').trim().slice(0,n);
function cors(req){
  const o = req.headers.get('Origin') || '';
  return {'Access-Control-Allow-Origin': ORIGINS.includes(o) ? o : ORIGINS[0],
          'Access-Control-Allow-Methods':'GET,POST,OPTIONS','Access-Control-Allow-Headers':'Content-Type','Vary':'Origin',
          'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
}
const J = (req, obj, st=200) => new Response(JSON.stringify(obj), {status:st, headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store', ...cors(req)}});
const mode = env => env.ANTHROPIC_KEY ? 'Claude' : 'Workers AI';
async function hmac(key, msg){
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(String(key)), {name:'HMAC',hash:'SHA-256'}, false, ['sign']);
  const s = await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(msg));
  return [...new Uint8Array(s)].map(b=>b.toString(16).padStart(2,'0')).join('');
}
function same(a,b){ a=String(a); b=String(b); if(a.length!==b.length) return false; let r=0; for(let i=0;i<a.length;i++) r|=a.charCodeAt(i)^b.charCodeAt(i); return r===0; }
// admin token = HMAC(ADMIN_PIN, ...) – the phone keeps the token, never the PIN
const adminToken = env => hmac(env.ADMIN_PIN, 'g2-crew-ask-admin-v2');
async function isAdmin(env, tok){ return !!env.ADMIN_PIN && !!tok && same(tok, await adminToken(env)); }
function rate(key, max, ms){ const now=Date.now(); const h=(hits.get(key)||[]).filter(x=>now-x<ms); if(h.length>=max) return false; h.push(now); hits.set(key,h); return true; }
async function load(env){ return (await env.CHAT.get('msgs','json')) || []; }
async function save(env, a){ await env.CHAT.put('msgs', JSON.stringify(a.slice(-MAXMSG))); }
async function audit(env, ev){
  try{ const a=(await env.CHAT.get('audit','json'))||[]; a.push({t:Date.now(), ...ev}); await env.CHAT.put('audit', JSON.stringify(a.slice(-1000))); }catch(e){}
}
async function tg(env, text){
  if(!env.TG_TOKEN || !env.TG_CHAT) return;
  try{ await fetch(`https://api.telegram.org/bot${env.TG_TOKEN}/sendMessage`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({chat_id:env.TG_CHAT,text})}); }catch(e){}
}

// ---------- Claude ----------
async function claude(env, system, user, max=1200){
  const r = await fetch('https://api.anthropic.com/v1/messages', {method:'POST',
    headers:{'x-api-key':env.ANTHROPIC_KEY,'anthropic-version':'2023-06-01','content-type':'application/json'},
    body: JSON.stringify({model:CLAUDE, max_tokens:max, system, messages:[{role:'user',content:user}]})});
  if(!r.ok) throw new Error('AI '+r.status);
  const d = await r.json();
  const t = (d.content||[]).map(c=>c.text||'').join('');
  const m = t.match(/[\[{][\s\S]*[\]}]/);
  return JSON.parse(m ? m[0] : t);
}
const ASK_SYS = `You help the RHI (Rencons) E&I site crew on the Ust-Luga gas plant, G2 area.
You get a crew member's question (any language) and DATA: G2 material lines (SF drawing items, warehouse packing lists, MRFs),
"OUR MRF SHEET" lines (status of our MRF requests) and "SITE RULE" lines (Paul's agreed work rules and site guides).
Rules:
- Answer ONLY from DATA. Never guess stock, quantities, MRF numbers, locations or rules. If DATA does not clearly answer, set answerable=false.
- You may explain a SITE RULE as written. Do not extend it.
- Permits, approvals, design changes not covered by a SITE RULE, accidents / injuries, personal or HR matters, plans and priorities: always answerable=false.
- Short, practical: ident, packing list (GMR…), free qty + unit, MRF number and status when relevant.
- "used" = the exact idents / packing lists / MRF numbers / rule titles from DATA your answer relies on.
Return ONLY JSON: {"lang":"<ISO 639-1 of the question>","q_en":"<question in English>","answerable":true|false,"a_en":"<answer in English or empty>","a_own":"<same answer in the question's language or empty>","used":["..."]}`;
const TR_SYS = `Translate site chat messages for construction workers. Keep idents, packing list numbers (GMR…), MRF numbers, units and numbers exactly as written.
Return ONLY a JSON array of objects {"i":<same i>,"q":"<question translated>","a":"<answer translated or empty>"} in the same order.`;

// ---------- free Workers AI ----------
function protect(t){ const keep=[]; const s=t.replace(/(GMR\d+\/[\d\-]+|GER\d+\/[\d\-]+|MRF-[A-Z0-9\-]+|[A-Z]{4,5}\d{5,6}|G\d-[A-Z]\d{4}[A-Z0-9]*|\d+(?:[.,]\d+)?)/g, m=>{keep.push(m); return '[['+(keep.length-1)+']]';}); return [s,keep]; }
const restore = (s,keep) => s.replace(/\[\[\s*(\d+)\s*\]\]/g,(m,i)=>keep[+i] ?? m);
async function trLlm(env, text, from, to){
  if(!text || from===to || !env.AI) return text;
  try{ const r=await llm(env,[{role:'system',content:'Translate the user text from '+LANGS[from]+' to '+LANGS[to]+' for construction site workers. Keep idents, packing list numbers (GMR…), MRF numbers, tags, units and numbers exactly. Return ONLY the translation.'},{role:'user',content:text}],600);
    const t=clean(r.text,2000).replace(/^["“]|["”]$/g,''); return t||await trFree(env,text,from,to); }catch(e){ return await trFree(env,text,from,to); }
}
async function trFree(env, text, from, to){
  if(!text || from===to || !env.AI) return text;
  try{ const [s,keep]=protect(text); let r=null;
    budget(); try{ r=await env.AI.run(MT,{text:s,source_lang:from,target_lang:to}); }catch(e){ r=null; }
    if(!r || !(r.translated_text||r.response)) r=await env.AI.run(MT,{text:s,source_lang:LANGS[from].toLowerCase(),target_lang:LANGS[to].toLowerCase()});
    const out=r&&(r.translated_text||r.response); if(!out) return text; const back=restore(out,keep);
    return keep.length && keep.some(k=>!back.includes(k)) ? back+'  ['+keep.join(', ')+']' : back; }catch(e){ return text; }
}
async function answerFree(env, q, ctx){
  if(!env.AI || !ctx || ctx.length<40) return null;
  const sys=`You are the G2 site assistant of the RHI (Rencons) E&I team (Ust-Luga gas plant, G2 area). Answer the crew question using ONLY the DATA given.
DATA has a "G2 SUMMARY" (counts and lists: MRFs by status / type / title, MRFs approved today and yesterday, handover 20.12 open / completed work, priority cables, material lines) and DETAILS (matching material lines, packing lists, MRF sheets, site rules).
Think step by step before answering: find which DATA lines answer the question, count or filter them if asked (how many, which, who, today, open, remaining), then answer.
If DATA really does not contain the answer, or the question is about permits, approvals not in DATA, accidents, people / HR or plans, reply exactly: NO
Write a clear, complete answer in English in this layout:
Answer: <one direct sentence with the number / yes / no / status>
Details:
- <one bullet per item from DATA: MRF sheet + MRF number + status, or ident – description – qty + unit, or subsystem – open work>
What to do: <next step from DATA, if any>
Rules: copy idents, GMR packing lists, MRF numbers, quantities, dates and units exactly as in DATA. Never invent numbers. No greetings, no apologies.`;
  try{ const r=await llm(env,[{role:'system',content:sys},{role:'user',content:`QUESTION: ${q}\n\nDATA:\n${ctx.slice(0,14000)}`}],900);
    const t=clean(r.text,3000); if(!t||/^\W*NO\W*$/i.test(t)||/^no[.,!\s]/i.test(t)||/^answer:\s*no\b/i.test(t)||/no data|not (in|found in) (the )?data|does not (contain|show|have)|no information/i.test(t)) return null;
    const hay=ctx+' '+q;
    const nums=(t.match(/\d+(?:[.,]\d+)?/g)||[]).filter(n=>n.length>1&&!(+n<=40&&/^\d+$/.test(n)));  /* small counts may be worked out from the lists */ if(nums.some(n=>!hay.includes(n)&&!hay.includes(n.replace(',','.'))&&!hay.includes(n.replace('.',',')))) return null; return t; }catch(e){ return null; }
}

// ---------- translation of the message list for one reader language ----------
async function translateFor(env, list, lang){
  for(const m of list) if(m.trv!==2){ m.tr={}; m.trv=2; }   // old small-model translations are redone once
  const need = list.filter(m => { const t=(m.tr||{})[lang]; return !t || t.q===undefined || (m.a && !t.a); });
  if(!need.length) return 0;
  if(env.ANTHROPIC_KEY && lang!=='en'){
    const items = need.map((m,i)=>({i, q: m.lang===lang ? '' : m.en, a: m.a ? (m.a.lang===lang ? '' : m.a.en) : ''})).filter(x=>x.q||x.a);
    let out=[]; if(items.length){ try{ out = await claude(env, TR_SYS, `Target language: ${LANGS[lang]}\n`+JSON.stringify(items), 4000); }catch(e){ out=[]; } }
    const by = new Map(out.map(o=>[o.i,o]));
    need.forEach((m,i)=>{ const o=by.get(i)||{}; m.tr=m.tr||{};
      m.tr[lang]={q: m.lang===lang ? m.orig : (o.q||m.en), a: m.a ? (m.a.lang===lang ? m.a.orig : (o.a||m.a.en)) : ''}; });
  } else {
    // free: Llama 70B translates the list in batches (JSON), small translator only as backup
    const fu = m => m.a && m.a.eng==='Follow-up data';   // exact data answers: labels are translated on the page
    const items = need.map((m,i)=>({i, q: m.lang===lang ? '' : m.en, a: (m.a && !fu(m)) ? (m.a.lang===lang ? '' : m.a.en) : ''})).filter(x=>x.q||x.a);
    const by = new Map();
    for(let k=0;k<items.length && k<24;k+=8){
      const part=items.slice(k,k+8);
      try{ const r=await llm(env,[{role:'system',content:TR_SYS},{role:'user',content:`Target language: ${LANGS[lang]}\n`+JSON.stringify(part)}],1800);
        const j=String(r.text).match(/\[[\s\S]*\]/); if(j) for(const o of JSON.parse(j[0])) if(o&&o.i!==undefined) by.set(o.i,o); }catch(e){}
    }
    let n=0;
    for(const [i,m] of need.entries()){ const o=by.get(i)||{}; m.tr=m.tr||{}; const t=m.tr[lang]||{};
      if(t.q===undefined){ t.q = m.lang===lang ? m.orig : (o.q || (n<4 ? (n++, await trFree(env, m.en, 'en', lang)) : undefined)); }
      if(m.a && !t.a){ t.a = m.a.lang===lang ? m.a.orig : (fu(m) ? m.a.en : (o.a || (n<4 ? (n++, await trFree(env, m.a.en, 'en', lang)) : undefined))); }
      if(t.q===undefined) delete t.q; if(t.a===undefined) delete t.a;   // not translated yet – next refresh does it
      m.tr[lang]=t; }
  }
  return need.length;
}
const pub = (m, lang) => ({id:m.id, no:m.no, t:m.t, name:m.name, lang:m.lang, orig:m.orig,
  q:(m.tr&&m.tr[lang]&&m.tr[lang].q)||m.en, src:m.src||null, st:m.st,
  a: m.a ? {text:(m.tr&&m.tr[lang]&&m.tr[lang].a)||m.a.en, by:m.a.by, eng:m.a.eng||'', t:m.a.t, orig:m.a.orig, used:m.a.used||[], ok:m.a.ok||null} : null});

export default {
  async fetch(req, env){
    if(req.method==='OPTIONS') return new Response(null,{headers:cors(req)});
    const url = new URL(req.url); const ip = req.headers.get('CF-Connecting-IP')||'x';
    // POST only from the app page
    if(req.method==='POST' && !ORIGINS.includes(req.headers.get('Origin')||'')) return J(req,{error:'not allowed'},403);
    AIB=0;
    try{
      if(url.pathname==='/tr' && req.method==='POST'){   // question -> English, so the page can search its G2 data in English too
        if(!rate('tr:'+ip, 60, 3600e3)) return J(req,{error:'slow down'},429);
        const b=await req.json(); const text=clean(b.text,1000); const l=LANGS[b.lang]?b.lang:'en';
        if(!text || l==='en') return J(req,{en:text});
        let en=text;
        if(env.ANTHROPIC_KEY){ try{ const r=await claude(env,'Translate to English for a construction site data search. Keep idents, packing lists, MRF numbers, tags and numbers exactly. Return ONLY JSON {"en":"<English>"}',text,600); en=clean(r.en,1000)||text; }catch(e){} }
        else en=await trLlm(env,text,l,'en');
        return J(req,{en});
      }
      if(url.pathname==='/health') return J(req,{ok:true, mode:mode(env), time:Date.now()});
      if(url.pathname==='/diag'){
        const out={ver:'2.7', mode:mode(env), kv:!!env.CHAT, ai:!!env.AI, pin:!!env.ADMIN_PIN, key:!!env.ANTHROPIC_KEY};
        if(env.AI){ try{ const r=await env.AI.run(MT,{text:'Есть ли гайки на складе?',source_lang:'ru',target_lang:'en'}); out.translate=r; }catch(e){ out.translate_error=String(e.message||e).slice(0,200); }
          try{ const r=await llm(env,[{role:'user',content:'Say OK'}],10); out.llm=r.text; out.llm_model=r.model; }catch(e){ out.llm_error=String(e.message||e).slice(0,200); } }
        if(env.ANTHROPIC_KEY){ try{ const r=await claude(env,'Return ONLY JSON {"ok":true}','ping',20); out.claude=r; }catch(e){ out.claude_error=String(e.message||e).slice(0,200); } }
        return J(req,out);
      }

      if(url.pathname==='/msgs' && req.method==='GET'){
        const lang = LANGS[url.searchParams.get('lang')] ? url.searchParams.get('lang') : 'en';
        const a = await load(env); const live = a.filter(m=>!m.del); const last = live.slice(-120);
        try{ if(await translateFor(env, last, lang)) await save(env, a); }catch(e){}
        return J(req, {mode:mode(env), msgs:last.map(m=>pub(m,lang))});
      }

      if(url.pathname==='/ask' && req.method==='POST'){
        if(!rate('ask:'+ip, 30, 3600e3)) return J(req,{error:'Too many questions – try later'},429);
        const b = await req.json();
        const name = clean(b.name,40) || 'Crew', text = clean(b.text,1000), ctx = clean(b.ctx,14000);
        const ulang = LANGS[b.lang] ? b.lang : 'en';
        if(!text) return J(req,{error:'empty'},400);
        const src = {data: clean(b.src && b.src.data,40), refs: (Array.isArray(b.src&&b.src.refs)?b.src.refs:[]).slice(0,12).map(x=>clean(x,80))};
        const now = Date.now(); const seq = (parseInt(await env.CHAT.get('seq')||'0',10)||0)+1; await env.CHAT.put('seq', String(seq));
        const m = {id: now.toString(36)+Math.random().toString(36).slice(2,6), no:'Q-'+String(seq).padStart(4,'0'), t:now, name, lang:ulang, orig:text, en:text, st:'waiting', tr:{}, src};
        const pre = clean(b.pre, 4000);
        if(pre){   // exact details found in our follow-up data – show them, no AI guess
          m.en = env.ANTHROPIC_KEY ? text : ((ulang!=='en' && clean(b.en,1500)) || await trLlm(env, text, ulang, 'en'));
          m.a={by:'AI', eng:'Follow-up data', t:now, en:pre, orig:pre, lang:ulang, used:src.refs.slice(0,6)}; m.st='answered';
        } else if(env.ANTHROPIC_KEY){
          try{ const r = await claude(env, ASK_SYS, `Question from ${name} (chosen language: ${LANGS[ulang]}):\n${text}\n\nDATA:\n${ctx || '(no matching lines)'}`);
            m.lang = LANGS[r.lang] ? r.lang : ulang; m.en = clean(r.q_en,1500) || text;
            if(r.answerable && r.a_en){ m.a={by:'AI', eng:'Claude', t:now, en:clean(r.a_en,2000), orig:clean(r.a_own,2000)||clean(r.a_en,2000), lang:m.lang, used:(Array.isArray(r.used)?r.used:[]).slice(0,10).map(x=>clean(x,80))}; m.st='answered'; }
          }catch(e){ m.err = String(e.message||e).slice(0,80); }
        } else if(!pre){
          m.en = (ulang!=='en' && clean(b.en,1500)) || await trLlm(env, text, ulang, 'en');
          const ans = await answerFree(env, m.en, ctx);
          if(ans){ const used = src.refs.filter(r=>ans.includes(String(r).split(' ')[0])); m.a={by:'AI', eng:'Workers AI', t:now, en:ans, orig:await trLlm(env, ans, 'en', ulang), lang:ulang, used}; m.st='answered'; }
        }
        const a = await load(env); a.push(m); await save(env, a);
        await audit(env, {ev:'ask', id:m.id, no:m.no, name, st:m.st});
        if(m.st==='waiting') await tg(env, `❓ ${m.no} ${name} (${LANGS[m.lang]}): ${m.en}`);
        return J(req, {ok:true, id:m.id, no:m.no, st:m.st});
      }

      if(url.pathname==='/login' && req.method==='POST'){
        if(!rate('pin:'+ip, 5, 900e3)) return J(req,{error:'Too many attempts – wait 15 minutes'},429);
        const b = await req.json();
        if(!env.ADMIN_PIN || !same(String(b.pin||''), String(env.ADMIN_PIN))){ await audit(env,{ev:'login-fail', ip:ip.slice(0,20)}); return J(req,{ok:false},403); }
        await audit(env,{ev:'login'}); return J(req,{ok:true, token: await adminToken(env)});
      }

      // ---- Paul only (admin token) ----
      if(['/reply','/confirm','/del','/export'].includes(url.pathname)){
        const b = req.method==='POST' ? await req.json() : {token:url.searchParams.get('token')};
        if(!rate('adm:'+ip, 60, 600e3)) return J(req,{error:'slow down'},429);
        if(!(await isAdmin(env, b.token))) return J(req,{error:'not authorised'},403);
        const a = await load(env);
        if(url.pathname==='/export'){
          const rows=[['No','Date','Name','Language','Question (original)','Question (EN)','Status','Answered by','Engine','Answer (EN)','Answer time','Confirmed by Paul','Data date','Sources sent','Sources used','Removed']];
          const d=t=>t?new Date(t).toISOString().replace('T',' ').slice(0,16):'';
          for(const m of a) rows.push([m.no||'',d(m.t),m.name,m.lang,m.orig,m.en,m.st,m.a?m.a.by:'',m.a?m.a.eng||'':'',m.a?m.a.en:'',m.a?d(m.a.t):'',m.a&&m.a.ok?d(m.a.ok.t):'',(m.src||{}).data||'',((m.src||{}).refs||[]).join('; '),m.a?(m.a.used||[]).join('; '):'',m.del?d(m.del.t):'']);
          const csv='﻿'+rows.map(r=>r.map(x=>'"'+String(x??'').replace(/"/g,'""')+'"').join(',')).join('\r\n');
          return new Response(csv,{headers:{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="G2_Crew_Ask_log.csv"','Cache-Control':'no-store',...cors(req)}});
        }
        const m = a.find(x=>x.id===b.id); if(!m) return J(req,{error:'not found'},404);
        if(url.pathname==='/reply'){
          const text = clean(b.text,2000); if(!text) return J(req,{error:'empty'},400);
          let en=text, l='en';
          if(env.ANTHROPIC_KEY){ try{ const r=await claude(env,'Detect the language and translate to English. Return ONLY JSON {"lang":"<ISO 639-1>","en":"<English>"}',text,1500); en=clean(r.en,2000)||text; l=LANGS[r.lang]?r.lang:'en'; }catch(e){} }
          m.a={by:'Paul', eng:'', t:Date.now(), en, orig:text, lang:l, used:[], ok:{t:Date.now()}}; m.st='answered';
          for(const k in (m.tr||{})) delete m.tr[k].a;
          await save(env,a); await audit(env,{ev:'reply', id:m.id, no:m.no}); return J(req,{ok:true});
        }
        if(url.pathname==='/confirm'){
          if(!m.a) return J(req,{error:'no answer'},400);
          m.a.ok={t:Date.now()}; await save(env,a); await audit(env,{ev:'confirm', id:m.id, no:m.no}); return J(req,{ok:true});
        }
        if(url.pathname==='/del'){
          m.del={t:Date.now()}; await save(env,a); await audit(env,{ev:'remove', id:m.id, no:m.no}); return J(req,{ok:true});
        }
      }
      return J(req,{ok:true, service:'G2 Crew Ask', mode:mode(env)});
    }catch(e){ return J(req,{error:'server error'},500); }
  }
};
