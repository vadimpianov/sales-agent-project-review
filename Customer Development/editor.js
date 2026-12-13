// Правка markdown прямо на странице: двойной клик → редактирование → коммит в GitHub.
// Подключение: <script src="../editor.js"></script> после marked.min.js, затем mdEditor({ path, root }).
(function () {
  const REPO = 'vadimpianov/sales-agent-project-review';
  const KEY = 'gh-token';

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
    let md = '';
    let parts = null;
    let open = false;

    const style = document.createElement('style');
    style.textContent = `
      .mdbar { position:fixed; top:10px; right:12px; font-size:13px; color:var(--muted); background:var(--bg); border:1px solid var(--line); border-radius:8px; padding:4px 10px; z-index:2; }
      .mdbar button { font:inherit; color:var(--accent); background:none; border:0; cursor:pointer; padding:0 0 0 8px; }
      .mdedit textarea { width:100%; box-sizing:border-box; font:15px/1.5 ui-monospace,Menlo,monospace; color:var(--fg); background:#0f0619; border:1px solid var(--accent); border-radius:6px; padding:8px; resize:vertical; }
      .mdedit button { font:inherit; font-size:14px; margin:4px 8px 4px 0; padding:4px 14px; border-radius:6px; border:1px solid var(--line); background:var(--bg); color:var(--fg); cursor:pointer; }`;
    document.head.append(style);

    const bar = document.createElement('div');
    bar.className = 'mdbar';
    document.body.append(bar);

    function status(text) {
      bar.textContent = text || 'Двойной клик по тексту — правка';
      if (!localStorage.getItem(KEY)) return;
      const out = document.createElement('button');
      out.textContent = 'забыть ключ';
      out.onclick = () => { localStorage.removeItem(KEY); status('Ключ удалён из браузера'); };
      bar.append(out);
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
      open = false;
    }

    async function load() {
      const token = localStorage.getItem(KEY);
      if (token) {
        try {
          md = unix(fromB64((await api(path, token)).content));
          return render();
        } catch (e) {
          status('Ключ не подошёл: ' + e.message);
        }
      }
      const r = await fetch('../' + encodeURIComponent(path.split('/').pop()), { cache: 'no-cache' });
      if (!r.ok) throw new Error(r.status);
      md = unix(await r.text());
      render();
    }

    function askToken() {
      const t = prompt('Чтобы сохранять, вставьте ключ GitHub (fine-grained token только для репозитория ' + REPO + ', право Contents: Read and write). Ключ останется в этом браузере.');
      if (t) localStorage.setItem(KEY, t.trim());
      return t && t.trim();
    }

    function edit(target, value, apply) {
      open = true;
      const box = document.createElement('div');
      box.className = 'mdedit';
      const area = document.createElement('textarea');
      area.value = value;
      area.rows = Math.max(3, value.split('\n').length + Math.floor(value.length / 80));
      const ok = document.createElement('button');
      ok.textContent = 'Сохранить (⌘↵)';
      const no = document.createElement('button');
      no.textContent = 'Отмена (Esc)';
      box.append(area, ok, no);
      const old = Array.from(target.childNodes);
      target.replaceChildren(box);
      area.focus();

      const cancel = () => { target.replaceChildren(...old); open = false; };
      const commit = async () => {
        if (area.value === value) return cancel();
        const token = localStorage.getItem(KEY) || askToken();
        if (!token) return;
        const after = apply(area.value);
        ok.disabled = true;
        status('Сохраняю…');
        try {
          await save(path, token, md, after);
          md = after;
          render();
          status('Сохранено');
        } catch (e) {
          ok.disabled = false;
          if (e.status === 401 || e.status === 403) localStorage.removeItem(KEY);
          status(e.status === 409
            ? 'Файл изменился в другом месте. Скопируйте свой текст и обновите страницу.'
            : 'Не сохранено: ' + e.message);
        }
      };
      ok.onclick = commit;
      no.onclick = cancel;
      area.onkeydown = e => {
        if (e.key === 'Escape') cancel();
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) commit();
      };
    }

    root.addEventListener('dblclick', e => {
      if (open) return;
      const div = e.target.closest('[data-i]');
      if (!div) return;
      const b = parts.blocks[div.dataset.i];
      const raw = md.slice(b.start, b.end);
      const cell = e.target.closest('td, th');
      getSelection().removeAllRanges();
      if (b.token.type === 'table') {
        if (!cell) return;
        const row = cell.parentElement.parentElement.tagName === 'THEAD' ? 0 : cell.parentElement.sectionRowIndex + 1;
        const col = cell.cellIndex;
        edit(cell, getCell(raw, row, col), v => splice(md, b, setCell(raw, row, col, v)));
      } else {
        edit(div, raw.trimEnd(), v => splice(md, b, setBlock(raw, v)));
      }
    });

    status();
    load().catch(e => { root.textContent = 'Не удалось загрузить: ' + e.message; });
  };

  window.mdEditor.parts = { split, getCell, setCell, setBlock, splice, toB64, fromB64, save };
})();
