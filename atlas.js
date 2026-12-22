(() => {
  const svgNS = 'http://www.w3.org/2000/svg';
  const world = {width: 860, height: 565};
  const project = (lon, lat) => [(lon - 15.55) * 112, (48.97 - lat) * 164];
  const types = {
    birth: 'Születés, keresztelés', marriage: 'Házasság', residence: 'Lakóhely',
    work: 'Munkavégzés', death: 'Halálozás', study: 'Iskola'
  };
  const intersect = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
  function element(parent, name, contents = '', attrs = {}) {
    const node = parent.namespaceURI === svgNS
      ? document.createElementNS(svgNS, name) : document.createElement(name);
    node.textContent = contents;
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    parent.append(node);
    return node;
  }
  function sector(index, total, radius) {
    const point = step => {
      const angle = 2 * Math.PI * step / total - Math.PI / 2;
      return [Math.cos(angle) * radius, Math.sin(angle) * radius];
    };
    return `M0 0 L${point(index).join(' ')} A${radius} ${radius} 0 0 1 ${point(index + 1).join(' ')} Z`;
  }

  window.createFamilyAtlas = (root, {people, branches, branchOf, openPerson, revealSource}) => {
    const {places, cities, relatives, events} = window.familyAtlasData;
    const {countries, rivers, lake} = window.familyAtlasGeometry;
    const get = id => root.querySelector('#atlas-' + id);
    const svg = get('map');
    const stage = get('stage');
    const legend = get('legend');
    const detail = get('detail');
    const tooltip = get('tooltip');
    const sourceLinks = new Map([...document.querySelectorAll('.source-list li[id]')].map(item => [
      item.id, {id: item.id, title: item.querySelector('a').textContent}
    ]));
    const visibleBranches = new Set(branches.map(branch => branch.id));
    const lookupPerson = id => relatives[id] || {...people[id], branch: branchOf(id)?.id};
    const byName = (a,b) => a.name.localeCompare(b.name, 'hu');
    const camera = {x: world.width / 2, y: world.height / 2, zoom: 1};
    const pointers = new Map();
    let visiblePlaces = [];
    let selectedPlace;
    let width, height, suppressTapUntil = 0, scheduled;
    const defs = element(svg, 'defs');
    for (const {id} of branches) {
      const gradient = element(defs, 'radialGradient', '', {id: 'atlas-wash-' + id});
      for (const [offset, opacity] of [['0%', .27], ['55%', .13], ['100%', 0]]) {
        element(gradient, 'stop', '', {offset, 'stop-color': 'var(--' + id + ')', 'stop-opacity': opacity});
      }
    }
    const base = element(svg, 'g', '', {'aria-hidden': 'true', 'pointer-events': 'none'});
    for (const [country, d] of countries) {
      element(base, 'path', '', {d, class: country === 'Hungary' ? 'atlas-hungary' : 'atlas-country'});
    }
    for (const d of rivers) element(base, 'path', '', {d, class: 'atlas-river'});
    element(base, 'path', '', {d: lake, class: 'atlas-lake'});
    const wash = element(svg, 'g', '', {'aria-hidden': 'true', 'pointer-events': 'none'});
    const guides = element(svg, 'g', '', {'aria-hidden': 'true', 'pointer-events': 'none'});
    const leaders = element(svg, 'g', '', {'aria-hidden': 'true', 'pointer-events': 'none'});
    const pins = element(svg, 'g');

    const personFilter = get('person');
    const typeFilter = get('type');
    const from = get('from');
    const to = get('to');
    const eventPeople = [...new Set(events.flatMap(event => event[3]))];
    eventPeople.map(id => ({...lookupPerson(id), id})).sort(byName).forEach(({id,name}) => {
      element(personFilter, 'option', name, {value: id});
    });
    for (const [id,label] of Object.entries(types)) element(typeFilter, 'option', label, {value: id});
    for (const {id,label} of branches) {
      const button = element(legend, 'button', '', {type: 'button', 'aria-pressed': 'true', class: 'atlas-branch'});
      element(button, 'span', '', {class: 'atlas-swatch', style: '--atlas-branch:var(--' + id + ')', 'aria-hidden': 'true'});
      element(button, 'span', label);
      button.addEventListener('click', () => {
        if (visibleBranches.has(id)) visibleBranches.delete(id);
        else visibleBranches.add(id);
        button.setAttribute('aria-pressed', visibleBranches.has(id));
        applyFilters();
      });
    }
    for (const control of [personFilter, typeFilter, from, to]) control.addEventListener('input', applyFilters);
    get('clear').addEventListener('click', () => {
      for (const control of [personFilter, typeFilter, from, to]) control.value = '';
      for (const {id} of branches) visibleBranches.add(id);
      for (const button of legend.querySelectorAll('button')) button.setAttribute('aria-pressed', 'true');
      applyFilters();
    });

    function applyFilters() {
      const results = new Map();
      const start = from.valueAsNumber || -Infinity;
      const end = to.valueAsNumber || Infinity;
      const hasPeriod = Boolean(from.value || to.value);
      for (const [id,type,year,ids,description,sources,uncertainty] of events) {
        if (typeFilter.value && type !== typeFilter.value) continue;
        if (hasPeriod && ![year].flat().some(value => Number.isInteger(value) && value >= start && value <= end)) continue;
        const eligible = ids.filter(value => visibleBranches.has(lookupPerson(value).branch));
        if (!eligible.length || (personFilter.value && !eligible.some(value => String(value) === personFilter.value))) continue;
        if (!results.has(id)) results.set(id, {id, label: places[id][0], events: [], people: new Set(), branches: new Set(), uncertain: true});
        const entry = results.get(id);
        entry.events.push({type, year, description, sources, uncertainty});
        eligible.forEach(value => {
          entry.people.add(value);
          entry.branches.add(lookupPerson(value).branch);
        });
        entry.uncertain &&= Boolean(uncertainty);
      }
      visiblePlaces = [...results.values()];
      get('status').textContent = start > end
        ? 'A kezdőév legyen korábbi vagy azonos a záróévvel.'
        : visiblePlaces.length ? `${visiblePlaces.length} település` : 'Ezekkel a szűrőkkel nincs találat.';
      if (!results.has(selectedPlace)) selectedPlace = undefined;
      renderDetails();
      queueDraw();
    }

    function sourceAnchor(parent, id, label) {
      const link = element(parent, 'a', label || sourceLinks.get(id).title, {href: '#' + id});
      link.addEventListener('click', () => revealSource(id));
    }
    function renderDetails() {
      const place = visiblePlaces.find(entry => entry.id === selectedPlace);
      detail.replaceChildren();
      detail.hidden = !place;
      if (!place) return;
      const summary = element(detail, 'div', '', {class: 'atlas-summary'});
      element(summary, 'h3', place.label, {id: 'atlas-detail-heading', tabindex: '-1'});
      if (place.uncertain) element(summary, 'p', 'Feltételezett hely vagy kapcsolat', {class: 'atlas-uncertainty'});
      const badges = element(summary, 'div', '', {class: 'atlas-badges'});
      for (const {id,label} of branches.filter(branch => place.branches.has(branch.id))) {
        element(badges, 'span', label, {style: '--atlas-branch:var(--' + id + ')'});
      }
      element(summary, 'h4', 'Kapcsolódó személyek');
      const list = element(summary, 'ul', '', {class: 'atlas-people'});
      for (const {id, name, born, died, source} of [...place.people].map(id => ({...lookupPerson(id), id})).sort(byName)) {
        const row = element(list, 'li');
        if (source) sourceAnchor(row, source, name);
        else {
          const link = element(row, 'a', name, {href: '#szemely'});
          link.addEventListener('click', event => { event.preventDefault(); openPerson(id); });
        }
        if (born || died) element(row, 'span', ' · ' + (born || '?') + ' – ' + (died || '?'));
      }
      const chronology = element(detail, 'div');
      element(chronology, 'h4', 'Események és források');
      const timeline = element(chronology, 'ol', '', {class: 'atlas-events'});
      const dated = ({year}) => [year].flat()[0] || Infinity;
      for (const {year,type,description,sources,uncertainty} of [...place.events].sort((a,b) => dated(a) - dated(b))) {
        const item = element(timeline, 'li');
        const date = Array.isArray(year) ? year.map(value => value + '?').join(' vagy ') : (year ?? 'Év ismeretlen');
        element(item, 'strong', date + ' · ' + types[type]);
        element(item, 'p', description);
        if (uncertainty) element(item, 'p', uncertainty, {class: 'atlas-uncertainty'});
        for (const source of sources) {
          const link = element(item, 'div', '', {class: 'atlas-source'});
          sourceAnchor(link, source);
        }
      }
      const sourceIds = new Set(place.events.flatMap(event => event.sources));
      const imageSource = [...sourceIds].map(id => {
        const item = document.getElementById(id);
        return [...item.querySelectorAll('a[href]')].find(link =>
          link.hostname.endsWith('.mnl.gov.hu') && link.pathname.endsWith('.jpg'));
      }).find(Boolean);
      if (imageSource) {
        const figure = element(detail, 'figure', '', {class: 'atlas-doc'});
        const imageLink = element(figure, 'a', '', {href: imageSource.href, target: '_blank', rel: 'noopener'});
        element(imageLink, 'img', '', {src: imageSource.href, alt: 'Történeti anyakönyvi lap', loading: 'lazy', decoding: 'async'});
        element(figure, 'figcaption', 'Az eredeti lap képe · Magyar Nemzeti Levéltár');
      }
    }

    function scale() {
      return Math.min(width / world.width, height / world.height) * camera.zoom;
    }
    function toScreen(x, y) {
      return [(x - camera.x) * scale() + width / 2, (y - camera.y) * scale() + height / 2];
    }
    const canvas = document.createElement('canvas').getContext('2d');
    function draw() {
      scheduled = undefined;
      if (!width || !height) return;
      hideTooltip();
      const [x,y] = toScreen(0,0);
      base.setAttribute('transform', `translate(${x} ${y}) scale(${scale()})`);
      const active = document.activeElement?.closest('[data-atlas-place]')?.dataset.atlasPlace;
      pins.replaceChildren();
      wash.replaceChildren();
      guides.replaceChildren();
      leaders.replaceChildren();
      const plotted = visiblePlaces.map(place => ({...place, point: toScreen(...project(...places[place.id].slice(1)))}))
        .filter(({point:[x,y]}) => x > 0 && y > 0 && x < width && y < height);
      const boxes = plotted.map(({point:[x,y]}) => [x - 9, y - 9, x + 9, y + 9]);

      function label(parent, text, x, y, className, size, gap) {
        if (canvas) canvas.font = `${className === 'atlas-place-label' ? '600' : '400'} ${size}px Georgia`;
        const textWidth = Math.ceil(canvas?.measureText(text).width || text.length * size * .64) + 10;
        const xValues = [x + gap, x - gap - textWidth, x - textWidth / 2];
        const positions = [[xValues[0], y - size/2], [xValues[1], y - size/2],
          [xValues[2], y - gap - size], [xValues[2], y + gap],
          [xValues[0], y - gap - size], [xValues[1], y - gap - size],
          [xValues[0], y + gap], [xValues[1], y + gap]];
        if (className === 'atlas-place-label') {
          for (const offset of [26, 43, 62]) {
            for (const vertical of [-1, 1]) {
              const top = y + offset * vertical - size / 2;
              for (const left of [xValues[2], xValues[0], xValues[1]]) {
                positions.push([Math.min(width - textWidth - 5, Math.max(left, 5)), top, true]);
              }
            }
          }
        }
        for (const [left,top,leader] of positions) {
          const box = [left, top, left + textWidth, top + size + 3];
          if (left < 4 || top < 2 || box[2] > width - 4 || box[3] > height - 2 || boxes.some(other => intersect(other,box))) continue;
          boxes.push(box);
          if (leader) {
            const endX = Math.max(left + 3, Math.min(box[2] - 3, x));
            const endY = top < y ? box[3] : top;
            const length = Math.hypot(endX - x, endY - y);
            element(leaders, 'line', '', {
              x1: x + (endX - x) * 8 / length, y1: y + (endY - y) * 8 / length,
              x2: endX, y2: endY, class: 'atlas-leader'
            });
          }
          element(parent, 'text', text, {x: left + 4, y: top + size, class: className, 'font-size': size});
          return;
        }
      }

      plotted.sort((a,b) => Number(b.id === selectedPlace) - Number(a.id === selectedPlace));
      for (const place of plotted) {
        const [x,y] = place.point;
        const scopes = branches.filter(({id}) => place.branches.has(id));
        scopes.forEach(({id},index) => {
          element(wash, 'ellipse', '', {
            cx: x + (index - (scopes.length - 1) / 2) * 22, cy: y,
            rx: Math.min(93, 35 * Math.sqrt(camera.zoom)),
            ry: Math.min(62, 24 * Math.sqrt(camera.zoom)),
            fill: 'url(#atlas-wash-' + id + ')',
            transform: `rotate(${-23 + 31*index} ${x} ${y})`
          });
        });
        const pin = element(pins, 'g', '', {
          class: 'atlas-pin', role: 'button', tabindex: '0',
          'data-atlas-place': place.id,
          'aria-label': `${place.label}, ${place.people.size} kapcsolódó személy${place.uncertain ? ', feltételezett hely' : ''}`,
          'aria-pressed': place.id === selectedPlace, 'aria-controls': detail.id
        });
        const symbol = element(pin, 'g', '', {transform: `translate(${x} ${y})`});
        element(symbol, 'circle', '', {r: 12, fill: 'transparent'});
        element(symbol, 'circle', '', {r: 11, class: 'atlas-selected'});
        if (scopes.length === 1) {
          element(symbol, 'circle', '', {r: 6.5, fill: place.uncertain ? '#fff5e0' : `var(--${scopes[0].id})`});
        } else {
          scopes.forEach(({id},index) => {
            element(symbol, 'path', '', {d: sector(index, scopes.length, 6.5), fill: `var(--${id})`});
          });
        }
        element(symbol, 'circle', '', {
          r: 7, class: place.uncertain ? 'atlas-dashed' : 'atlas-outline',
          stroke: place.uncertain ? `var(--${scopes[0].id})` : '#fbf7eb'
        });
        label(pin, place.label, x, y, 'atlas-place-label', width < 430 ? 12 : 14, 12);
        pin.addEventListener('pointerenter', event => {
          if (event.pointerType === 'mouse') showTooltip(place);
        });
        pin.addEventListener('pointerleave', hideTooltip);
        pin.addEventListener('focus', () => showTooltip(place));
        pin.addEventListener('blur', hideTooltip);
        pin.addEventListener('click', () => {
          if (performance.now() >= suppressTapUntil) pick(place, false);
        });
        pin.addEventListener('keydown', event => {
          if (['Enter',' '].includes(event.key)) {
            event.preventDefault();
            pick(place, true);
          }
        });
        if (active === place.id) pin.focus({preventScroll: true});
      }
      for (const [name,lon,lat] of cities) {
        const [x,y] = toScreen(...project(lon,lat));
        if (x < 3 || y < 3 || x > width - 3 || y > height - 3) continue;
        if (boxes.some(box => intersect([x-3,y-3,x+3,y+3],box))) continue;
        element(guides, 'circle', '', {cx:x, cy:y, r:2.4, class:'atlas-city'});
        label(guides,name,x,y,'atlas-city-label',11,5);
      }
      for (const [name,lon,lat] of [['Duna',18.85,46.84], ['Tisza',20.14,46.57], ['Balaton',17.83,46.78]]) {
        const [x,y] = toScreen(...project(lon,lat));
        label(guides,name,x,y,'atlas-water-label',12,4);
      }
    }
    function queueDraw() {
      scheduled ??= requestAnimationFrame(draw);
    }
    function pick(place, withKeyboard) {
      selectedPlace = place.id;
      renderDetails();
      queueDraw();
      if (withKeyboard) get('detail-heading').focus();
    }
    function showTooltip(place) {
      tooltip.textContent = `${place.label} · ${place.people.size} kapcsolódó személy`;
      tooltip.style.left = Math.max(90, Math.min(width - 90, place.point[0])) + 'px';
      tooltip.style.top = Math.max(39, place.point[1] - 13) + 'px';
      tooltip.hidden = false;
    }
    function hideTooltip() { tooltip.hidden = true; }
    function constrain() {
      const horizontal = Math.min(world.width / 2, width / (2 * scale()));
      const vertical = Math.min(world.height / 2, height / (2 * scale()));
      camera.x = Math.min(world.width - horizontal, Math.max(horizontal, camera.x));
      camera.y = Math.min(world.height - vertical, Math.max(vertical, camera.y));
    }
    function zoom(factor, x = width / 2, y = height / 2) {
      const initial = scale();
      camera.zoom = Math.max(1, Math.min(8, camera.zoom * factor));
      camera.x += (x - width / 2) * (1 / initial - 1 / scale());
      camera.y += (y - height / 2) * (1 / initial - 1 / scale());
      constrain();
      queueDraw();
    }
    function reset() {
      Object.assign(camera, {x: world.width / 2, y: world.height / 2, zoom: 1});
      queueDraw();
    }
    function pan(dx,dy) {
      camera.x -= dx / scale();
      camera.y -= dy / scale();
      constrain();
      queueDraw();
    }
    function updateSize() {
      width = stage.clientWidth;
      height = stage.clientHeight;
      if (!width || !height) return;
      svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
      constrain();
      queueDraw();
    }
    get('plus').addEventListener('click', () => zoom(1.35));
    get('minus').addEventListener('click', () => zoom(1 / 1.35));
    get('reset').addEventListener('click', reset);
    svg.addEventListener('wheel', event => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const rect = svg.getBoundingClientRect();
      zoom(event.deltaY < 0 ? 1.18 : 1 / 1.18, event.clientX - rect.x, event.clientY - rect.y);
    }, {passive:false});
    svg.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      pointers.set(event.pointerId, {x:event.clientX, y:event.clientY});
      if (pointers.size > 1) suppressTapUntil = performance.now() + 350;
    });
    svg.addEventListener('pointermove', event => {
      const current = pointers.get(event.pointerId);
      if (!current) return;
      const dx = event.clientX - current.x;
      const dy = event.clientY - current.y;
      if (Math.hypot(dx,dy) < 3 && !svg.hasPointerCapture(event.pointerId)) return;
      const other = [...pointers].find(([id]) => id !== event.pointerId)?.[1];
      if (other) {
        const previous = Math.hypot(current.x - other.x,current.y - other.y);
        const next = Math.hypot(event.clientX - other.x,event.clientY - other.y);
        const rect = svg.getBoundingClientRect();
        if (previous > 0) zoom(next/previous,(event.clientX + other.x)/2 - rect.x,(event.clientY + other.y)/2 - rect.y);
        pan(dx/2,dy/2);
      } else {
        pan(dx,dy);
      }
      svg.setPointerCapture(event.pointerId);
      pointers.set(event.pointerId, {x:event.clientX,y:event.clientY});
      suppressTapUntil = performance.now() + 300;
    });
    for (const type of ['pointerup','pointercancel','lostpointercapture','pointerleave']) {
      svg.addEventListener(type, event => {
        if (type !== 'pointerleave' || !svg.hasPointerCapture(event.pointerId)) pointers.delete(event.pointerId);
      });
    }
    svg.addEventListener('keydown', event => {
      if (event.key === '+' || event.key === '=') zoom(1.35);
      else if (event.key === '-') zoom(1 / 1.35);
      else if (event.key === 'Home') reset();
      else if (event.key === 'ArrowLeft') pan(45,0);
      else if (event.key === 'ArrowRight') pan(-45,0);
      else if (event.key === 'ArrowUp') pan(0,45);
      else if (event.key === 'ArrowDown') pan(0,-45);
      else return;
      event.preventDefault();
    });
    root.hidden = false;
    updateSize();
    new ResizeObserver(updateSize).observe(stage);
    applyFilters();
  };
})();
