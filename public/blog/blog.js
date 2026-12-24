(function(){const A=window.TC_BLOG_ARTICLES||[],C=window.TC_BLOG_CATEGORIES||[],b=document.body,p=b.dataset.blogPage||"home",cat=b.dataset.category,slug=b.dataset.article,params=new URLSearchParams(window.location.search),search=document.getElementById("tb-search"),input=document.getElementById("tb-q"),hasResults=!!document.getElementById("tb-articles");function card(a){return '<article class="tb-card"><a href="/blog/'+a.slug+'/"><div class="tb-card-art"><img src="'+a.image.replace("w=1200&h=675","w=640&h=360")+'" alt="'+a.imageAlt+'" loading="lazy" decoding="async" width="640" height="360"></div><div class="tb-card-copy"><small>'+a.category+'</small><h3>'+a.title+'</h3><p>'+a.description+'</p><span class="tb-status">Read article</span></div></a></article>'}function show(list){const el=document.getElementById("tb-articles");if(el)el.innerHTML=list.map(card).join("");const empty=document.getElementById("tb-empty");if(empty)empty.hidden=list.length>0}const cats=document.getElementById("tb-categories");if(cats)cats.innerHTML=C.map(c=>'<a class="tb-category" href="/blog/category/'+c.slug+'/"><b>'+c.name+'</b><small>'+c.description+'</small></a>').join("");if(p==="category")show(A.filter(a=>a.categorySlug===cat));else if(p==="article"){const a=A.find(x=>x.slug===slug);if(a){document.title=a.title+" | TEZZ CONNECT Blog";document.querySelector("h1").textContent=a.title;document.querySelector(".tb-deck").textContent=a.description;}}else show(A);function filter(){if(!hasResults)return;const q=(input?.value||"").trim().toLowerCase(),list=A.filter(a=>(a.title+" "+a.category+" "+a.description).toLowerCase().includes(q));show(p==="category"?list.filter(a=>a.categorySlug===cat):list)}if(input&&params.has("q"))input.value=params.get("q")||"";search?.addEventListener("submit",e=>{e.preventDefault();if(!hasResults){const q=(input?.value||"").trim();window.location.href="/blog/"+(q?"?q="+encodeURIComponent(q):"");return}filter();document.getElementById("articles")?.scrollIntoView({behavior:"smooth"})});input?.addEventListener("input",filter);if(params.has("q"))filter()})();
;(function(){if(!document.createElement||!document.head||!document.head.appendChild)return;var s=document.createElement('script');s.src='/site-discovery.js';s.defer=true;document.head.appendChild(s);})();

/* Keep one identical footer on every Blog page, including legacy article HTML. */
;(function(){
  if(typeof document.querySelector!=="function")return;
  var footer=document.querySelector("body.tc-blog-home footer.tb-footer, body.tc-blog footer.tb-footer, footer.tb-footer");
  if(!footer)return;
  footer.innerHTML=
    '<div class="tb-footer-brand"><a class="tb-brand" href="/blog/"><strong>TEZZ <span>CONNECT</span></strong><b>Blog</b></a><p>Practical internet education, troubleshooting and technology explanations.</p></div>'+
    '<div class="tb-footer-browse"><strong>Browse</strong><a href="/blog/">Blog Home</a><a href="/blog/#topics">Categories</a><a href="/blog/#articles">All Articles</a></div>'+
    '<div class="tb-footer-editorial"><strong>Editorial</strong><a href="/blog/about/">About the Blog</a><a href="/blog/editorial-policy/">Editorial Policy</a><a href="/blog/disclaimer/">Disclaimer</a></div>'+
    '<div class="tb-footer-explore"><strong>Explore more from TEZZ CONNECT</strong><a href="/">Internet Speed Test</a><a href="/internet-doctor/">Internet Doctor</a><a href="/network-tools/">Network Tools</a><a href="/guides/">Internet Knowledge Hub</a><a href="/blog/">Blog &amp; Technology Guides</a><a href="/global-network/">Global Network</a><a href="/about/">About</a></div>';
  footer.setAttribute("aria-label","TEZZ CONNECT Blog footer");
})();

;(function(){if(!document.createElement||!document.head||!document.head.appendChild)return;var s=document.createElement("script");s.src="/blog/affiliate.js";s.defer=true;document.head.appendChild(s)})();


/* Site-wide festive greeting for the separately rendered static Blog pages. */
;(function(){
  try { if (sessionStorage.getItem("tezz-christmas-greeting-dismissed") === "true") return; } catch(e) {}
  function showGreeting(){
    if (!document.body || document.querySelector(".tc-festive-card")) return;
    var card=document.createElement("aside");
    card.className="tc-festive-card";
    card.setAttribute("aria-label","TEZZ CONNECT Christmas and New Year greeting");
    card.innerHTML='<div class="tc-festive-card-top"><span>TEZZ CONNECT</span><button type="button" aria-label="Close greeting">×</button></div><h2>Happy Christmas and Happy New Year!</h2><p>Wishing you joy, happiness, peace and success. May the coming year bring new opportunities and wonderful moments.</p>';
    card.querySelector("button").addEventListener("click",function(){card.remove();try{sessionStorage.setItem("tezz-christmas-greeting-dismissed","true");}catch(e){}});
    document.body.appendChild(card);
  }
  window.setTimeout(showGreeting,900);
})();
