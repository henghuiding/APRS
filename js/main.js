/* main.js — figure auto-swap + BibTeX copy */

// Copy BibTeX
function copyBib(){
  const t = document.getElementById('bib').innerText;
  navigator.clipboard.writeText(t).then(()=>{
    const b = document.querySelector('.copy');
    const o = b.innerText; b.innerText = 'Copied ✓';
    setTimeout(()=> b.innerText = o, 1500);
  });
}

// Auto-swap figure placeholders -> PNG when the asset exists.
// (run scripts/build_figures.sh to produce assets/*.png; no HTML edit needed)
document.querySelectorAll('.figure[data-fig]').forEach(fig=>{
  const src = fig.getAttribute('data-fig');
  const img = new Image();
  img.onload = ()=>{
    const ph = fig.querySelector('.placeholder');
    if(!ph) return;
    const el = document.createElement('img');
    el.src = src; el.alt = fig.getAttribute('data-alt') || '';
    ph.replaceWith(el);
  };
  img.src = src;   // 404 -> onerror (ignored) -> placeholder stays
});
