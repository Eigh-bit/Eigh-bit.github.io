(() => {
  const stage = document.querySelector('.reflections'),
    reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const wide = [
    [0, 103, 37, 1, 56, 211, 0, 180],
    [59, 108, 77, 121, 80, 181, 63, 181],
    [80, 76, 107, 98, 112, 176, 80, 176],
    [408, 126, 428, 118, 423, 172, 403, 172],
    [430, 99, 445, 93, 435, 178, 424, 178],
    [465, 172, 482, 54, 486, 50, 473, 172],
    [510, 181, 523, 8, 554, -1, 527, 181],
    [563, 175, 570, 103, 591, 92, 579, 175],
    [594, 179, 617, 35, 638, 33, 614, 179],
    [615, 206, 633, 60, 670, 36, 654, 206],
    [666, 129, 673, 0, 701, 0, 701, 90, 678, 107],
  ];
  const low = [
    [5, 182, 56, 211, 63, 265, 36, 358],
    [38, 357, 59, 274, 95, 312, 98, 357],
    [0, 380, 120, 435, 134, 466, 0, 475],
    [584, 330, 599, 288, 649, 267, 641, 330],
    [641, 351, 658, 194, 678, 107, 701, 90, 701, 165, 669, 336],
    [555, 453, 603, 373, 701, 319, 701, 403, 687, 457],
  ];
  const tall = [
    [0, 48, 17, 0, 14, 173, 0, 173],
    [228, 172, 234, 139, 242, 134, 237, 172],
    [246, 172, 252, 118, 261, 112, 254, 172],
    [262, 172, 285, 61, 289, 61, 274, 172],
    [312, 172, 323, 30, 345, 11, 328, 172],
    [351, 172, 356, 114, 371, 104, 367, 172],
    [384, 172, 386, 87, 393, 67, 408, 54, 401, 172],
    [429, 172, 435, 0, 444, 0, 444, 172],
  ];
  const foot = [
    [0, 770, 51, 803, 66, 839, 0, 844],
    [366, 839, 395, 778, 444, 745, 444, 799, 433, 843],
  ];
  function panel(parent, points, w, h, i, mobile) {
    if (parent.matches('.top-optics') && (mobile ? i === 1 : [1, 3, 7].includes(i))) return;
    const xx = points.filter((_, j) => !(j % 2)),
      yy = points.filter((_, j) => j % 2),
      x = Math.min(...xx),
      y = Math.min(...yy),
      a = Math.max(...xx) - x,
      b = Math.max(...yy) - y;
    const poly = xx.map((v, j) => v - x + ',' + (yy[j] - y)).join(' ');
    const el = document.createElement('div');
    el.className = 'pane ' + (mobile ? 'small' : 'large');
    el.style.cssText =
      'left:' +
      (100 * x) / w +
      '%;top:' +
      (100 * y) / h +
      '%;width:' +
      (100 * a) / w +
      '%;height:' +
      (100 * b) / h +
      '%;--slant:' +
      (i % 3 == 0 ? 122 : 144) +
      'deg;--delay:-' +
      ((i * 3.71) % 13) +
      's';
    const path = xx.map((v, j) => (100 * (v - x)) / a + '% ' + (100 * (yy[j] - y)) / b + '%').join(',');
    const id =
      'edge' + parent.childElementCount + (mobile ? 'm' : 'w') + (parent.matches('.bed') ? 'b' : 't');
    el.innerHTML =
      '<div class="silver" style="clip-path:polygon(' +
      path +
      ')"></div><svg viewBox="0 0 ' +
      a +
      ' ' +
      b +
      '" preserveAspectRatio="none"><defs><linearGradient id="' +
      id +
      '" x2=".55" y2="1"><stop stop-color="#fff2cb"/><stop offset=".23" stop-color="#baf6ff" stop-opacity=".42"/><stop offset=".49" stop-color="#aff4ff" stop-opacity=".05"/><stop offset=".72" stop-color="#ebffff" stop-opacity=".85"/><stop offset="1" stop-color="#95caff" stop-opacity=".06"/></linearGradient></defs><polygon points="' +
      poly +
      '" fill="none" stroke="url(#' +
      id +
      ')" stroke-width="1.15" vector-effect="non-scaling-stroke"/></svg>';

    parent.append(el);
  }
  for (const [array, layer, mobile] of [
    [wide, '.top-optics', false],
    [low, '.bed', false],
    [tall, '.top-optics', true],
    [foot, '.bed', true],
  ]) {
    const parent = stage.querySelector(layer);
    array.forEach((points, i) => panel(parent, points, mobile ? 444 : 701, mobile ? 888 : 561, i, mobile));
  }
  let current,
    frame = 0,
    px,
    py;
  function reset() {
    if (!current) return;
    current.classList.remove('lit');
    for (const k of ['--dx', '--dy', '--back']) current.style.removeProperty(k);
    current = null;
  }
  function draw() {
    frame = 0;
    if (!current) return;
    const r = current.getBoundingClientRect(),
      x = px - r.left,
      y = py - r.top;
    if (x < 0 || y < 0 || x > r.width || y > r.height) return reset();
    const style = current.style;
    style.setProperty(
      '--echo',
      Math.max(0, Math.min(1, (r.height - y - 9) / 35, y / 16, (r.width - x) / 50, x / 50)) * 0.74,
    );
    style.setProperty('--cx', x + 'px');
    style.setProperty('--cy', y + 'px');
    if (!reduce.matches) {
      style.setProperty('--dx', (x / r.width - 0.5) * 13 + 'px');
      style.setProperty('--dy', (y / r.height - 0.5) * 6 - 4 + 'px');
      style.setProperty('--back', (0.5 - x / r.width) * 26 + 'px');
    }
    current.classList.add('lit');
  }
  function point(e) {
    const el = e.target.closest('.mem-card');
    if (current !== el) reset();
    if (!el) return;
    current = el;
    px = e.clientX;
    py = e.clientY;
    if (!frame) frame = requestAnimationFrame(draw);
  }
  document.addEventListener('pointermove', point, { passive: true });
  document.addEventListener('pointerdown', point, { passive: true });
  document.addEventListener('pointerup', (e) => {
    if (e.pointerType !== 'mouse') reset();
  });
  document.addEventListener('pointercancel', reset);
  document.documentElement.addEventListener('pointerleave', reset);
  window.addEventListener('scroll', reset, { passive: true });
  window.addEventListener('blur', reset);
})();

function shadeReadingArea(){
  document.documentElement.style.setProperty('--shade',Math.min(1,Math.max(0,scrollY/(innerWidth<760?164:260))))
}
addEventListener('scroll',shadeReadingArea,{passive:true})
shadeReadingArea()
