// The hall drifts slightly against the pointer and sinks slower than the page.
import { calm } from './gallery-tile';

export function mountScene(scene: HTMLElement) {
  let targetX = 0;
  let targetY = 0;
  let x = 0;
  let y = 0;
  let last = 0;
  let frame = 0;
  function tick(time: number) {
    const step = Math.min(1,Math.min(.05,(time-last)/1000)*3);
    last = time;
    x += (targetX-x)*step;
    y += (targetY-y)*step;
    scene.style.setProperty('--px',(-x*16).toFixed(2)+'px');
    scene.style.setProperty('--py',(-y*9+Math.min(scrollY,900)*.14).toFixed(2)+'px');
    // Rest once the water has settled.
    frame = Math.abs(targetX-x)+Math.abs(targetY-y) > .002 ? requestAnimationFrame(tick) : 0;
  }
  function wake() {
    if (frame || calm.matches) return;
    last = performance.now();
    frame = requestAnimationFrame(tick);
  }
  if (matchMedia('(hover: hover)').matches) addEventListener('pointermove',e=>{
    targetX = e.clientX/innerWidth-.5;
    targetY = e.clientY/innerHeight-.5;
    wake();
  },{passive:true});
  addEventListener('scroll',wake,{passive:true});
}
