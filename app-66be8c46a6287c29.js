(() => {
  'use strict';
  if(document.currentScript !== window.MEMORY_APP_SCRIPT) return;
  // A delayed script download may finish after the gallery has been locked.
  if(!Array.isArray(window.MEMORIES) || !window.MEMORY_MEDIA) return;
  const memories = Array.isArray(window.MEMORIES) ? window.MEMORIES.slice() : [];
  const media = window.MEMORY_MEDIA;
  window.MEMORY_GALLERY_DESTROY?.();
  window.MEMORIES = memories;
  const carousel = document.getElementById('memory-carousel');
  const yearNode = document.getElementById('memory-year');
  const yearSlider = document.getElementById('memory-years');
  const positionNode = document.getElementById('memory-position');
  const totalNode = document.getElementById('memory-total');
  const captionNode = document.getElementById('memory-caption');
  const announcement = document.getElementById('memory-announcement');
  const progress = document.getElementById('memory-progress');
  if (!carousel || !yearNode) return;
  const controller = new AbortController();
  const options = {signal:controller.signal};
  const yearController = new AbortController();
  const yearOptions = {signal:yearController.signal};
  const yearGestureController = new AbortController();
  const yearGestureOptions = {signal:yearGestureController.signal,passive:true};
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const cards = new Map();
  const radius = 2;
  let activeIndex = -1, frame = 0, announcementTimer = 0, seekTimer = 0, drag = null, destroyed = false;
  let yearAnimation = null, step = 0, sidePad = 0;
  const two = number => String(number).padStart(2,'0');
  const yearLabel = item => /^\d{4}$/.test(String(item?.year ?? '')) ? String(item.year) : 'Sans date';
  const clamp = (value, minimum, maximum) => Math.max(minimum,Math.min(maximum,value));
  const kindLabel = item => item.kind === 'video' ? 'Vidéo' : 'Photo';
  const firstByYear = new Map();
  memories.forEach((item,index) => {
    const label = yearLabel(item);
    if(!firstByYear.has(label)) firstByYear.set(label,index);
  });
  const years = [...firstByYear.keys()].sort((a,b) => (a === 'Sans date' ? Infinity : Number(a))-(b === 'Sans date' ? Infinity : Number(b)));
  const yearButtons = [];
  let selectedYear = -1, yearStep = 80, yearSettleTimer = 0;
  let yearArmed = false, yearPointerDown = false, yearMoved = false, yearStartLeft = 0;
  let yearTouchActive = false;
  let suppressYearClickUntil = 0;
  const yearTrack = document.createElement('div');
  yearTrack.className = 'year-track';
  if(yearSlider) {
    yearSlider.replaceChildren(yearTrack);
    yearSlider.hidden = !years.length;
    years.forEach((label,index) => {
      const button = document.createElement('button');
      button.className = 'year-button';
      button.type = 'button';
      button.textContent = label;
      button.dataset.yearIndex = String(index);
      button.setAttribute('aria-label',label === 'Sans date' ? 'Afficher les souvenirs sans date' : `Afficher les souvenirs de ${label}`);
      button.setAttribute('aria-pressed','false');
      button.setAttribute('tabindex','-1');
      yearTrack.append(button);
      yearButtons.push(button);
    });
  }
  totalNode.textContent = two(memories.length);
  carousel.replaceChildren();
  carousel.setAttribute('tabindex',memories.length ? '0' : '-1');
  carousel.classList.remove('is-dragging');
  carousel.classList.remove('is-seeking');
  progress.replaceChildren();
  const track = document.createElement('div');
  track.className = 'memory-rail';
  const measure = document.createElement('div');
  measure.className = 'memory-measure';
  measure.setAttribute('aria-hidden','true');
  carousel.append(track,measure);
  const progressFill = document.createElement('span');
  progressFill.className = 'progress-fill';
  progress.append(progressFill);

  function resetYearGesture() {
    clearTimeout(yearSettleTimer);
    yearArmed = false;
    yearPointerDown = false;
    yearMoved = false;
  }

  function centerYear(index) {
    if(yearSlider && index >= 0) yearSlider.scrollTo({left:index*yearStep,behavior:'auto'});
  }

  function syncYear(label) {
    const index = years.indexOf(label);
    if(index === selectedYear || index < 0) return;
    selectedYear = index;
    yearButtons.forEach((button,i) => {
      button.setAttribute('aria-pressed',i === index ? 'true' : 'false');
      button.setAttribute('tabindex',i === index ? '0' : '-1');
    });
    // A photo scroll may update the marker, but cannot interrupt a year swipe.
    if(!yearArmed || !(yearMoved || yearPointerDown || yearTouchActive)) {
      resetYearGesture();
      centerYear(index);
    }
  }

  function chooseYear(index,focus=false) {
    if(destroyed || !years.length) return;
    const target = clamp(index,0,years.length-1);
    resetYearGesture();
    goTo(firstByYear.get(years[target]),false);
    centerYear(target);
    if(focus) yearButtons[target]?.focus({preventScroll:true});
  }

  function finishYearGesture() {
    if(destroyed || yearPointerDown || yearTouchActive) return;
    const armed = yearArmed;
    const moved = yearArmed && yearMoved;
    const target = clamp(Math.round(yearSlider.scrollLeft/yearStep),0,years.length-1);
    resetYearGesture();
    if(!moved) {
      if(armed) centerYear(selectedYear);
      return;
    }
    suppressYearClickUntil = Date.now()+250;
    // A swipe that settles back on the current year keeps the current photo.
    if(target !== selectedYear) chooseYear(target);
    else centerYear(target);
  }

  function scheduleYearFinish() {
    clearTimeout(yearSettleTimer);
    yearSettleTimer = setTimeout(finishYearGesture,180);
  }

  function startYearGesture(pointer) {
    if(!yearArmed || pointer) {
      yearStartLeft = yearSlider.scrollLeft;
      yearMoved = false;
    }
    yearArmed = true;
    yearPointerDown = pointer;
    clearTimeout(yearSettleTimer);
    if(!pointer) scheduleYearFinish();
  }

  function measureYears() {
    if(!yearSlider || !years.length) return;
    const style = getComputedStyle(yearSlider);
    const width = parseFloat(style.getPropertyValue('--year-button-width')) || 72;
    yearStep = width+(parseFloat(style.getPropertyValue('--year-button-gap')) || 8);
    const inset = Math.max(0,(yearSlider.clientWidth-width)/2);
    yearTrack.style.width = `${yearSlider.clientWidth+(years.length-1)*yearStep}px`;
    yearButtons.forEach((button,index) => {button.style.left = `${inset+index*yearStep}px`;});
    resetYearGesture();
    centerYear(Math.max(0,selectedYear));
  }

  if(yearSlider) {
    yearSlider.addEventListener('pointerdown',() => startYearGesture(true),yearGestureOptions);
    const endYearPointer = () => {yearPointerDown = false;scheduleYearFinish();};
    yearSlider.addEventListener('pointerup',endYearPointer,yearGestureOptions);
    yearSlider.addEventListener('pointercancel',endYearPointer,yearGestureOptions);
    // Native touch scrolling cancels the Pointer Event before the finger lifts.
    yearSlider.addEventListener('touchstart',() => {yearTouchActive = true;startYearGesture(true);},yearGestureOptions);
    const endYearTouch = event => {
      yearTouchActive = Boolean(event.touches?.length);
      if(!yearTouchActive) {yearPointerDown = false;scheduleYearFinish();}
    };
    yearSlider.addEventListener('touchend',endYearTouch,yearGestureOptions);
    yearSlider.addEventListener('touchcancel',endYearTouch,yearGestureOptions);
    yearSlider.addEventListener('wheel',() => startYearGesture(false),{...yearOptions,passive:true});
    yearSlider.addEventListener('scroll',() => {
      if(!yearArmed) return;
      if(Math.abs(yearSlider.scrollLeft-yearStartLeft)>4) yearMoved = true;
      scheduleYearFinish();
    },{...yearOptions,passive:true});
    yearSlider.addEventListener('scrollend',finishYearGesture,yearOptions);
    yearSlider.addEventListener('click',event => {
      const button = event.target?.closest('button');
      if(!button || button.dataset.yearIndex === undefined || (Date.now()<suppressYearClickUntil && event.detail !== 0)) return;
      chooseYear(Number(button.dataset.yearIndex));
    },yearOptions);
    yearSlider.addEventListener('keydown',event => {
      if(event.altKey || event.ctrlKey || event.metaKey) return;
      const focused = Number(event.target?.closest('button')?.dataset.yearIndex ?? selectedYear);
      const targets = {ArrowLeft:focused-1,ArrowRight:focused+1,Home:0,End:years.length-1};
      if(!(event.key in targets)) return;
      event.preventDefault();
      chooseYear(targets[event.key],true);
    },yearOptions);
  }

  function releaseRole(entry,role) {
    const request = entry.requests.get(role);
    if(!request) return;
    request.alive = false;
    entry.requests.delete(role);
    media?.release(entry.index,role);
  }

  function loadRole(entry,role,apply) {
    if(entry.requests.has(role) || destroyed) return;
    const request = {alive:true};
    entry.requests.set(role,request);
    // Start synchronously so release also covers an in-flight request.
    let pending;
    try {pending = media.load(entry.index,role);} catch(error) {pending = Promise.reject(error);}
    Promise.resolve(pending).then(url => {
      if(destroyed || !request.alive || entry.requests.get(role) !== request) return;
      if(role === 'media') clearError(entry);
      apply(url);
    }).catch(() => {
      if(destroyed || !request.alive || entry.requests.get(role) !== request) return;
      if(role === 'media') showError(entry);
    });
  }

  function showError(entry) {
    if(destroyed || cards.get(entry.index) !== entry) return;
    entry.card.classList.add('is-error');
    if(entry.error) return;
    entry.error = document.createElement('p');
    entry.error.className = 'media-error';
    entry.error.textContent = `Cette ${entry.item.kind === 'video' ? 'vidéo' : 'photo'} n’a pas pu être affichée.`;
    entry.card.append(entry.error);
  }

  function clearError(entry) {
    entry.error?.remove();
    entry.error = null;
    entry.card.classList.remove('is-error');
  }

  function loadPhoto(entry) {
    clearError(entry);
    loadRole(entry,'media',url => {entry.preview.src = url;});
  }

  function stopVideo(entry) {
    if(entry.video) {
      entry.videoController.abort();
      entry.video.pause();
      entry.video.removeAttribute('src');
      entry.video.removeAttribute('poster');
      entry.video.load();
      entry.video.remove();
      entry.video = null;
    }
    releaseRole(entry,'media');
    if(entry.preview) entry.preview.hidden = false;
    if(entry.badge) entry.badge.hidden = false;
  }

  function startVideo(entry) {
    if(entry.video) return;
    clearError(entry);
    entry.videoController = new AbortController();
    const video = document.createElement('video');
    video.className = 'memory-video';
    video.controls = true;
    video.playsInline = true;
    video.preload = 'metadata';
    video.setAttribute('playsinline','');
    video.setAttribute('aria-label',entry.item.alt || `Vidéo de ${yearLabel(entry.item)}`);
    if(entry.posterURL) video.poster = entry.posterURL;
    video.addEventListener('error',() => {
      if(entry.video === video && video.getAttribute('src')) showError(entry);
    },{signal:entry.videoController.signal});
    entry.video = video;
    entry.card.append(video);
    if(entry.preview) entry.preview.hidden = true;
    if(entry.badge) entry.badge.hidden = true;
    loadRole(entry,'media',url => {
      if(entry.video === video && activeIndex === entry.index) video.src = url;
    });
  }

  function createCard(index) {
    const item = memories[index];
    const card = document.createElement('article');
    card.className = 'memory-card';
    card.setAttribute('role','group');
    card.setAttribute('aria-roledescription',item.kind === 'video' ? 'vidéo' : 'photo');
    card.setAttribute('aria-label',`${index+1} sur ${memories.length}, ${yearLabel(item)}`);
    card.dataset.index = String(index);
    card.style.left = `${sidePad + index*step}px`;
    const entry = {index,item,card,requests:new Map(),controller:new AbortController(),preview:null,video:null,posterURL:null,error:null};
    cards.set(index,entry);
    track.append(card);
    if(item.kind === 'video') {
      card.classList.add('is-video');
      const badge = document.createElement('span');
      badge.className = 'video-badge';
      badge.textContent = '▶ Vidéo';
      badge.setAttribute('aria-hidden','true');
      entry.badge = badge;
      card.append(badge);
      if(item.hasPoster) {
        const poster = document.createElement('img');
        poster.className = 'memory-photo';
        poster.alt = item.alt || `Vidéo de ${yearLabel(item)}`;
        poster.draggable = false;
        poster.decoding = 'async';
        entry.preview = poster;
        card.append(poster);
        loadRole(entry,'poster',url => {
          entry.posterURL = url;
          poster.src = url;
          if(entry.video) entry.video.poster = url;
        });
      }
    } else {
      const photo = document.createElement('img');
      photo.className = 'memory-photo';
      photo.alt = item.alt || `Souvenir de ${yearLabel(item)}`;
      photo.draggable = false;
      photo.decoding = 'async';
      photo.loading = 'eager';
      if(index === activeIndex) photo.fetchPriority = 'high';
      photo.addEventListener('error',() => showError(entry),{signal:entry.controller.signal});
      entry.preview = photo;
      card.append(photo);
      loadPhoto(entry);
    }
    return entry;
  }

  function removeCard(entry) {
    entry.controller.abort();
    if(entry.item.kind === 'video') stopVideo(entry);
    entry.preview?.removeAttribute('src');
    for(const role of [...entry.requests.keys()]) releaseRole(entry,role);
    entry.posterURL = null;
    entry.card.remove();
    cards.delete(entry.index);
  }

  function reconcile(index) {
    const first = Math.max(0,index-radius), last = Math.min(memories.length-1,index+radius);
    for(const entry of [...cards.values()]) {
      if(entry.index < first || entry.index > last) removeCard(entry);
      else if(entry.item.kind === 'video' && entry.index !== index) stopVideo(entry);
    }
    // Request the visible memory first, then its immediate neighbours.
    for(const offset of [0,-1,1,-2,2]) {
      const i = index+offset;
      if(i < first || i > last) continue;
      const entry = cards.get(i) || createCard(i);
      entry.card.setAttribute('aria-current',i === index ? 'true' : 'false');
      entry.card.setAttribute('aria-hidden',i === index ? 'false' : 'true');
      if(entry.item.kind === 'video' && i === index) startVideo(entry);
      else if(i === index && entry.error) {
        entry.preview.removeAttribute('src');
        releaseRole(entry,'media');
        loadPhoto(entry);
      }
    }
  }

  function setActive(index) {
    if(index === activeIndex || !memories[index]) return;
    const direction = index > activeIndex ? 1 : -1;
    activeIndex = index;
    reconcile(index);
    const label = yearLabel(memories[index]);
    syncYear(label);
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
    progressFill.style.transform = `scaleX(${(index+1)/memories.length})`;
    clearTimeout(announcementTimer);
    announcementTimer = setTimeout(() => {
      if(!destroyed) announcement.textContent = `${kindLabel(memories[index])} ${index+1} sur ${memories.length}, ${label}`;
    },180);
  }

  function update() {
    if(destroyed || !memories.length || !step) return;
    setActive(clamp(Math.round(carousel.scrollLeft/step),0,memories.length-1));
    for(const entry of cards.values()) {
      entry.card.style.left = `${sidePad + entry.index*step}px`;
      const offset = clamp((entry.index*step-carousel.scrollLeft)/step,-1,1);
      entry.card.style.setProperty('--offset',reduceMotion.matches ? '0' : String(offset));
      entry.card.style.setProperty('--distance',reduceMotion.matches ? '0' : String(Math.abs(offset)));
    }
  }

  function scheduleUpdate() {
    if(!frame && !destroyed) frame = requestAnimationFrame(() => {frame = 0;update();});
  }

  function goTo(index,smooth=true) {
    if(!memories.length || destroyed) return;
    const target = clamp(index,0,memories.length-1);
    const animate = smooth && !reduceMotion.matches && Math.abs(target-activeIndex) <= radius;
    // Far keyboard jumps need a destination outside the current virtual window.
    // Temporarily suspend snapping until the destination cards have been mounted.
    carousel.classList.add('is-seeking');
    carousel.scrollTo({left:target*step,behavior:animate ? 'smooth' : 'auto'});
    if(animate) scheduleSeekEnd();
    else finishSeek();
    scheduleUpdate();
  }

  function finishSeek() {
    clearTimeout(seekTimer);
    if(destroyed) return;
    update();
    carousel.classList.remove('is-seeking');
  }

  function scheduleSeekEnd() {
    clearTimeout(seekTimer);
    seekTimer = setTimeout(finishSeek,180);
  }

  function measureLayout() {
    if(destroyed) return;
    const cardSize = measure.getBoundingClientRect().width;
    const gap = parseFloat(getComputedStyle(carousel).getPropertyValue('--card-gap')) || 16;
    step = cardSize+gap;
    sidePad = Math.max(0,(carousel.clientWidth-cardSize)/2);
    track.style.width = `${carousel.clientWidth+Math.max(0,memories.length-1)*step}px`;
    if(!drag) goTo(Math.max(0,activeIndex),false);
    update();
    measureYears();
  }

  carousel.addEventListener('scroll',() => {
    scheduleUpdate();
    if(carousel.classList.contains('is-seeking')) scheduleSeekEnd();
  },{...options,passive:true});
  carousel.addEventListener('keydown',event => {
    if(event.altKey || event.ctrlKey || event.metaKey || event.target?.closest('video')) return;
    const targets = {ArrowLeft:activeIndex-1,ArrowRight:activeIndex+1,Home:0,End:memories.length-1};
    if(!(event.key in targets)) return;
    event.preventDefault();
    goTo(targets[event.key]);
  },options);

  // Touch keeps native scrolling and momentum; mouse users may drag the same rail.
  carousel.addEventListener('pointerdown',event => {
    if(event.pointerType !== 'mouse' || event.button !== 0 || !memories.length || event.target?.closest('video,button,a,input')) return;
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
    scheduleUpdate();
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
  const resize = new ResizeObserver(measureLayout);
  resize.observe(carousel);
  reduceMotion.addEventListener('change',scheduleUpdate,options);

  if(!memories.length) {
    captionNode.textContent = 'Aucun souvenir à afficher.';
    positionNode.textContent = '00';
    yearNode.textContent = '—';
    progressFill.style.transform = 'scaleX(0)';
  }
  measureLayout();

  window.MEMORY_GALLERY_DESTROY = () => {
    if(destroyed) return;
    destroyed = true;
    controller.abort();
    yearController.abort();
    yearGestureController.abort();
    yearTouchActive = false;
    resetYearGesture();
    carousel.classList.remove('is-dragging');
    carousel.classList.remove('is-seeking');
    if(drag && carousel.hasPointerCapture(drag.id)) carousel.releasePointerCapture(drag.id);
    drag = null;
    resize.disconnect();
    yearAnimation?.cancel();
    cancelAnimationFrame(frame);
    clearTimeout(announcementTimer);
    clearTimeout(seekTimer);
    for(const entry of [...cards.values()]) removeCard(entry);
    carousel.replaceChildren();
    yearSlider?.replaceChildren();
    yearButtons.length = 0;
    years.length = 0;
    firstByYear.clear();
    memories.length = 0;
    announcement.textContent = '';
    window.MEMORIES = undefined;
    window.MEMORY_GALLERY_DESTROY = undefined;
  };
})();
