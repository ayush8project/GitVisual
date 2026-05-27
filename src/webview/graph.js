// @ts-check
/*
 * GitVisual commit-graph renderer.
 *
 * Runs inside the webview. Receives a flat, date-ordered commit list from the
 * extension host, computes a lane layout (one column per concurrent branch),
 * and draws the graph as SVG next to an aligned, clickable list of commit rows.
 */
(function () {
  const vscode = acquireVsCodeApi();

  // --- Layout constants -----------------------------------------------------
  const ROW_H = 28; // height of one commit row
  const COL_W = 18; // horizontal distance between lanes
  const X0 = 16; // left padding before the first lane
  const NODE_R = 6.5; // commit node radius (GitLens-sized)
  const PALETTE = [
    '#4e9bff', '#3fb950', '#d29922', '#db61a2', '#a371f7',
    '#f78166', '#39c5cf', '#e3b341', '#8ddb8c', '#ff7b72',
  ];

  /** @type {any[]} */
  let commits = [];
  /** @type {string|undefined} */
  let selectedHash;
  /** @type {Map<string, SVGCircleElement>} */
  const nodeByHash = new Map();

  const svg = /** @type {SVGSVGElement} */ (document.getElementById('graph-svg'));
  const rowsEl = /** @type {HTMLElement} */ (document.getElementById('rows'));
  const graphPane = /** @type {HTMLElement} */ (document.getElementById('graph-pane'));
  const detailsEl = /** @type {HTMLElement} */ (document.getElementById('details'));
  const detailsEmptyEl = /** @type {HTMLElement} */ (document.getElementById('details-empty'));
  const searchEl = /** @type {HTMLInputElement} */ (document.getElementById('search'));
  const repoNameEl = /** @type {HTMLElement} */ (document.getElementById('repo-name'));
  const countEl = /** @type {HTMLElement} */ (document.getElementById('count'));

  const NS = 'http://www.w3.org/2000/svg';

  // --- Lane layout ----------------------------------------------------------

  function firstFree(lanes) {
    for (let i = 0; i < lanes.length; i++) {
      if (lanes[i] == null) {
        return i;
      }
    }
    return lanes.length;
  }

  /**
   * Assigns each commit a column and records, per row, the lane occupancy
   * before/after the commit plus which columns its parents live in. This is
   * enough to draw every edge as at-most-one-row-tall segments (no overlaps).
   */
  function computeLayout(list) {
    const lanes = []; // hash expected next, per column
    const laneColors = []; // color index, per column
    let nextColor = 0;
    const rows = [];
    let maxCols = 1;

    for (let r = 0; r < list.length; r++) {
      const c = list[r];
      const before = lanes.slice();
      const beforeColors = laneColors.slice();

      let cc = lanes.indexOf(c.hash);
      if (cc === -1) {
        cc = firstFree(lanes);
        lanes[cc] = c.hash;
        laneColors[cc] = nextColor++ % PALETTE.length;
      }
      const color = laneColors[cc];

      // Converge: free any other lanes that were waiting for this commit.
      for (let col = 0; col < lanes.length; col++) {
        if (col !== cc && lanes[col] === c.hash) {
          lanes[col] = null;
        }
      }

      const parentCols = [];
      const parents = c.parents || [];
      if (parents.length === 0) {
        lanes[cc] = null;
      } else {
        lanes[cc] = parents[0]; // first parent stays in this lane / color
        parentCols.push(cc);
        for (let p = 1; p < parents.length; p++) {
          const ph = parents[p];
          let pcol = lanes.indexOf(ph);
          if (pcol === -1) {
            pcol = firstFree(lanes);
            lanes[pcol] = ph;
            laneColors[pcol] = nextColor++ % PALETTE.length;
          }
          parentCols.push(pcol);
        }
      }

      const after = lanes.slice();
      const afterColors = laneColors.slice();
      maxCols = Math.max(maxCols, before.length, after.length);
      rows.push({ commit: c, col: cc, color, before, beforeColors, after, afterColors, parentCols });
    }
    return { rows, maxCols };
  }

  // --- SVG drawing ----------------------------------------------------------

  function laneX(col) {
    return X0 + col * COL_W;
  }

  function makeLine(x1, y1, x2, y2, color) {
    const el = document.createElementNS(NS, 'path');
    if (x1 === x2) {
      el.setAttribute('d', `M ${x1} ${y1} L ${x2} ${y2}`);
    } else {
      // Rounded "S" curve that stays vertical near each row boundary and
      // sweeps across the middle, matching GitLens' lane styling.
      const mid = (y1 + y2) / 2;
      const k = (y2 - y1) * 0.18;
      el.setAttribute(
        'd',
        `M ${x1} ${y1} C ${x1} ${y1 + k}, ${x1} ${mid}, ${(x1 + x2) / 2} ${mid} ` +
          `C ${x2} ${mid}, ${x2} ${y2 - k}, ${x2} ${y2}`,
      );
    }
    el.setAttribute('stroke', PALETTE[color % PALETTE.length]);
    el.setAttribute('fill', 'none');
    el.setAttribute('stroke-width', '2');
    el.setAttribute('stroke-linecap', 'round');
    el.setAttribute('stroke-linejoin', 'round');
    return el;
  }

  function render() {
    svg.innerHTML = '';
    rowsEl.innerHTML = '';
    nodeByHash.clear();

    const { rows, maxCols } = computeLayout(commits);
    const graphWidth = X0 + maxCols * COL_W + 8;
    const height = rows.length * ROW_H;

    svg.setAttribute('width', String(graphWidth));
    svg.setAttribute('height', String(height));
    rowsEl.style.marginLeft = `${graphWidth}px`;

    const frag = document.createDocumentFragment();
    const nodeFrag = document.createDocumentFragment();

    for (let r = 0; r < rows.length; r++) {
      const row = rows[r];
      const y0 = r * ROW_H;
      const yc = y0 + ROW_H / 2;
      const y1 = y0 + ROW_H;
      const ccx = laneX(row.col);
      const parentSet = new Set(row.parentCols);

      // Top half: incoming lanes -> node center.
      for (let col = 0; col < row.before.length; col++) {
        if (row.before[col] == null) {
          continue;
        }
        const x = laneX(col);
        if (row.before[col] === row.commit.hash) {
          frag.appendChild(makeLine(x, y0, ccx, yc, row.beforeColors[col]));
        } else {
          frag.appendChild(makeLine(x, y0, x, yc, row.beforeColors[col]));
        }
      }

      // Bottom half: node center -> outgoing lanes.
      for (let col = 0; col < row.after.length; col++) {
        if (row.after[col] == null) {
          continue;
        }
        const x = laneX(col);
        const passes =
          row.before[col] != null && row.before[col] === row.after[col];
        if (col === row.col) {
          frag.appendChild(makeLine(ccx, yc, x, y1, row.afterColors[col]));
        } else {
          if (passes) {
            frag.appendChild(makeLine(x, yc, x, y1, row.afterColors[col]));
          }
          if (parentSet.has(col)) {
            frag.appendChild(makeLine(ccx, yc, x, y1, row.afterColors[col]));
          }
        }
      }

      // Commit node. Stroke is applied via the `.node` CSS rule because SVG
      // presentation attributes do not resolve CSS var() values.
      const isMerge = row.commit.parents.length > 1;
      const isHead = (row.commit.refs || []).some((ref) => ref.isHead);
      const nodeColor = PALETTE[row.color % PALETTE.length];

      // The current (HEAD) commit gets a hollow ring; merges a larger dot.
      const circle = document.createElementNS(NS, 'circle');
      let cls = 'node';
      if (isMerge) cls += ' merge';
      if (isHead) cls += ' head';
      circle.setAttribute('class', cls);
      circle.setAttribute('cx', String(ccx));
      circle.setAttribute('cy', String(yc));
      circle.setAttribute('r', String(isHead ? NODE_R + 1 : isMerge ? NODE_R + 0.5 : NODE_R));
      circle.setAttribute('fill', nodeColor);
      circle.style.setProperty('--node-color', nodeColor);
      if (row.commit.hash === selectedHash) {
        circle.classList.add('node-selected');
      }
      circle.addEventListener('click', () => selectCommit(row.commit.hash));
      nodeByHash.set(row.commit.hash, circle);
      nodeFrag.appendChild(circle);

      rowsEl.appendChild(buildRow(row.commit, r));
    }

    svg.appendChild(frag);
    svg.appendChild(nodeFrag);

    countEl.textContent = `${commits.length} commits`;
    applyFilter(searchEl.value);
  }

  function buildRow(commit, index) {
    const div = document.createElement('div');
    div.className = 'commit-row';
    div.dataset.hash = commit.hash;
    div.dataset.search = `${commit.subject} ${commit.authorName} ${commit.hash}`.toLowerCase();
    if (commit.hash === selectedHash) {
      div.classList.add('selected');
    }
    div.style.height = `${ROW_H}px`;

    const avatar = makeAvatar(commit.authorName, 'avatar');

    const refs = document.createElement('span');
    refs.className = 'refs';
    for (const ref of commit.refs || []) {
      const badge = document.createElement('span');
      badge.className = 'badge ' + ref.type + (ref.isHead ? ' head' : '');
      const ico = document.createElement('span');
      ico.className = 'badge-ico';
      ico.textContent = badgeIcon(ref);
      badge.appendChild(ico);
      badge.appendChild(document.createTextNode(ref.name));
      refs.appendChild(badge);
    }

    const subject = document.createElement('span');
    subject.className = 'subject';
    subject.textContent = commit.subject;

    const author = document.createElement('span');
    author.className = 'author';
    author.textContent = commit.authorName;

    const date = document.createElement('span');
    date.className = 'date';
    date.textContent = relativeTime(commit.authorDate);
    date.title = new Date(commit.authorDate).toLocaleString();

    const hash = document.createElement('span');
    hash.className = 'hash';
    hash.textContent = commit.shortHash;

    div.appendChild(avatar);
    div.appendChild(refs);
    div.appendChild(subject);
    if (commit.additions || commit.deletions) {
      const stat = diffStat(commit.additions || 0, commit.deletions || 0);
      stat.classList.add('row-stat');
      div.appendChild(stat);
    }
    div.appendChild(author);
    div.appendChild(date);
    div.appendChild(hash);

    div.addEventListener('click', () => selectCommit(commit.hash));
    div.addEventListener('mouseenter', () => nodeByHash.get(commit.hash)?.classList.add('node-hover'));
    div.addEventListener('mouseleave', () => nodeByHash.get(commit.hash)?.classList.remove('node-hover'));
    void index;
    return div;
  }

  function selectCommit(hash) {
    selectedHash = hash;
    for (const el of rowsEl.querySelectorAll('.commit-row')) {
      el.classList.toggle('selected', el.dataset.hash === hash);
    }
    for (const [h, circle] of nodeByHash) {
      circle.classList.toggle('node-selected', h === hash);
    }
    vscode.postMessage({ type: 'selectCommit', hash });
  }

  // --- Commit details -------------------------------------------------------

  function renderDetails(d) {
    detailsEmptyEl.hidden = true;
    detailsEl.hidden = false;
    detailsEl.innerHTML = '';

    // Header: avatar + subject.
    const header = document.createElement('div');
    header.className = 'details-header';
    header.appendChild(makeAvatar(d.authorName, 'avatar'));
    const title = document.createElement('h2');
    title.textContent = d.subject;
    header.appendChild(title);
    detailsEl.appendChild(header);

    // Metadata rows.
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.appendChild(metaRow('Commit', hashWithCopy(d.hash)));
    meta.appendChild(metaRow('Author', textValue(`${d.authorName} <${d.authorEmail}>`)));
    meta.appendChild(metaRow('Date', textValue(new Date(d.authorDate).toLocaleString())));
    if (d.parents.length) {
      const wrap = document.createElement('span');
      wrap.className = 'value';
      d.parents.forEach((p, i) => {
        if (i) wrap.appendChild(document.createTextNode(' '));
        const code = document.createElement('code');
        code.textContent = p.slice(0, 7);
        wrap.appendChild(code);
      });
      meta.appendChild(metaRow(d.parents.length > 1 ? 'Parents' : 'Parent', wrap));
    }
    detailsEl.appendChild(meta);

    if (d.body) {
      const body = document.createElement('pre');
      body.className = 'body';
      body.textContent = d.body;
      detailsEl.appendChild(body);
    }

    const totalAdd = d.files.reduce((n, f) => n + (f.additions || 0), 0);
    const totalDel = d.files.reduce((n, f) => n + (f.deletions || 0), 0);

    const filesTitle = document.createElement('h3');
    filesTitle.className = 'files-title';
    const titleText = document.createElement('span');
    titleText.textContent = `Changed files · ${d.files.length}`;
    filesTitle.appendChild(titleText);
    filesTitle.appendChild(diffStat(totalAdd, totalDel));
    detailsEl.appendChild(filesTitle);

    const fileList = document.createElement('ul');
    fileList.className = 'files';
    for (const f of d.files) {
      const li = document.createElement('li');
      li.className = 'file status-' + (f.status[0] || '');
      const code = document.createElement('span');
      code.className = 'fstatus';
      code.textContent = f.status[0] || '?';
      code.title = f.status;

      const name = document.createElement('span');
      name.className = 'fname';
      const slash = f.path.lastIndexOf('/');
      if (slash >= 0) {
        const dir = document.createElement('span');
        dir.className = 'fdir';
        dir.textContent = f.path.slice(0, slash + 1);
        name.appendChild(dir);
      }
      name.appendChild(document.createTextNode(slash >= 0 ? f.path.slice(slash + 1) : f.path));
      name.title = f.path;

      li.appendChild(code);
      li.appendChild(name);
      if (f.additions != null || f.deletions != null) {
        li.appendChild(diffStat(f.additions || 0, f.deletions || 0));
      }
      li.addEventListener('click', () =>
        vscode.postMessage({ type: 'openFile', hash: d.hash, path: f.path }),
      );
      fileList.appendChild(li);
    }
    detailsEl.appendChild(fileList);
  }

  /**
   * Builds a two-column `+adds  −dels` element. Both cells are always present
   * (a zero side renders empty) so additions stay under additions and
   * deletions under deletions across rows. Tabular figures keep digits aligned.
   */
  function diffStat(additions, deletions) {
    const wrap = document.createElement('span');
    wrap.className = 'diffstat';
    const a = document.createElement('span');
    a.className = 'adds';
    a.textContent = additions ? `+${additions}` : '';
    const d = document.createElement('span');
    d.className = 'dels';
    d.textContent = deletions ? `−${deletions}` : '';
    wrap.appendChild(a);
    wrap.appendChild(d);
    return wrap;
  }

  function metaRow(label, valueEl) {
    const row = document.createElement('div');
    row.className = 'meta-row';
    const l = document.createElement('span');
    l.className = 'label';
    l.textContent = label;
    row.appendChild(l);
    row.appendChild(valueEl);
    return row;
  }

  function textValue(text) {
    const span = document.createElement('span');
    span.className = 'value';
    span.textContent = text;
    return span;
  }

  function hashWithCopy(hash) {
    const wrap = document.createElement('span');
    wrap.className = 'value';
    const code = document.createElement('code');
    code.className = 'hash-code';
    code.textContent = hash.slice(0, 10);
    code.title = hash;
    const btn = document.createElement('button');
    btn.className = 'copy-btn';
    btn.title = 'Copy full hash';
    btn.innerHTML =
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3">' +
      '<rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/>' +
      '<path d="M3.5 10.5h-1a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h7a1 1 0 0 1 1 1v1"/></svg>';
    btn.addEventListener('click', () => vscode.postMessage({ type: 'copy', text: hash }));
    wrap.appendChild(code);
    wrap.appendChild(btn);
    return wrap;
  }

  // --- Filtering ------------------------------------------------------------

  function applyFilter(query) {
    const q = (query || '').trim().toLowerCase();
    for (const el of rowsEl.querySelectorAll('.commit-row')) {
      const match = !q || (el.dataset.search || '').includes(q);
      el.classList.toggle('dimmed', !match);
    }
  }

  searchEl.addEventListener('input', () => applyFilter(searchEl.value));

  // --- Utilities ------------------------------------------------------------

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  // Deterministic avatar palette (HSL) so the same author always gets the
  // same colour without needing a network gravatar fetch.
  const AVATAR_COLORS = [
    '#4e9bff', '#3fb950', '#d29922', '#db61a2', '#a371f7',
    '#f78166', '#39c5cf', '#e3b341', '#ec6a5e', '#2dba9c',
  ];

  function hashString(s) {
    let h = 0;
    for (let i = 0; i < s.length; i++) {
      h = (h * 31 + s.charCodeAt(i)) | 0;
    }
    return Math.abs(h);
  }

  /** Builds a circular initials avatar element for an author name. */
  function makeAvatar(name, className) {
    const el = document.createElement('span');
    el.className = className;
    const parts = String(name || '?').trim().split(/\s+/);
    const initials =
      parts.length > 1
        ? (parts[0][0] || '') + (parts[parts.length - 1][0] || '')
        : (parts[0] || '?').slice(0, 2);
    el.textContent = initials;
    el.style.background = AVATAR_COLORS[hashString(name || '') % AVATAR_COLORS.length];
    el.title = name || '';
    return el;
  }

  function badgeIcon(ref) {
    if (ref.isHead) return '◉';
    if (ref.type === 'tag') return '⌖';
    if (ref.type === 'remoteBranch') return '⇡';
    return '⎇';
  }

  function relativeTime(ms) {
    const sec = Math.round((Date.now() - ms) / 1000);
    const steps = [
      [60, 'sec'], [60, 'min'], [24, 'hour'], [7, 'day'],
      [4.345, 'week'], [12, 'month'], [Infinity, 'year'],
    ];
    let v = sec;
    let unit = 'sec';
    for (const [size, label] of steps) {
      if (v < size) { unit = label; break; }
      v = v / size;
      unit = label;
    }
    const n = Math.floor(v);
    if (unit === 'sec' && n < 10) return 'just now';
    return `${n} ${unit}${n === 1 ? '' : 's'} ago`;
  }

  // --- Host messaging -------------------------------------------------------

  window.addEventListener('message', (event) => {
    const msg = event.data;
    switch (msg.type) {
      case 'data':
        commits = msg.commits || [];
        repoNameEl.textContent = msg.repoName ? `📁 ${msg.repoName}` : '';
        if (msg.theme && msg.theme !== 'auto') {
          document.body.dataset.theme = msg.theme;
        }
        render();
        break;
      case 'commitDetails':
        renderDetails(msg.details);
        break;
      case 'error':
        rowsEl.innerHTML = `<div class="error">${escapeHtml(msg.message)}</div>`;
        svg.innerHTML = '';
        countEl.textContent = '';
        break;
      default:
        break;
    }
  });

  // Persist scroll position across hide/show via VS Code webview state.
  graphPane.addEventListener('scroll', () => {
    vscode.setState({ scrollTop: graphPane.scrollTop });
  });
  const prev = vscode.getState();
  if (prev && typeof prev.scrollTop === 'number') {
    requestAnimationFrame(() => (graphPane.scrollTop = prev.scrollTop));
  }

  vscode.postMessage({ type: 'ready' });
})();
