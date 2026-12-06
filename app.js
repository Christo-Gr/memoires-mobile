(() => {
  'use strict';
  const memories = Array.isArray(window.MEMORIES) ? window.MEMORIES.slice() : [];
  window.MEMORY_GALLERY_DESTROY?.();
  const carousel = document.getElementById('memory-carousel');
  const yearNode = document.getElementById('memory-year');
  const positionNode = document.getElementById('memory-position');
  const totalNode = document.getElementById('memory-total');
  const captionNode = document.getElementById('memory-caption');
  const announcement = document.getElementById('memory-announcement');
  const progress = document.getElementById('memory-progress');
  if (!carousel || !yearNode) return;
  const controller = new AbortController();
  const options = {signal:controller.signal};
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const cards = [], dots = [];
  let activeIndex = -1, frame = 0, announcementTimer = 0, drag = null, destroyed = false;
  let yearAnimation = null;
  const two = number => String(number).padStart(2,'0');
  const yearLabel = item => /^\d{4}$/.test(String(item?.year ?? '')) ? String(item.year) : 'Sans date';
  const clamp = (value, minimum, maximum) => Math.max(minimum,Math.min(maximum,value));
  totalNode.textContent = two(memories.length);
  carousel.replaceChildren();
  carousel.setAttribute('tabindex',memories.length ? '0' : '-1');
  carousel.classList.remove('is-dragging');
  progress.replaceChildren();

  memories.forEach((item,index) => {
    const card = document.createElement('article');
    card.className = 'memory-card';
    card.setAttribute('role','group');
    card.setAttribute('aria-roledescription','photo');
    card.setAttribute('aria-label',`${index+1} sur ${memories.length}, ${yearLabel(item)}`);
    card.dataset.index = String(index);
    const photo = document.createElement('img');
    photo.className = 'memory-photo';
    photo.src = item.src;
    photo.alt = item.alt || `Souvenir de ${yearLabel(item)}`;
    photo.draggable = false;
    photo.decoding = 'async';
    photo.loading = 'eager';
    if(index === 0) photo.fetchPriority = 'high';
    photo.addEventListener('error',() => {
      if(destroyed) return;
      card.classList.add('is-error');
      const message = document.createElement('p');
      message.textContent = 'Cette photo n’a pas pu être affichée.';
      card.replaceChildren(message);
    },options);
    card.append(photo);
    carousel.append(card);
    cards.push(card);
    const dot = document.createElement('span');
    progress.append(dot);
    dots.push(dot);
  });

  function setActive(index) {
    if(index === activeIndex || !memories[index]) return;
    const direction = index > activeIndex ? 1 : -1;
    activeIndex = index;
    const label = yearLabel(memories[index]);
    if(yearNode.textContent !== label) {
      yearAnimation?.cancel();
      yearNode.textContent = label;
      yearNode.classList.toggle('is-undated',label === 'Sans date');
      if(!reduceMotion.matches && yearNode.animate) {
        yearAnimation = yearNode.animate([
          {opacity:0,transform:`translateY(${direction*14}px)`},
          {opacity:1,transform:'translateY(0)'}
        ],{duration:280,easing:'cubic-bezier(.2,.7,.2,1)'});
      }
    }
    positionNode.textContent = two(index+1);
    const caption = memories[index].dateLabel;
    captionNode.textContent = caption && String(caption) !== label ? String(caption) : '';
    cards.forEach((card,i) => card.setAttribute('aria-current',i === index ? 'true' : 'false'));
    dots.forEach((dot,i) => dot.classList.toggle('is-active',i === index));
    clearTimeout(announcementTimer);
    announcementTimer = setTimeout(() => {
      if(!destroyed) announcement.textContent = `Photo ${index+1} sur ${memories.length}, ${label}`;
    },180);
  }

  function update() {
    frame = 0;
    if(destroyed || !cards.length) return;
    let nearest = 0, minimum = Infinity;
    cards.forEach((card,index) => {
      // offsetLeft describes layout, unaffected by the gentle perspective transform.
      const distance = (card.offsetLeft + card.offsetWidth/2 - carousel.scrollLeft - carousel.clientWidth/2);
      const offset = clamp(distance / (card.offsetWidth + 16),-1,1);
      card.style.setProperty('--offset',reduceMotion.matches ? '0' : String(offset));
      card.style.setProperty('--distance',String(Math.abs(offset)));
      if(Math.abs(distance) < minimum) {minimum = Math.abs(distance);nearest = index;}
    });
    setActive(nearest);
  }

  function scheduleUpdate() {
    if(!frame && !destroyed) frame = requestAnimationFrame(update);
  }

  function goTo(index, smooth=true) {
    if(!cards.length) return;
    const target = cards[clamp(index,0,cards.length-1)];
    const left = target.offsetLeft + target.offsetWidth/2 - carousel.clientWidth/2;
    carousel.scrollTo({left,behavior:smooth && !reduceMotion.matches ? 'smooth' : 'auto'});
    scheduleUpdate();
  }

  carousel.addEventListener('scroll',scheduleUpdate,{...options,passive:true});
  carousel.addEventListener('keydown',event => {
    if(event.altKey || event.ctrlKey || event.metaKey) return;
    const targets = {ArrowLeft:activeIndex-1,ArrowRight:activeIndex+1,Home:0,End:cards.length-1};
    if(!(event.key in targets)) return;
    event.preventDefault();
    goTo(targets[event.key]);
  },options);

  // Touch keeps native scrolling and momentum; mouse users may drag the same rail.
  carousel.addEventListener('pointerdown',event => {
    if(event.pointerType !== 'mouse' || event.button !== 0 || !cards.length) return;
    drag = {id:event.pointerId,x:event.clientX,start:carousel.scrollLeft,moved:false};
    carousel.setPointerCapture(event.pointerId);
  },options);
  carousel.addEventListener('pointermove',event => {
    if(!drag || drag.id !== event.pointerId) return;
    const delta = event.clientX-drag.x;
    if(!drag.moved && Math.abs(delta) < 5) return;
    drag.moved = true;
    carousel.classList.add('is-dragging');
    carousel.scrollLeft = drag.start-delta;
    event.preventDefault();
  },options);
  function endDrag(event) {
    if(!drag || drag.id !== event.pointerId) return;
    const previous = drag;
    drag = null;
    carousel.classList.remove('is-dragging');
    if(carousel.hasPointerCapture(event.pointerId)) carousel.releasePointerCapture(event.pointerId);
    if(previous.moved) {update();goTo(activeIndex);}
  }
  carousel.addEventListener('pointerup',endDrag,options);
  carousel.addEventListener('pointercancel',endDrag,options);
  carousel.addEventListener('lostpointercapture',endDrag,options);
  const resize = new ResizeObserver(() => {if(!drag) goTo(Math.max(0,activeIndex),false);});
  resize.observe(carousel);
  reduceMotion.addEventListener('change',scheduleUpdate,options);

  if(!memories.length) {
    carousel.setAttribute('tabindex','-1');
    captionNode.textContent = 'Aucun souvenir à afficher.';
    positionNode.textContent = '00';
  } else {
    setActive(0);
    requestAnimationFrame(() => goTo(0,false));
  }
  window.MEMORY_GALLERY_DESTROY = () => {
    destroyed = true;
    controller.abort();
    carousel.classList.remove('is-dragging');
    if(drag && carousel.hasPointerCapture(drag.id)) carousel.releasePointerCapture(drag.id);
    drag = null;
    resize.disconnect();
    yearAnimation?.cancel();
    cancelAnimationFrame(frame);
    clearTimeout(announcementTimer);
    cards.forEach(card => card.querySelector('img')?.removeAttribute('src'));
    memories.length = 0;
    cards.length = 0;
    dots.length = 0;
    window.MEMORIES = undefined;
    window.MEMORY_GALLERY_DESTROY = undefined;
  };
})();
