// Правка markdown прямо на странице: двойной клик → редактирование, клик мимо → сохранение (коммит в GitHub).
// Подключение: <script src="../editor.js"></script> после marked.min.js, затем mdEditor({ path, root }).
(function () {
  const REPO = 'vadimpianov/sales-agent-project-review';
  const KEY = 'gh-token';

  // Где после правки [start, end) с изменением длины delta окажется место, бывшее по смещению pos.
  const shift = (pos, edited, delta) => (pos >= edited.end ? pos + delta : pos);

  // Блоки верхнего уровня; склейка raw всех блоков равна исходному тексту.
  function split(md) {
    const tokens = marked.lexer(md, { gfm: true });
    let pos = 0;
    const blocks = [];
    for (const t of tokens) {
      const at = md.indexOf(t.raw, pos);
      if (at < 0) continue;
      blocks.push({ token: t, start: at, end: at + t.raw.length });
      pos = at + t.raw.length;
    }
    return { blocks, links: tokens.links };
  }

  const CELL = /(?<!\\)\|/;
  // row: 0 — шапка, 1.. — строки таблицы (в markdown между ними строка-разделитель).
  const lineOf = row => (row === 0 ? 0 : row + 1);

  function getCell(raw, row, col) {
    return raw.split('\n')[lineOf(row)].split(CELL)[col + 1].trim().replace(/\\\|/g, '|');
  }

  function setCell(raw, row, col, value) {
    const lines = raw.split('\n');
    const cells = lines[lineOf(row)].split(CELL);
    cells[col + 1] = ' ' + value.trim().replace(/\s*\n\s*/g, ' ').replace(/\|/g, '\\|') + ' ';
    lines[lineOf(row)] = cells.join('|');
    return lines.join('\n');
  }

  const setBlock = (raw, value) => value.replace(/\s+$/, '') + raw.match(/\s*$/)[0];
  const splice = (md, b, raw) => md.slice(0, b.start) + raw + md.slice(b.end);

  const unix = s => s.replace(/\r\n/g, '\n');
  const toB64 = s => btoa(Array.from(new TextEncoder().encode(s), c => String.fromCharCode(c)).join(''));
  const fromB64 = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, '')), c => c.charCodeAt(0)));

  async function api(path, token, options = {}) {
    const url = `https://api.github.com/repos/${REPO}/contents/${path.split('/').map(encodeURIComponent).join('/')}`;
    const r = await fetch(url, {
      ...options,
      cache: 'no-store',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' },
    });
    if (!r.ok) throw Object.assign(new Error('GitHub ответил ' + r.status), { status: r.status });
    return r.json();
  }

  async function save(path, token, before, after) {
    const file = await api(path, token);
    if (unix(fromB64(file.content)) !== before) throw Object.assign(new Error('Файл изменился'), { status: 409 });
    await api(path, token, {
      method: 'PUT',
      body: JSON.stringify({ message: 'Правка на странице: ' + path.split('/').pop(), content: toB64(after), sha: file.sha }),
    });
  }

  window.mdEditor = function ({ path, root }) {
    let md = '';        // то, что показано на странице
    let saved = '';     // то, что лежит в репозитории
    let parts = null;
    let current = null; // открытое поле
    let saving = false;
    let timer = 0;

    const style = document.createElement('style');
    style.textContent = `
      .mdstatus { position:fixed; bottom:12px; right:12px; max-width:360px; font-size:13px; color:var(--muted); background:var(--bg); border:1px solid var(--line); border-radius:8px; padding:4px 10px; z-index:2; }
      .mdstatus:empty { display:none; }
      .mdarea { display:block; width:100%; min-width:180px; box-sizing:border-box; overflow:hidden; resize:none; font:15px/1.5 ui-monospace,Menlo,monospace; color:var(--fg); background:#0f0619; border:1px solid var(--accent); border-radius:6px; padding:8px; }`;
    document.head.append(style);

    const bar = document.createElement('div');
    bar.className = 'mdstatus';
    document.body.append(bar);

    function status(text, hide) {
      clearTimeout(timer);
      bar.textContent = text;
      if (hide) timer = setTimeout(() => { bar.textContent = ''; }, 2500);
    }

    function render() {
      parts = split(md);
      root.textContent = '';
      parts.blocks.forEach((b, i) => {
        if (b.token.type === 'space') return;
        const div = document.createElement('div');
        div.dataset.i = i;
        div.innerHTML = marked.parser(Object.assign([b.token], { links: parts.links }), { gfm: true });
        root.append(div);
      });
    }

    async function load() {
      const token = localStorage.getItem(KEY);
      if (token) {
        try {
          md = saved = unix(fromB64((await api(path, token)).content));
          return render();
        } catch (e) {
          if (e.status === 401) localStorage.removeItem(KEY);
          status('Ключ не подошёл: ' + e.message);
        }
      }
      const r = await fetch('../' + encodeURIComponent(path.split('/').pop()), { cache: 'no-cache' });
      if (!r.ok) throw new Error(r.status);
      md = saved = unix(await r.text());
      render();
    }

    function askToken() {
      const t = prompt('Чтобы сохранить, вставьте ключ GitHub (fine-grained token только для репозитория ' + REPO + ', право Contents: Read and write). Ключ останется в этом браузере.');
      if (t) localStorage.setItem(KEY, t.trim());
      return t && t.trim();
    }

    // Отправляет накопленные правки по очереди: печатать дальше можно, не дожидаясь ответа.
    async function flush() {
      if (saving || md === saved) return;
      const token = localStorage.getItem(KEY) || askToken();
      if (!token) return status('Не сохранено: нужен ключ GitHub');
      saving = true;
      status('Сохраняю…');
      try {
        while (md !== saved) {
          const next = md;
          await save(path, token, saved, next);
          saved = next;
        }
        status('Сохранено', true);
      } catch (e) {
        if (e.status === 401 || e.status === 403) localStorage.removeItem(KEY);
        status(e.status === 409
          ? 'Не сохранено: файл изменился в другом месте. Скопируйте свой текст и обновите страницу.'
          : 'Не сохранено: ' + e.message);
      }
      saving = false;
    }

    // Что редактируется под курсором: блок целиком или ячейка таблицы.
    function targetAt(el) {
      const div = el.closest && el.closest('#' + root.id + ' [data-i]');
      if (!div) return null;
      const i = Number(div.dataset.i);
      if (parts.blocks[i].token.type !== 'table') return { start: parts.blocks[i].start };
      const cell = el.closest('td, th');
      if (!cell) return null;
      const row = cell.parentElement.parentElement.tagName === 'THEAD' ? 0 : cell.parentElement.sectionRowIndex + 1;
      return { start: parts.blocks[i].start, row, col: cell.cellIndex };
    }

    function open(target) {
      const i = parts.blocks.findIndex(b => b.token.type !== 'space' && target.start >= b.start && target.start < b.end);
      if (i < 0) return;
      const b = parts.blocks[i];
      const raw = md.slice(b.start, b.end);
      const isCell = target.row !== undefined && b.token.type === 'table';
      let el = root.querySelector('[data-i="' + i + '"]');
      if (isCell) el = el.querySelector('table').rows[target.row]?.cells[target.col];
      if (!el) return;

      const value = isCell ? getCell(raw, target.row, target.col) : raw.trimEnd();
      const area = document.createElement('textarea');
      area.className = 'mdarea';
      area.value = area.defaultValue = value;
      const old = Array.from(el.childNodes);
      el.replaceChildren(area);
      const grow = () => { area.style.height = 'auto'; area.style.height = area.scrollHeight + 2 + 'px'; };
      grow();
      area.oninput = grow;
      area.focus({ preventScroll: true });

      current = {
        area,
        block: b,
        cancel() { current = null; el.replaceChildren(...old); },
        // Закрывает поле и возвращает, на сколько изменилась длина текста.
        commit() {
          if (area.value === value) { this.cancel(); return 0; }
          current = null;
          const next = splice(md, b, isCell ? setCell(raw, target.row, target.col, area.value) : setBlock(raw, area.value));
          const delta = next.length - md.length;
          md = next;
          render();
          flush();
          return delta;
        },
      };
      area.onblur = () => {
        // переключение на другое окно — не клик мимо: поле остаётся открытым
        if (current?.area === area && document.activeElement !== area) current.commit();
      };
      area.onkeydown = e => {
        if (e.key === 'Escape') current?.cancel();
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) current?.commit();
      };
    }

    root.addEventListener('dblclick', e => {
      if (current) return;
      const target = targetAt(e.target);
      if (!target) return;
      getSelection().removeAllRanges();
      open(target);
    });

    // Пока открыто поле, один клик по другому месту сохраняет его и открывает новое.
    document.addEventListener('mousedown', e => {
      if (!current || e.target === current.area) return;
      const target = targetAt(e.target);
      const edited = current.block;
      e.preventDefault();
      const delta = current.commit();
      if (target) open({ ...target, start: shift(target.start, edited, delta) });
    });

    window.addEventListener('beforeunload', e => {
      if (md !== saved || (current && current.area.value !== current.area.defaultValue)) e.preventDefault();
    });

    load().catch(e => { root.textContent = 'Не удалось загрузить: ' + e.message; });
  };

  window.mdEditor.parts = { split, shift, getCell, setCell, setBlock, splice, toB64, fromB64, save };
})();
