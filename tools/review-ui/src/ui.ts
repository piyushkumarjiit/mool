export const REVIEW_HTML = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Mool — Review</title><link rel="stylesheet" href="/styles.css"></head>
<body class="rv-body"><div class="rv-app" id="rv-root" data-theme="light">
<header class="rv-appbar"><div class="rv-brand"><strong>Mool Review</strong><span class="rv-muted rv-small" id="rv-counter">0 of 0</span></div>
<label class="rv-small rv-muted" for="rv-reviewer">Reviewer</label><select class="rv-select" id="rv-reviewer" aria-label="Reviewer handle"></select>
<button class="rv-btn rv-btn-ghost rv-btn-sm" id="rv-theme" type="button">Theme</button></header>
<main class="rv-layout"><section class="rv-main" id="rv-main" aria-live="polite"></section>
<aside class="rv-side"><div class="rv-sec">Up next (Tier 1 → 2)</div><div class="rv-group" id="rv-queue"></div>
<div class="rv-small rv-muted rv-shortcuts">Keys: A approve · E edit · S 2nd opinion · R reject · J/K next/prev</div></aside></main>
</div><script src="/app.js" defer></script></body></html>`;

export const REVIEW_CSS = `.rv-body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans","Noto Sans Devanagari",sans-serif}
.rv-app{--bg:#fbf8f3;--surface:#fff;--surface-2:#f3eee6;--text:#1c1917;--text-2:#57534e;--text-3:#78716c;--border:#e5dfd6;--hairline:#e5dfd6;--field-border:#d6cfc4;--primary:#0b6b4f;--on-primary:#fff;--primary-soft:#dff1e8;--hindi:#9f1239;--hindi-soft:#fbe4e9;--warn:#9a3412;--warn-soft:#ffedd5;--ok:#166534;--ok-soft:#dcfce7;--danger:#b42318;min-height:100vh;background:var(--bg);color:var(--text);font-size:15px;line-height:1.45;box-sizing:border-box}
.rv-app[data-theme="dark"]{--bg:#14110f;--surface:#1f1b18;--surface-2:#2a2521;--text:#f5efe8;--text-2:#b8aea5;--text-3:#8f857c;--border:#3a332d;--hairline:#3a332d;--field-border:#4a423b;--primary:#5ee0a8;--on-primary:#052e1d;--primary-soft:#163b2e;--hindi:#fda4af;--hindi-soft:#3b1a22;--warn:#fdba74;--warn-soft:#3b1f0f;--ok:#86efac;--ok-soft:#14331f;--danger:#ff8a80}
.rv-app .rv-appbar{display:flex;align-items:center;gap:12px;padding:12px 24px;border-bottom:1px solid var(--hairline);background:var(--surface)}
.rv-app .rv-brand{display:flex;align-items:baseline;gap:10px;flex:1;min-width:0}
.rv-app .rv-layout{max-width:1080px;margin:0 auto;padding:20px 24px;display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:24px;align-items:start}
@media(max-width:820px){.rv-app .rv-layout{grid-template-columns:minmax(0,1fr)}}
.rv-app .rv-card{background:var(--surface);border:1px solid var(--border);border-radius:16px;padding:16px;margin-bottom:14px}
.rv-app .rv-head-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.rv-app .rv-word{font-size:26px;font-weight:700;margin:0;flex:1;min-width:0}
.rv-app .rv-chip{display:inline-flex;align-items:center;padding:2px 10px;border-radius:999px;background:var(--surface-2);color:var(--text-2);font-size:12px;font-weight:600}
.rv-app .rv-chip.rv-warn{background:var(--warn-soft);color:var(--warn)}
.rv-app .rv-quote{border-left:3px solid var(--hairline);padding:2px 0 2px 10px;margin:8px 0 0}
.rv-app .rv-sec{font-size:13px;font-weight:600;color:var(--text-2);margin:0 0 8px}
.rv-app .rv-ftable{border:1px solid var(--border);border-radius:12px;overflow:hidden}
.rv-app .rv-frow{display:flex;border-bottom:1px solid var(--border)}.rv-app .rv-frow:last-child{border-bottom:0}
.rv-app .rv-fk{width:120px;flex:none;padding:10px 12px;font-size:13px;color:var(--text-2);background:var(--surface-2)}
.rv-app .rv-fv{flex:1;padding:8px 12px;min-width:0;overflow-wrap:anywhere}
.rv-app .rv-old{background:var(--hindi-soft);color:var(--hindi);text-decoration:line-through;padding:4px 8px;border-radius:6px}
.rv-app .rv-new{background:var(--ok-soft);color:var(--ok);font-weight:600;padding:4px 8px;border-radius:6px;margin-top:4px}
.rv-app .rv-unch{padding:4px 8px}.rv-app .rv-hi{font-size:17px}
.rv-app .rv-lint{font-size:13px;margin-top:10px;font-weight:600;color:var(--ok)}.rv-app .rv-lint.rv-bad{color:var(--danger)}
.rv-app .rv-noncopy{display:flex;align-items:center;gap:10px;padding:12px 14px;border:1.5px solid var(--field-border);border-radius:12px;background:var(--surface);margin-bottom:12px;font-weight:500;cursor:pointer}
.rv-app .rv-actions{display:grid;grid-template-columns:1fr 1fr;gap:10px}.rv-app .rv-subactions{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}
.rv-app .rv-btn{min-height:46px;padding:0 16px;border-radius:12px;border:0;font:inherit;font-weight:600;cursor:pointer;display:inline-flex;align-items:center;justify-content:center}
.rv-app .rv-btn-sm{min-height:34px;padding:0 12px;font-size:13px}.rv-app .rv-btn:disabled{opacity:.45;cursor:not-allowed}
.rv-app .rv-btn-primary{background:var(--primary);color:var(--on-primary)}.rv-app .rv-btn-secondary{background:var(--primary-soft);color:var(--primary)}
.rv-app .rv-btn-ghost{background:transparent;color:var(--primary);border:1.5px solid var(--primary)}.rv-app .rv-btn-reject{background:transparent;color:var(--danger);border:1.5px solid var(--danger)}
.rv-app .rv-select,.rv-app .rv-input{font:inherit;color:var(--text);background:var(--surface);border:1px solid var(--field-border);border-radius:8px;padding:6px 10px;box-sizing:border-box}
.rv-app .rv-input{width:100%;margin-top:4px}
.rv-app .rv-group{background:var(--surface);border:1px solid var(--hairline);border-radius:14px;overflow:hidden}
.rv-app .rv-li{width:100%;text-align:left;border:0;background:transparent;color:inherit;font:inherit;display:flex;align-items:center;gap:10px;padding:10px 14px;border-bottom:1px solid var(--hairline);cursor:pointer}
.rv-app .rv-li:last-child{border-bottom:0}.rv-app .rv-li.rv-current{background:var(--primary-soft)}.rv-app .rv-li-main{flex:1;min-width:0}
.rv-app .rv-muted{color:var(--text-2)}.rv-app .rv-small{font-size:13px}.rv-app .rv-err{color:var(--danger);margin-top:8px;font-size:13px;font-weight:600}.rv-app .rv-shortcuts{margin-top:10px}`;

export const REVIEW_JS = `(()=>{
const $=id=>document.getElementById(id),el=(t,c,x)=>{const n=document.createElement(t);if(c)n.className=c;if(x!==undefined)n.textContent=x;return n;};
let s={items:[],reviewers:[],idx:0,editing:false,nc:false,err:""};
async function load(){
  const d=await(await fetch("/api/queue")).json();
  s.items=d.items||[];s.reviewers=d.reviewers||[];
  if(s.idx>=s.items.length)s.idx=Math.max(0,s.items.length-1);
  const sel=$("rv-reviewer"),prev=sel.value;sel.replaceChildren();
  if(!s.reviewers.length)sel.appendChild(el("option","","No active reviewers in data/experts.json"));
  else{for(const r of s.reviewers){const o=el("option","",r.handle+" ("+r.role+")");o.value=r.handle;sel.appendChild(o);}if(prev&&s.reviewers.some(r=>r.handle===prev))sel.value=prev;}
  render();
}
function diffTable(item,edited){
  const t=el("div","rv-ftable"),base=s.editing?item.draft.draft_revision.payload:item.existingPayload,next=edited||item.draft.draft_revision.payload;
  const fmtAlt=xs=>(xs||[]).map(x=>x.devanagari+" ("+x.transliteration_simple+(x.gender?", "+x.gender:"")+")").join("; ")||"—";
  const fmtAh=xs=>(xs||[]).map(x=>x.devanagari+" ("+x.roman+", "+x.kind+(x.note?": "+x.note:"")+")").join("; ")||"—";
  const rows=[];
  next.senses.forEach((b,si)=>{
    const a=base&&base.senses[si]?base.senses[si]:null,p=next.senses.length>1?"S"+(si+1)+" ":"";
    rows.push(
      [p+"POS",a?a.pos:null,b.pos,false],
      [p+"Gloss",a?a.english_gloss:null,b.english_gloss,false],
      [p+"Formal Hindi",a?a.formal_hindi.devanagari:null,b.formal_hindi.devanagari,true],
      [p+"Translit.",a?a.formal_hindi.transliteration_simple:null,b.formal_hindi.transliteration_simple,false],
      [p+"Gender",a?(a.formal_hindi.gender||"—"):null,b.formal_hindi.gender||"—",false],
      [p+"Alt. Hindi",a?fmtAlt(a.alt_formal_hindi):null,fmtAlt(b.alt_formal_hindi),true],
      [p+"Also heard",a?fmtAh(a.also_heard):null,fmtAh(b.also_heard),true],
      [p+"Example (HI)",a?a.example.hindi_devanagari:null,b.example.hindi_devanagari,true],
      [p+"Example (Tr.)",a?a.example.hindi_transliteration_simple:null,b.example.hindi_transliteration_simple,false],
      [p+"Example (EN)",a?a.example.english:null,b.example.english,false],
      [p+"Usage note",a?a.usage_note:null,b.usage_note,false]
    );
  });
  for(const [l,bf,af,hi] of rows){
    const changed=bf!==null&&bf!==af,row=el("div","rv-frow");row.appendChild(el("div","rv-fk",l));const v=el("div","rv-fv");
    if(changed&&bf!==null){const o=el("div","rv-old"+(hi?" rv-hi":""),bf),n=el("div","rv-new"+(hi?" rv-hi":""),af);if(hi){o.lang="hi";n.lang="hi";}v.append(o,n);}
    else{const d=el("div","rv-unch"+(hi?" rv-hi":""),af);if(hi)d.lang="hi";v.appendChild(d);}
    row.appendChild(v);t.appendChild(row);
  }
  return t;
}
async function submit(action,extra={}){
  const item=s.items[s.idx];if(!item)return;s.err="";
  const res=await fetch("/api/review",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({filename:item.filename,action,reviewerHandle:$("rv-reviewer").value,nonCopyingConfirmed:s.nc,...extra})});
  const body=await res.json();if(!res.ok){s.err=body.error||"Action failed";render();return;}
  s.editing=false;s.nc=false;await load();
}
function goTo(i){s.idx=i;s.editing=false;s.nc=false;s.err="";render();}
function render(){
  const main=$("rv-main"),q=$("rv-queue");main.replaceChildren();q.replaceChildren();
  $("rv-counter").textContent=s.items.length?(s.idx+1)+" of "+s.items.length:"0 of 0";
  s.items.forEach((it,i)=>{const b=el("button","rv-li"+(i===s.idx?" rv-current":""));b.type="button";const m=el("span","rv-li-main");m.append(el("strong","",it.draft.headword),el("span","rv-small rv-muted"," — Tier "+it.draft.tier+" · "+it.draft.draft_meta.draft_confidence+(it.draft.draft_meta.needs_second_opinion?" · 2nd opinion":"")));b.appendChild(m);b.onclick=()=>goTo(i);q.appendChild(b);});
  const item=s.items[s.idx];if(!item){main.appendChild(el("div","rv-card","No drafts waiting in data/drafts/."));return;}
  const d=item.draft,rev=d.draft_revision,hc=el("section","rv-card"),hr=el("div","rv-head-row");
  hr.append(el("h1","rv-word",d.headword),el("span","rv-chip","Tier "+d.tier),el("span","rv-chip"+(d.draft_meta.draft_confidence==="low"?" rv-warn":""),d.draft_meta.draft_confidence));
  if(d.draft_meta.reviewer_flag)hr.appendChild(el("span","rv-chip rv-warn",d.draft_meta.reviewer_flag));
  if(d.draft_meta.needs_second_opinion)hr.appendChild(el("span","rv-chip rv-warn","2nd opinion"));
  hc.append(hr,el("div","rv-small rv-muted","Model: "+(rev.author_model||"unknown")+(d.freq_rank?" · Rank #"+d.freq_rank:"")),el("p","rv-quote",rev.change_summary));main.appendChild(hc);
  let edited=structuredClone(rev.payload),dc=el("section","rv-card"),dw=el("div");
  dw.appendChild(diffTable(item,s.editing?edited:null));
  dc.append(el("div","rv-sec","Entry & diff"),dw,el("div","rv-lint"+(item.lintOk?"":" rv-bad"),item.lintOk?"Passes the dictionary checks":item.lintErrors.map(e=>e.rule+": "+e.message).join("; ")));main.appendChild(dc);
  let sumIn=null;
  if(s.editing){
    const ec=el("section","rv-card");
    const add=(l,v,fn)=>{const lb=el("label","rv-small rv-muted",l),ip=el("input","rv-input");ip.value=v;ip.oninput=()=>{fn(ip.value);dw.replaceChildren(diffTable(item,edited));};lb.appendChild(ip);ec.appendChild(lb);};
    edited.senses.forEach((sn,si)=>{
      ec.appendChild(el("div","rv-sec","Edit sense "+(si+1)+" before accepting"));
      add("English gloss",sn.english_gloss,v=>{sn.english_gloss=v;});add("Formal Hindi",sn.formal_hindi.devanagari,v=>{sn.formal_hindi.devanagari=v;});
      add("Transliteration",sn.formal_hindi.transliteration_simple,v=>{sn.formal_hindi.transliteration_simple=v;});add("Gender (m/f/mf)",sn.formal_hindi.gender||"",v=>{sn.formal_hindi.gender=v.trim()||null;});
      (sn.alt_formal_hindi||[]).forEach((af,ai)=>{add("Alt. Hindi "+(ai+1),af.devanagari,v=>{af.devanagari=v;});add("Alt. Translit. "+(ai+1),af.transliteration_simple,v=>{af.transliteration_simple=v;});add("Alt. Gender "+(ai+1),af.gender||"",v=>{af.gender=v.trim()||null;});});
      (sn.also_heard||[]).forEach((ah,ai)=>{add("Also heard "+(ai+1),ah.devanagari,v=>{ah.devanagari=v;});add("Also heard roman "+(ai+1),ah.roman,v=>{ah.roman=v;});add("Also heard kind "+(ai+1),ah.kind,v=>{ah.kind=v;});add("Also heard note "+(ai+1),ah.note,v=>{ah.note=v;});});
      add("Example (HI)",sn.example.hindi_devanagari,v=>{sn.example.hindi_devanagari=v;});add("Example (Translit.)",sn.example.hindi_transliteration_simple,v=>{sn.example.hindi_transliteration_simple=v;});add("Example (EN)",sn.example.english,v=>{sn.example.english=v;});add("Usage note",sn.usage_note,v=>{sn.usage_note=v;});
    });
    const sl=el("label","rv-small rv-muted","Change summary");sumIn=el("input","rv-input");sumIn.value="Edited and approved AI seed draft.";sl.appendChild(sumIn);ec.appendChild(sl);main.appendChild(ec);
  }
  const ncL=el("label","rv-noncopy"),ncB=el("input");ncB.type="checkbox";ncB.checked=s.nc;ncL.append(ncB,document.createTextNode("Not copied from a proprietary dictionary (Contributor Terms v1)"));main.appendChild(ncL);
  const nL=el("label","rv-small rv-muted","Review notes (optional)"),nIn=el("input","rv-input");nIn.placeholder="Reason or note...";nL.appendChild(nIn);main.appendChild(nL);
  const acts=el("div","rv-actions"),rej=el("button","rv-btn rv-btn-reject","Reject"),app=el("button","rv-btn rv-btn-primary",s.editing?"Save & Approve":"Approve");
  rej.id="rv-reject";app.id="rv-approve";rej.type="button";app.type="button";app.disabled=!s.nc;ncB.onchange=()=>{s.nc=ncB.checked;app.disabled=!s.nc;};
  rej.onclick=()=>submit("reject",{notes:nIn.value});
  app.onclick=()=>s.editing?submit("edit",{editedPayload:edited,changeSummary:sumIn.value,notes:nIn.value}):submit("approve",{notes:nIn.value});
  acts.append(rej,app);main.appendChild(acts);
  const sub=el("div","rv-subactions"),ed=el("button","rv-btn rv-btn-ghost rv-btn-sm",s.editing?"Cancel edit":"Edit before accepting"),sec=el("button","rv-btn rv-btn-secondary rv-btn-sm","Flag for 2nd opinion"),sk=el("button","rv-btn rv-btn-ghost rv-btn-sm","Skip");
  sec.id="rv-second";ed.type="button";sec.type="button";sk.type="button";ed.onclick=()=>{s.editing=!s.editing;render();};sec.onclick=()=>submit("second_opinion",{notes:nIn.value});
  sk.onclick=()=>{if(s.items.length>1)goTo((s.idx+1)%s.items.length);};
  sub.append(ed,sec,sk);main.appendChild(sub);if(s.err)main.appendChild(el("div","rv-err",s.err));
}
$("rv-theme").onclick=()=>{const r=$("rv-root");r.dataset.theme=r.dataset.theme==="dark"?"light":"dark";};
document.addEventListener("keydown",e=>{if(e.target&&["INPUT","SELECT","TEXTAREA"].includes(e.target.tagName))return;const k=e.key.toLowerCase();
  if(k==="j"&&s.items.length>1)goTo((s.idx+1)%s.items.length);else if(k==="k"&&s.items.length>1)goTo((s.idx-1+s.items.length)%s.items.length);
  else if(k==="e"){s.editing=!s.editing;render();}else if(k==="a"&&s.nc)$("rv-approve")?.click();else if(k==="s")$("rv-second")?.click();else if(k==="r")$("rv-reject")?.click();});
load();})();`;
