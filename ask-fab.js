// Floating "Ask" chat button – shown on every CCR app page, opens the G2 Crew Ask page.
// Usage: <script src="ask-fab.js" data-base="./" data-bottom="20"></script>
(function(){
  var s = document.currentScript || {};
  var base = (s.dataset && s.dataset.base) || './';
  var bottom = parseInt((s.dataset && s.dataset.bottom) || '20', 10);
  var W = 'https://proud-paper-b708.kishomani.workers.dev';
  var lang = 'en'; try{ lang = localStorage.getItem('ask_lang') || 'en'; }catch(e){}
  var L = {en:'Ask',ru:'Спросить',tr:'Sor',uz:'So‘rash',tg:'Пурсидан',ky:'Суроо',az:'Soruş',kk:'Сұрау',hi:'पूछें',ta:'கேள்'};
  var css = document.createElement('style');
  css.textContent = '#askfab{position:fixed;right:max(16px,env(safe-area-inset-right,0px));bottom:calc(env(safe-area-inset-bottom,0px) + '+bottom+'px);z-index:30;'+
    'display:flex;align-items:center;gap:8px;background:#1F3864;color:#fff;border:0;border-radius:28px;padding:12px 18px 12px 14px;'+
    'font:600 15px/1 Inter,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;box-shadow:0 6px 18px rgba(16,24,40,.28);cursor:pointer;text-decoration:none}'+
    '#askfab:active{transform:scale(.96)}#askfab svg{width:22px;height:22px}'+
    '#askfab .b{position:absolute;top:-4px;right:-4px;background:#f04438;color:#fff;border-radius:10px;min-width:20px;height:20px;padding:0 5px;font-size:12px;line-height:20px;text-align:center;display:none}'+
    '@media print{#askfab{display:none}}';
  document.head.appendChild(css);
  function add(){
    if(document.getElementById('askfab')) return;
    var a = document.createElement('a'); a.id='askfab'; a.href = base + 'ask/'; a.setAttribute('aria-label','Ask – crew questions');
    a.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/><path d="M9.5 10a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5v.2"/><circle cx="12" cy="17" r=".6" fill="currentColor"/></svg><span>'+(L[lang]||L.en)+'</span><span class="b"></span>';
    document.body.appendChild(a);
    // waiting-question count (only for Paul's phone, where the PIN is saved)
    var pin=''; try{ pin = localStorage.getItem('ask_tok') || ''; }catch(e){}
    if(pin && window.fetch){
      fetch(W + '/msgs?lang=en', {cache:'no-store'}).then(function(r){return r.json();}).then(function(d){
        var n = (d.msgs||[]).filter(function(m){return m.st==='waiting';}).length;
        if(n){ var b=a.querySelector('.b'); b.textContent=n; b.style.display='block'; }
      }).catch(function(){});
    }
  }
  if(document.body) add(); else document.addEventListener('DOMContentLoaded', add);
})();
