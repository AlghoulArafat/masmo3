// أدوات واجهة صغيرة: إنشاء عناصر، أيقونات، توست، شيت
export function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k === 'text') e.textContent = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'dataset') Object.assign(e.dataset, v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat(9)) {
    if (k == null || k === false) continue;
    e.append(k.nodeType ? k : document.createTextNode(String(k)));
  }
  return e;
}

const P = {
  back: 'M15 5l-7 7 7 7',
  search: 'M11 19a8 8 0 100-16 8 8 0 000 16zM21 21l-4.3-4.3',
  play: 'M8 5l11 7-11 7z',
  pause: 'M9 5v14M15 5v14',
  next: 'M6 5l8 7-8 7M17 5v14',
  prev: 'M18 5l-8 7 8 7M7 5v14',
  skip: 'M4 5l7 7-7 7zM13 5l7 7-7 7z',
  book: ['M12 6.8C10.4 5.4 8.3 4.7 6 4.7H3.5v13.6H6c2.3 0 4.4.7 6 2.1 1.6-1.4 3.7-2.1 6-2.1h2.5V4.7H18c-2.3 0-4.4.7-6 2.1z', 'M12 6.8v13.6'],
  plus: 'M12 5v14M5 12h14',
  gear: 'M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.6 1.6 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.6 1.6 0 00-2.7 1.1V21a2 2 0 11-4 0v-.1A1.6 1.6 0 004.6 19l-.1.1a2 2 0 11-2.8-2.8l.1-.1A1.6 1.6 0 003 15a2 2 0 010-4 1.6 1.6 0 001.1-2.7l-.1-.1a2 2 0 112.8-2.8l.1.1A1.6 1.6 0 009 4.6V4a2 2 0 114 0v.1A1.6 1.6 0 0019 4.6l.1-.1a2 2 0 112.8 2.8l-.1.1A1.6 1.6 0 0021 11a2 2 0 010 4z',
  doc: 'M14 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8zM14 3v5h5',
  image: 'M3 5a2 2 0 012-2h14a2 2 0 012 2v14a2 2 0 01-2 2H5a2 2 0 01-2-2zM8.5 10a1.5 1.5 0 100-3 1.5 1.5 0 000 3zM21 16l-5-5L5 21',
  table: 'M3 5h18v14H3zM3 10h18M9 5v14M15 5v14',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  camera: 'M23 19a2 2 0 01-2 2H3a2 2 0 01-2-2V8a2 2 0 012-2h4l2-3h6l2 3h4a2 2 0 012 2zM12 17a4 4 0 100-8 4 4 0 000 8z',
  more: 'M12 13a1 1 0 100-2 1 1 0 000 2zM19 13a1 1 0 100-2 1 1 0 000 2zM5 13a1 1 0 100-2 1 1 0 000 2z',
  speaker: 'M11 5L6 9H2v6h4l5 4zM19 9a5 5 0 010 6M22 6a9 9 0 010 12',
  clock: 'M12 21a9 9 0 100-18 9 9 0 000 18zM12 7v5l3 2',
  lock: 'M5 11h14v10H5zM8 11V7a4 4 0 018 0v4',
  check: 'M20 6L9 17l-5-5',
  copy: 'M9 9h10v10H9zM5 15H3V3h12v2',
  arrow: 'M15 5l-7 7 7 7',
  trash: 'M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14',
  stop: 'M6 6h12v12H6z',
  moon: 'M21 12.8A9 9 0 1111.2 3a7 7 0 009.8 9.8z',
  sun: 'M12 17a5 5 0 100-10 5 5 0 000 10zM12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4',
  expand: 'M4 14v6h6M20 10V4h-6',
  volume: 'M11 5L6 9H2v6h4l5 4z',
  spark: 'M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z',
};
export function ico(name, cls = '') {
  const d = P[name] || P.doc;
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('fill', name === 'play' ? 'currentColor' : 'none');
  s.setAttribute('stroke', 'currentColor');
  s.setAttribute('stroke-width', '1.9');
  s.setAttribute('stroke-linecap', 'round');
  s.setAttribute('stroke-linejoin', 'round');
  s.setAttribute('class', cls);
  for (const dd of (Array.isArray(d) ? d : [d])) {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', dd);
    s.append(p);
  }
  return s;
}

let toastT = null;
export function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastT);
  toastT = setTimeout(() => { t.hidden = true; }, 2600);
}

export function sheet(content, opts = {}) {
  const wrap = document.getElementById('sheet');
  wrap.innerHTML = '';
  const box = h('div', { class: 'sheet' }, content);
  wrap.append(box);
  wrap.hidden = false;
  wrap.onclick = (e) => { if (e.target === wrap && opts.dismissable !== false) closeSheet(); };
  return box;
}
export function closeSheet() {
  const wrap = document.getElementById('sheet');
  wrap.hidden = true;
  wrap.innerHTML = '';
}

export function fileInput(accept, onFile, capture) {
  const inp = h('input', { type: 'file', accept, style: { display: 'none' } });
  if (capture) inp.setAttribute('capture', capture);
  inp.addEventListener('change', () => {
    const f = inp.files && inp.files[0];
    if (f) onFile(f);
    inp.remove();
  });
  document.body.append(inp);
  inp.click();
}

export function confirmSheet(title, body, okLabel, onOk) {
  const c = h('div', {},
    h('h3', { text: title }),
    h('div', { class: 'sd', text: body }),
    h('div', { class: 'btnrow' },
      h('button', { class: 'btn plain', onclick: closeSheet, text: 'إلغاء' }),
      h('button', { class: 'btn primary', onclick: () => { closeSheet(); onOk(); }, text: okLabel })
    )
  );
  sheet(c);
}
