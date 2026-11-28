/* Visar "Appen har flyttat" på gamla adressen (drenicapb.github.io) i vanliga webbläsare.
   Knappen tar med sparade data till https://apps-6lf.pages.dev via flytt.html. Visas inte i apparna. */
(function(){
 if(location.hostname!=="drenicapb.github.io")return;
 if(window.SQApp||window.QCApp||window.Android||window.EdgeApp)return;
 const till=location.pathname.replace(/^\/Spel/,"")||"/";
 function show(){
  const b=document.createElement("div");
  b.style.cssText="position:fixed;left:10px;right:10px;bottom:calc(10px + env(safe-area-inset-bottom));z-index:99999;background:#2777C7;color:#fff;border:3px solid #2B1B17;border-radius:16px;padding:12px 14px;font:600 15px system-ui,sans-serif;box-shadow:0 5px 0 #2B1B17;display:flex;gap:10px;align-items:center";
  b.innerHTML='<span style="flex:1">🚚 Appen har flyttat till <b>apps-6lf.pages.dev</b></span><a style="background:#FFC83A;color:#2B1B17;border-radius:12px;padding:8px 12px;text-decoration:none;font-weight:700;white-space:nowrap">Flytta hit</a><button aria-label="Stäng" style="background:none;border:0;color:#fff;font-size:22px">✕</button>';
  b.querySelector("a").href="/Spel/flytt.html?till="+encodeURIComponent(till+location.search);
  b.querySelector("button").onclick=()=>b.remove();
  document.body.appendChild(b)}
 if(document.body)show();else addEventListener("DOMContentLoaded",show)
})();
