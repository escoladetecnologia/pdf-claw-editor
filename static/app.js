/**
 * PDF CLAW EDITOR - Edição de PDF estilo Adobe
 * Engine: PDF.js (leitura e renderização) + pdf-lib (gravação) + backend Rust (arquivos)
 *
 * Modelo de dados
 *  - pageCache: geometria extraída do PDF original, por página (textos, imagens e
 *    links já existentes). Coordenadas em pontos PDF, origem no canto inferior esquerdo.
 *  - edits: Map<chave, alteração>. Guarda somente o que o usuário mudou:
 *      kind 'text'     -> texto editado, movido, redimensionado, apagado ou com link
 *      kind 'image'    -> imagem apagada
 *      kind 'existing' -> link que já existia no PDF e foi removido/trocado
 *      kind 'link'     -> área de link criada pelo usuário
 *    origin 'pdf' (veio do PDF) ou 'user' (criado agora).
 *    orig: retângulo original (para cobrir o conteúdo antigo ao salvar).
 */

const BASE_RATIO = 0.22;   // distância da parte inferior da caixa até a linha de base (× tamanho da fonte)
const MIN_BOX_PT = 6;      // tamanho mínimo de uma caixa, em pontos
const FONT_CSS = {
  Helvetica: 'Arial, Helvetica, sans-serif',
  TimesRoman: '"Times New Roman", Times, serif',
  Courier: '"Courier New", Courier, monospace'
};

if (window.pdfjsLib) {
  window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
}

/* ---------- utilidades ---------- */

// Garante um esquema na URL (ex.: "site.com" vira "https://site.com")
function normalizeUrl(raw) {
  const url = (raw || '').trim();
  if (!url) return null;
  return /^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}`;
}

function hexToRgb(hex, rgb) {
  const ok = /^#?[0-9a-f]{6}$/i.test(hex || '');
  const n = ok ? parseInt(hex.replace('#', ''), 16) : 0;
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

// Troca caracteres que a fonte padrão (WinAnsi) não codifica
function safeLine(font, text) {
  try {
    font.widthOfTextAtSize(text, 10);
    return text;
  } catch {
    return text.replace(/[^\x20-\x7E\u00A0-\u00FF\u2013\u2014\u2018\u2019\u201C\u201D\u2022\u2026\u20AC]/g, '?');
  }
}

// Multiplicação de matrizes no formato [a b c d e f] usado pelo PDF
function multiplyMatrix(m, c) {
  return [
    m[0] * c[0] + m[1] * c[2],
    m[0] * c[1] + m[1] * c[3],
    m[2] * c[0] + m[3] * c[2],
    m[2] * c[1] + m[3] * c[3],
    m[4] * c[0] + m[5] * c[2] + c[4],
    m[4] * c[1] + m[5] * c[3] + c[5]
  ];
}

// Retângulo (pontos PDF) ocupado pelo quadrado unitário sob a matriz m
function unitSquareBox(m) {
  const pts = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([u, v]) => [
    m[0] * u + m[2] * v + m[4],
    m[1] * u + m[3] * v + m[5]
  ]);
  const xs = pts.map(p => p[0]);
  const ys = pts.map(p => p[1]);
  const x0 = Math.min(...xs);
  const y0 = Math.min(...ys);
  return { bx: x0, by: y0, bw: Math.max(...xs) - x0, bh: Math.max(...ys) - y0 };
}

class PdfClawEditor {
  constructor() {
    this.pdfDoc = null;
    this.pdfBytes = null;
    this.currentFilePath = null;
    this.currentFileName = 'documento.pdf';
    this.currentPageNum = 1;
    this.totalPages = 0;
    this.currentScale = 1.25;
    this.viewport = null;
    this.highlightBoxes = true;

    this.pageCache = new Map();   // geometria original por página
    this.cache = null;            // pageCache da página atual
    this.edits = new Map();       // alterações do usuário (ver cabeçalho)
    this.selected = null;         // { key, kind }
    this.mode = null;             // null | 'text' | 'link'
    this.idCounter = 0;

    this.initDOMElements();
    this.bindEvents();
    this.checkBackendHealth();
  }

  initDOMElements() {
    this.dom = {
      btnOpen: document.getElementById('btn-open'),
      btnSave: document.getElementById('btn-save'),
      btnSaveAs: document.getElementById('btn-save-as'),
      btnDropzoneOpen: document.getElementById('btn-dropzone-open'),
      fileInput: document.getElementById('file-input'),
      dropzone: document.getElementById('dropzone'),
      emptyState: document.getElementById('empty-state'),
      pdfStage: document.getElementById('pdf-stage'),
      pageWrapper: document.getElementById('page-wrapper'),
      canvas: document.getElementById('pdf-canvas'),
      textOverlay: document.getElementById('text-overlay'),

      // Controles de página
      btnPrevPage: document.getElementById('btn-prev-page'),
      btnNextPage: document.getElementById('btn-next-page'),
      inputPageNum: document.getElementById('input-page-num'),
      totalPagesSpan: document.getElementById('total-pages'),

      // Controles de zoom
      btnZoomOut: document.getElementById('btn-zoom-out'),
      btnZoomIn: document.getElementById('btn-zoom-in'),
      btnZoomFit: document.getElementById('btn-zoom-fit'),
      zoomValue: document.getElementById('zoom-value'),

      // Ferramentas
      btnAddText: document.getElementById('btn-add-text'),
      btnLinkArea: document.getElementById('btn-link-area'),
      btnToggleBoxes: document.getElementById('btn-toggle-boxes'),
      boxesStatus: document.getElementById('boxes-status'),
      modeHint: document.getElementById('mode-hint'),

      // Barra flutuante
      floatingToolbar: document.getElementById('floating-text-toolbar'),
      toolGroupText: document.getElementById('tool-group-text'),
      toolGroupLink: document.getElementById('tool-group-link'),
      fontSizeInput: document.getElementById('font-size-input'),
      fontColorInput: document.getElementById('font-color-input'),
      fontFamilySelect: document.getElementById('font-family-select'),
      linkUrlInput: document.getElementById('link-url-input'),
      btnLinkApply: document.getElementById('btn-link-apply'),
      btnLinkOpen: document.getElementById('btn-link-open'),
      btnRemoveLink: document.getElementById('btn-remove-link'),
      btnDeleteBox: document.getElementById('btn-delete-box'),

      // Sidebar de miniaturas
      sidebarThumbnails: document.getElementById('sidebar-thumbnails'),
      thumbnailsContainer: document.getElementById('thumbnails-container'),

      // Status bar
      fileInfo: document.getElementById('file-info'),
      statusSeparator: document.getElementById('status-separator'),
      editsCounter: document.getElementById('edits-counter'),
      engineStatus: document.getElementById('engine-status'),
      viewportContainer: document.getElementById('viewport-container')
    };
  }

  bindEvents() {
    // Abertura de arquivos
    this.dom.btnOpen.addEventListener('click', () => this.triggerOpenFile());
    this.dom.btnDropzoneOpen.addEventListener('click', () => this.triggerOpenFile());
    this.dom.fileInput.addEventListener('change', (e) => this.handleFileInput(e));

    // Drag and drop
    const handleDragOver = (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.dom.dropzone.classList.add('dragover');
    };
    const handleDragLeave = (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.dom.dropzone.classList.remove('dragover');
    };
    const handleDrop = (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.dom.dropzone.classList.remove('dragover');
      if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        this.loadFile(e.dataTransfer.files[0]);
      }
    };
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => e.preventDefault());
    this.dom.dropzone.addEventListener('dragover', handleDragOver);
    this.dom.dropzone.addEventListener('dragleave', handleDragLeave);
    this.dom.dropzone.addEventListener('drop', handleDrop);

    // Navegação de páginas
    this.dom.btnPrevPage.addEventListener('click', () => this.changePage(-1));
    this.dom.btnNextPage.addEventListener('click', () => this.changePage(1));
    this.dom.inputPageNum.addEventListener('change', (e) => {
      const page = parseInt(e.target.value, 10);
      if (!isNaN(page) && page >= 1 && page <= this.totalPages) {
        this.goToPage(page);
      } else {
        e.target.value = this.currentPageNum;
      }
    });

    // Zoom
    this.dom.btnZoomOut.addEventListener('click', () => this.adjustZoom(-0.2));
    this.dom.btnZoomIn.addEventListener('click', () => this.adjustZoom(0.2));
    this.dom.btnZoomFit.addEventListener('click', () => this.fitToWidth());

    // Destaque das caixas
    this.dom.btnToggleBoxes.addEventListener('click', () => {
      this.highlightBoxes = !this.highlightBoxes;
      this.dom.boxesStatus.textContent = this.highlightBoxes ? 'ON' : 'OFF';
      this.dom.btnToggleBoxes.classList.toggle('active', this.highlightBoxes);
      this.dom.textOverlay.classList.toggle('highlight-boxes', this.highlightBoxes);
    });

    // Modos de criação
    this.dom.btnAddText.addEventListener('click', () => this.toggleMode('text'));
    this.dom.btnLinkArea.addEventListener('click', () => this.toggleMode('link'));

    // Salvar
    this.dom.btnSave.addEventListener('click', () => this.savePdf(false));
    this.dom.btnSaveAs.addEventListener('click', () => this.savePdf(true));

    // Barra flutuante: formatação
    this.dom.fontSizeInput.addEventListener('input', (e) => {
      const size = parseFloat(e.target.value);
      if (this.selected && size >= 4) this.patchSelected({ fs: size });
    });
    this.dom.fontColorInput.addEventListener('input', (e) => this.patchSelected({ color: e.target.value }));
    this.dom.fontFamilySelect.addEventListener('change', (e) => this.patchSelected({ fontFamily: e.target.value }));

    // Barra flutuante: exclusão e links
    this.dom.btnDeleteBox.addEventListener('click', () => this.deleteSelected());
    this.dom.btnLinkApply.addEventListener('click', () => this.applyLinkUrl(this.dom.linkUrlInput.value));
    this.dom.linkUrlInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.applyLinkUrl(this.dom.linkUrlInput.value);
    });
    this.dom.btnLinkOpen.addEventListener('click', () => {
      const url = normalizeUrl(this.dom.linkUrlInput.value);
      if (url) window.open(url, '_blank', 'noopener');
    });
    this.dom.btnRemoveLink.addEventListener('click', () => this.applyLinkUrl(''));

    // Clique no fundo da página: cria (no modo de criação) ou desseleciona
    this.dom.pageWrapper.addEventListener('pointerdown', (e) => this.onPageBackgroundPointerDown(e));
    this.dom.viewportContainer.addEventListener('pointerdown', (e) => {
      if (!e.target.closest('.page-wrapper') && !e.target.closest('#floating-text-toolbar')) {
        this.clearSelection();
      }
    });

    // Teclado
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.setMode(null);
        this.clearSelection();
        return;
      }
      const tag = document.activeElement && document.activeElement.tagName;
      if (e.key === 'Delete' && this.selected && !this.isEditing() && tag !== 'INPUT' && tag !== 'SELECT') {
        e.preventDefault();
        this.deleteSelected();
      }
    });
  }

  async checkBackendHealth() {
    try {
      const res = await fetch('/api/status');
      if (res.ok) {
        const data = await res.json();
        this.dom.engineStatus.innerHTML = `Backend Rust: <b class="status-ready">Conectado (v${data.version})</b>`;
      }
    } catch {
      this.dom.engineStatus.innerHTML = `Backend: <b style="color:#eab308">Modo Standalone / Web</b>`;
    }
  }

  async triggerOpenFile() {
    // Tenta primeiro o diálogo nativo do Rust
    try {
      const res = await fetch('/api/open-file-dialog', { method: 'POST' });
      if (res.ok) {
        const data = await res.json();
        if (data.path && data.base64) {
          const binaryString = atob(data.base64);
          const bytes = new Uint8Array(binaryString.length);
          for (let i = 0; i < binaryString.length; i++) {
            bytes[i] = binaryString.charCodeAt(i);
          }
          this.currentFilePath = data.path;
          this.loadPdfBytes(bytes.buffer, data.name || 'documento.pdf');
          return;
        }
      }
    } catch (err) {
      console.log('Usando diálogo web como fallback:', err);
    }
    // Fallback: input de arquivo do navegador
    this.dom.fileInput.click();
  }

  handleFileInput(e) {
    if (e.target.files && e.target.files.length > 0) {
      this.loadFile(e.target.files[0]);
    }
  }

  async loadFile(file) {
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      alert('Por favor, selecione um arquivo no formato PDF.');
      return;
    }
    const arrayBuffer = await file.arrayBuffer();
    this.currentFilePath = file.name;
    this.loadPdfBytes(arrayBuffer, file.name);
  }

  async loadPdfBytes(arrayBuffer, fileName, { keepPage = false } = {}) {
    try {
      const wantedPage = keepPage ? this.currentPageNum : 1;
      this.pdfBytes = arrayBuffer.slice(0);
      this.currentFileName = fileName;
      this.pdfDoc = await window.pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer) }).promise;
      this.totalPages = this.pdfDoc.numPages;
      this.currentPageNum = Math.min(wantedPage, this.totalPages);

      // Zera o estado de edição (o conteúdo novo já inclui as alterações salvas)
      this.edits.clear();
      this.pageCache.clear();
      this.cache = null;
      this.setMode(null);

      // Atualiza a interface
      this.dom.emptyState.classList.add('hidden');
      this.dom.pdfStage.classList.remove('hidden');
      this.dom.sidebarThumbnails.classList.remove('hidden');
      this.dom.textOverlay.classList.toggle('highlight-boxes', this.highlightBoxes);

      this.dom.btnSave.disabled = false;
      this.dom.btnSaveAs.disabled = false;
      this.dom.btnAddText.disabled = false;
      this.dom.btnLinkArea.disabled = false;
      this.dom.inputPageNum.disabled = false;
      this.dom.inputPageNum.max = this.totalPages;
      this.dom.totalPagesSpan.textContent = this.totalPages;
      this.dom.fileInfo.textContent = fileName;
      this.dom.statusSeparator.classList.remove('hidden');

      await this.renderThumbnails();
      await this.renderCurrentPage();
    } catch (err) {
      console.error('Erro ao abrir PDF:', err);
      alert('Falha ao processar o arquivo PDF: ' + (err && err.message ? err.message : err));
    }
  }

  async renderThumbnails() {
    this.dom.thumbnailsContainer.innerHTML = '';
    for (let pageNum = 1; pageNum <= Math.min(this.totalPages, 30); pageNum++) {
      const page = await this.pdfDoc.getPage(pageNum);
      const viewport = page.getViewport({ scale: 0.2 });

      const thumbItem = document.createElement('div');
      thumbItem.className = `thumb-item ${pageNum === this.currentPageNum ? 'active' : ''}`;
      thumbItem.dataset.page = pageNum;

      const canvas = document.createElement('canvas');
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;

      const label = document.createElement('div');
      label.className = 'thumb-label';
      label.textContent = pageNum;

      thumbItem.appendChild(canvas);
      thumbItem.appendChild(label);
      thumbItem.addEventListener('click', () => this.goToPage(pageNum));
      this.dom.thumbnailsContainer.appendChild(thumbItem);
    }
  }

  async renderCurrentPage() {
    if (!this.pdfDoc) return;
    const pageAtStart = this.currentPageNum;

    this.dom.inputPageNum.value = this.currentPageNum;
    this.dom.btnPrevPage.disabled = this.currentPageNum <= 1;
    this.dom.btnNextPage.disabled = this.currentPageNum >= this.totalPages;

    const thumbs = this.dom.thumbnailsContainer.querySelectorAll('.thumb-item');
    thumbs.forEach(t => t.classList.toggle('active', parseInt(t.dataset.page, 10) === this.currentPageNum));

    const page = await this.pdfDoc.getPage(this.currentPageNum);
    this.viewport = page.getViewport({ scale: this.currentScale });

    const outputScale = window.devicePixelRatio || 1;
    const canvas = this.dom.canvas;
    const ctx = canvas.getContext('2d');

    canvas.width = Math.floor(this.viewport.width * outputScale);
    canvas.height = Math.floor(this.viewport.height * outputScale);
    canvas.style.width = Math.floor(this.viewport.width) + 'px';
    canvas.style.height = Math.floor(this.viewport.height) + 'px';

    this.dom.pageWrapper.style.width = Math.floor(this.viewport.width) + 'px';
    this.dom.pageWrapper.style.height = Math.floor(this.viewport.height) + 'px';

    const transform = outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : null;
    await page.render({ canvasContext: ctx, transform, viewport: this.viewport }).promise;

    // Geometria do PDF original (textos, imagens, links) - calculada uma vez por página
    let cache;
    try {
      cache = await this.buildPageCache(this.currentPageNum, page);
    } catch (err) {
      // Não deixa o PDF inteiro falhar por causa da extração de caixas: mostra a página sem overlay
      console.error('Falha ao extrair caixas da página:', err);
      cache = { texts: [], images: [], links: [] };
    }
    if (pageAtStart !== this.currentPageNum) return; // o usuário trocou de página no meio
    this.cache = cache;
    this.rebuildOverlay();
    this.updateCounter();
  }

  /* ---------- extração da geometria original ---------- */

  async buildPageCache(pageNum, page) {
    if (this.pageCache.has(pageNum)) return this.pageCache.get(pageNum);

    // Textos
    const textContent = await page.getTextContent();
    const texts = [];
    textContent.items.forEach((item, i) => {
      if (!item.str || item.str.trim() === '') return;
      const t = item.transform; // [a, b, c, d, e, f]: e/f = posição da origem
      const fs = Math.hypot(t[0], t[1]) || 10;
      const bw = item.width > 0 ? item.width : item.str.length * fs * 0.55;
      texts.push({
        key: `t${pageNum}_${i}`,
        kind: 'text',
        pageNum,
        originalText: item.str,
        bx: t[4],
        by: t[5] - BASE_RATIO * fs,
        bw,
        bh: fs * 1.02,
        fs,
        color: '#000000',
        fontFamily: 'Helvetica',
        url: null
      });
    });

    // Imagens
    let images = [];
    try {
      const boxes = await this.detectImages(page);
      images = boxes.map((box, idx) => ({ key: `i${pageNum}_${idx}`, kind: 'image', pageNum, ...box }));
    } catch (err) {
      console.error('Falha ao detectar imagens:', err);
    }

    // Links que já existem no PDF (apenas os que têm URL externa)
    let annotations = [];
    try {
      annotations = await page.getAnnotations();
    } catch (err) {
      console.error('Falha ao ler anotações da página:', err);
    }
    const links = [];
    annotations.forEach((a, i) => {
      const url = a.url || a.unsafeUrl;
      if (a.subtype !== 'Link' || !url || !a.rect) return;
      const [x1, y1, x2, y2] = a.rect;
      links.push({
        key: `x${pageNum}_${i}`,
        kind: 'existing',
        pageNum,
        bx: Math.min(x1, x2),
        by: Math.min(y1, y2),
        bw: Math.abs(x2 - x1),
        bh: Math.abs(y2 - y1),
        fs: 0,
        url
      });
    });

    const data = { texts, images, links };
    this.pageCache.set(pageNum, data);
    return data;
  }

  // Percorre o operator list da página e calcula a área de cada imagem desenhada
  async detectImages(page) {
    const OPS = window.pdfjsLib.OPS || {};
    const ops = await page.getOperatorList();
    const boxes = [];
    const stack = [];
    let ctm = IDENTITY.slice();

    ops.fnArray.forEach((fn, i) => {
      const args = ops.argsArray[i];
      switch (fn) {
        case OPS.save:
          stack.push(ctm.slice());
          break;
        case OPS.restore:
          ctm = stack.pop() || IDENTITY.slice();
          break;
        case OPS.transform:
          if (args && args.length >= 6) ctm = multiplyMatrix(args, ctm);
          break;
        case OPS.paintFormXObjectBegin:
          stack.push(ctm.slice());
          if (args && Array.isArray(args[0])) ctm = multiplyMatrix(args[0], ctm);
          break;
        case OPS.paintFormXObjectEnd:
          ctm = stack.pop() || IDENTITY.slice();
          break;
        case OPS.paintImageXObject:
        case OPS.paintInlineImageXObject:
        case OPS.paintImageMaskXObject: {
          const box = unitSquareBox(ctm);
          if (box.bw >= 2 && box.bh >= 2) boxes.push(box);
          break;
        }
        default:
          break;
      }
    });
    return boxes;
  }

  /* ---------- pilha de camadas (overlay) ---------- */

  // Reconstrói as caixas da página atual a partir da geometria original + alterações
  rebuildOverlay() {
    const overlay = this.dom.textOverlay;
    this.clearSelection();
    overlay.innerHTML = '';
    if (!this.cache) return;
    overlay.classList.toggle('highlight-boxes', this.highlightBoxes);

    this.cache.texts.forEach(base => {
      const e = this.edits.get(base.key);
      this.createTextBox(base.key, e || base, e);
    });

    this.cache.images.forEach(img => {
      const e = this.edits.get(img.key);
      this.createBox('image', img.key, e || img, !!(e && e.deleted));
    });

    this.cache.links.forEach(link => {
      const e = this.edits.get(link.key);
      if (e && e.removed) return;
      this.createBox('existing', link.key, e || link, false);
    });

    // Itens criados pelo usuário nesta página
    for (const e of this.edits.values()) {
      if (e.origin !== 'user' || e.pageNum !== this.currentPageNum) continue;
      if (e.kind === 'text') this.createTextBox(e.key, e, e);
      else if (e.kind === 'link') this.createBox('link', e.key, e, false);
    }
  }

  // Posiciona um elemento na tela a partir de um retângulo em pontos PDF
  applyBox(el, b) {
    const r = this.viewport.convertToViewportRectangle([b.bx, b.by, b.bx + b.bw, b.by + b.bh]);
    el.style.left = `${Math.min(r[0], r[2])}px`;
    el.style.top = `${Math.min(r[1], r[3])}px`;
    el.style.width = `${Math.abs(r[2] - r[0])}px`;
    el.style.height = `${Math.abs(r[3] - r[1])}px`;
  }

  createTextBox(key, box, edit) {
    const el = document.createElement('div');
    el.className = 'text-box';
    el.dataset.key = key;
    el.dataset.kind = 'text';

    const isDeleted = !!(edit && edit.deleted);
    const text = edit ? edit.newText : box.originalText;
    el.innerText = text || '';

    if (edit) el.classList.add('modified');
    if (isDeleted) el.classList.add('deleted');
    if (edit && edit.url) el.classList.add('has-link');
    if (edit && edit.url) el.title = edit.url;

    this.applyBox(el, box);
    el.style.fontSize = `${box.fs * this.currentScale}px`;
    el.style.fontFamily = FONT_CSS[box.fontFamily] || FONT_CSS.Helvetica;
    el.style.setProperty('--ink', box.color || '#000000');

    el.addEventListener('pointerdown', (ev) => this.onBoxPointerDown(ev, key, 'text'));
    this.dom.textOverlay.appendChild(el);
    return el;
  }

  // Imagens e links (kind: 'image' | 'existing' | 'link')
  createBox(kind, key, box, deleted) {
    const el = document.createElement('div');
    el.className = kind === 'image' ? 'image-box' : `link-box ${kind === 'existing' ? 'existing' : 'user'}`;
    el.dataset.key = key;
    el.dataset.kind = kind;
    if (deleted) el.classList.add('deleted');
    if (box.url) el.title = box.url;

    this.applyBox(el, box);
    el.addEventListener('pointerdown', (ev) => this.onBoxPointerDown(ev, key, kind));
    this.dom.textOverlay.appendChild(el);
    return el;
  }

  overlayEl(key) {
    return this.dom.textOverlay.querySelector(`[data-key="${key}"]`);
  }

  isEditing() {
    return !!document.querySelector('.text-box.editing');
  }

  newId(prefix) {
    this.idCounter += 1;
    return `${prefix}${Date.now().toString(36)}${this.idCounter}`;
  }

  /* ---------- dados das caixas ---------- */

  findBase(key) {
    const c = this.cache;
    if (!c) return null;
    return c.texts.find(t => t.key === key)
      || c.images.find(i => i.key === key)
      || c.links.find(l => l.key === key)
      || null;
  }

  // Alteração existente ou geometria original
  boxData(key) {
    return this.edits.get(key) || this.findBase(key);
  }

  // Cria (se preciso) a alteração de um item original
  ensureEdit(key) {
    let e = this.edits.get(key);
    if (e) return e;
    const base = this.findBase(key);
    if (!base) return null;
    e = {
      ...base,
      origin: 'pdf',
      orig: { bx: base.bx, by: base.by, bw: base.bw, bh: base.bh },
      newText: base.originalText ?? '',
      color: base.color || '#000000',
      fontFamily: base.fontFamily || 'Helvetica',
      deleted: false,
      removed: false,
      dirty: false
    };
    this.edits.set(key, e);
    return e;
  }

  updateSelected(patch) {
    if (!this.selected) return null;
    const e = this.ensureEdit(this.selected.key);
    if (!e) return null;
    Object.assign(e, patch, { dirty: true });
    return e;
  }

  patchSelected(patch) {
    if (!this.selected) return;
    this.updateSelected(patch);
    this.refresh();
  }

  // Remove alterações que não mudam nada (ex.: texto digitado e voltou ao original)
  pruneEdit(key) {
    const e = this.edits.get(key);
    if (!e) return false;
    if (e.origin === 'pdf' && e.kind === 'text' && !e.deleted && !e.url && !e.dirty
      && e.newText === e.originalText) {
      this.edits.delete(key);
      return true;
    }
    return false;
  }

  commitGeometry(key, box) {
    const e = this.ensureEdit(key);
    if (!e) return;
    Object.assign(e, { bx: box.bx, by: box.by, bw: box.bw, bh: box.bh, dirty: true });
  }

  /* ---------- seleção e barra flutuante ---------- */

  refresh() {
    const sel = this.selected;
    this.rebuildOverlay();
    if (sel) this.select(sel.key);
    this.updateCounter();
  }

  select(key) {
    const el = this.overlayEl(key);
    if (!el) return;
    this.clearSelection();

    const kind = el.dataset.kind;
    this.selected = { key, kind };
    el.classList.add('selected');

    // Alça de redimensionamento (texto e área de link)
    if (kind === 'text' || kind === 'link') {
      const handle = document.createElement('div');
      handle.className = 'resize-handle';
      handle.setAttribute('contenteditable', 'false');
      handle.addEventListener('pointerdown', (ev) => this.onResizeStart(ev, key));
      el.appendChild(handle);
    }

    this.syncToolbar();
    this.positionToolbar(el);
  }

  clearSelection() {
    if (this.selected) {
      const el = this.overlayEl(this.selected.key);
      if (el) {
        el.classList.remove('selected');
        const handle = el.querySelector(':scope > .resize-handle');
        if (handle) handle.remove();
      }
      this.selected = null;
    }
    document.querySelectorAll('.text-box.editing').forEach(t => {
      t.contentEditable = 'false';
      t.classList.remove('editing');
    });
    this.dom.floatingToolbar.classList.add('hidden');
  }

  // Mostra só os controles que fazem sentido para o item selecionado
  syncToolbar() {
    const { key, kind } = this.selected;
    const b = this.boxData(key) || {};
    const isText = kind === 'text';
    const hasLinkGroup = isText || kind === 'link' || kind === 'existing';

    this.dom.toolGroupText.classList.toggle('hidden', !isText);
    this.dom.toolGroupLink.classList.toggle('hidden', !hasLinkGroup);
    this.dom.btnRemoveLink.classList.toggle('hidden', !(isText && b.url));

    const deleted = !!b.deleted;
    this.dom.btnDeleteBox.textContent = deleted ? '↺' : '🗑️';
    this.dom.btnDeleteBox.title = deleted ? 'Restaurar texto' : 'Excluir';

    if (isText) {
      this.dom.fontSizeInput.value = Math.round(b.fs || 12);
      this.dom.fontColorInput.value = b.color || '#000000';
      this.dom.fontFamilySelect.value = b.fontFamily || 'Helvetica';
    }
    this.dom.linkUrlInput.value = b.url || '';
    this.dom.floatingToolbar.classList.remove('hidden');
  }

  positionToolbar(el) {
    const r = el.getBoundingClientRect();
    const tb = this.dom.floatingToolbar;
    tb.style.left = `${Math.max(8, r.left)}px`;
    tb.style.top = `${Math.max(60, r.top - 50)}px`;
  }

  /* ---------- interação com as caixas (mover, redimensionar, editar) ---------- */

  // Acompanha o ponteiro até soltar; move só depois de 4px (senão é um clique)
  trackPointer(ev, onMove, onEnd) {
    const sx = ev.clientX;
    const sy = ev.clientY;
    let moved = false;
    const move = (e) => {
      const dx = e.clientX - sx;
      const dy = e.clientY - sy;
      if (!moved && Math.hypot(dx, dy) < 4) return;
      moved = true;
      onMove(dx, dy);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      onEnd(moved);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  onBoxPointerDown(ev, key, kind) {
    ev.stopPropagation(); // impede que o clique desselecione ou crie algo no fundo
    if (ev.button !== 0) return;
    const el = ev.currentTarget;
    if (el.classList.contains('editing')) return; // digitando: deixa o navegador tratar

    const data = this.boxData(key);
    if (!data) return;

    // Ctrl + clique abre o link diretamente
    if (ev.ctrlKey) {
      if (data.url) window.open(data.url, '_blank', 'noopener');
      return;
    }

    // Imagens e links existentes não são movidos (ver limitações)
    const movable = kind === 'text' || kind === 'link';
    const base = { bx: data.bx, by: data.by, bw: data.bw, bh: data.bh };
    let last = null;

    this.trackPointer(ev, (dx, dy) => {
      if (!movable) return;
      last = {
        bx: base.bx + dx / this.currentScale,
        by: base.by - dy / this.currentScale,
        bw: base.bw,
        bh: base.bh
      };
      this.applyBox(el, last);
    }, (moved) => {
      setTimeout(() => {
        if (moved) {
          if (last) {
            this.commitGeometry(key, last);
            this.refresh();
            this.select(key);
          }
          return;
        }
        this.handleBoxClick(key, kind);
      }, 0);
    });
  }

  handleBoxClick(key, kind) {
    const data = this.boxData(key);
    if (!data) return;
    this.select(key);
    if (kind === 'text' && !data.deleted) {
      this.startEditing(this.overlayEl(key), key);
    }
  }

  onResizeStart(ev, key) {
    ev.stopPropagation();
    ev.preventDefault();
    if (ev.button !== 0) return;
    const el = ev.currentTarget.parentElement;
    const data = this.boxData(key);
    if (!data) return;

    const base = { bx: data.bx, by: data.by, bw: data.bw, bh: data.bh };
    const top = base.by + base.bh; // a borda superior fica fixa
    let last = null;

    this.trackPointer(ev, (dx, dy) => {
      const bw = Math.max(MIN_BOX_PT, base.bw + dx / this.currentScale);
      const bh = Math.max(MIN_BOX_PT, base.bh + dy / this.currentScale);
      last = { bx: base.bx, by: top - bh, bw, bh };
      this.applyBox(el, last);
    }, (moved) => {
      if (moved && last) {
        this.commitGeometry(key, last);
        this.refresh();
        this.select(key);
      }
    });
  }

  // Edição de texto (contentEditable), como no código original
  startEditing(el, key, selectAll = false) {
    if (!el) return;
    el.contentEditable = 'true';
    el.classList.add('editing');
    el.focus();
    if (selectAll) {
      const range = document.createRange();
      range.selectNodeContents(el);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    }

    el.oninput = () => {
      const e = this.ensureEdit(key);
      if (!e) return;
      e.newText = el.innerText.replace(/\n$/, '');
      el.classList.add('modified');
      this.updateCounter();
    };
    el.onblur = () => {
      el.contentEditable = 'false';
      el.classList.remove('editing');
      if (this.pruneEdit(key)) el.classList.remove('modified');
      this.updateCounter();
    };
  }

  deleteSelected() {
    if (!this.selected) return;
    const { key, kind } = this.selected;
    const e = this.edits.get(key);

    if (kind === 'link' || (kind === 'text' && e && e.origin === 'user')) {
      // Itens criados pelo usuário somem de vez
      this.edits.delete(key);
    } else if (kind === 'existing') {
      const x = this.ensureEdit(key);
      x.removed = true;
      if (x.replacementKey) {
        this.edits.delete(x.replacementKey);
        x.replacementKey = null;
      }
    } else {
      // Texto original ou imagem: alterna entre apagado e restaurado
      const x = this.ensureEdit(key);
      x.deleted = !x.deleted;
      x.dirty = true;
    }
    this.selected = null;
    this.refresh();
  }

  // Define ou remove o link de um item (texto, área de link ou link existente)
  applyLinkUrl(raw) {
    if (!this.selected) return;
    const { key, kind } = this.selected;
    const url = normalizeUrl(raw);

    if (kind === 'text') {
      this.updateSelected({ url });
      this.refresh();
      return;
    }

    if (kind === 'link') {
      if (!url) return; // área de link precisa de URL; para remover, use Excluir
      const e = this.edits.get(key);
      if (e) {
        e.url = url;
        e.dirty = true;
      }
      this.refresh();
      return;
    }

    if (kind === 'existing') {
      // Trocar a URL = remover o link antigo e criar um novo no mesmo retângulo
      const b = this.findBase(key);
      const x = this.ensureEdit(key);
      x.removed = true;
      if (url) {
        const id = x.replacementKey || this.newId('l');
        this.edits.set(id, {
          key: id,
          kind: 'link',
          origin: 'user',
          pageNum: b.pageNum,
          bx: b.bx,
          by: b.by,
          bw: b.bw,
          bh: b.bh,
          url,
          dirty: true
        });
        x.replacementKey = id;
        this.refresh();
        this.select(id);
      } else {
        if (x.replacementKey) this.edits.delete(x.replacementKey);
        x.replacementKey = null;
        this.refresh();
      }
    }
  }

  /* ---------- modos de criação ---------- */

  setMode(mode) {
    this.mode = mode;
    this.dom.textOverlay.classList.toggle('mode-active', !!mode);
    this.dom.pageWrapper.classList.toggle('mode-crosshair', !!mode);
    this.dom.btnAddText.classList.toggle('active', mode === 'text');
    this.dom.btnLinkArea.classList.toggle('active', mode === 'link');

    const hints = {
      text: 'Clique na página para inserir um texto (Esc cancela)',
      link: 'Arraste sobre a página para criar uma área de link (Esc cancela)'
    };
    this.dom.modeHint.textContent = hints[mode] || '';
    this.dom.modeHint.classList.toggle('hidden', !mode);
  }

  toggleMode(mode) {
    this.setMode(this.mode === mode ? null : mode);
  }

  overlayPoint(ev) {
    const r = this.dom.textOverlay.getBoundingClientRect();
    return { x: ev.clientX - r.left, y: ev.clientY - r.top };
  }

  onPageBackgroundPointerDown(ev) {
    if (ev.button !== 0) return;
    if (!this.mode) {
      this.clearSelection();
      return;
    }
    ev.preventDefault();
    const p = this.overlayPoint(ev);
    if (this.mode === 'text') {
      this.createNewText(p);
    } else {
      this.startAreaDraw(ev, p);
    }
  }

  createNewText(p) {
    const [x, y] = this.viewport.convertToPdfPoint(p.x, p.y);
    const fs = 12;
    const key = this.newId('u');
    this.edits.set(key, {
      key,
      kind: 'text',
      origin: 'user',
      pageNum: this.currentPageNum,
      bx: x,
      by: y - BASE_RATIO * fs,
      bw: 160,
      bh: fs * 1.02,
      fs,
      originalText: '',
      newText: 'Novo texto',
      color: '#000000',
      fontFamily: 'Helvetica',
      url: null,
      deleted: false,
      dirty: true
    });
    this.setMode(null);
    this.refresh();
    this.select(key);
    this.startEditing(this.overlayEl(key), key, true);
  }

  startAreaDraw(ev, p) {
    const box = document.createElement('div');
    box.className = 'drawing-rect';
    this.dom.textOverlay.appendChild(box);

    const place = (q) => {
      box.style.left = `${Math.min(p.x, q.x)}px`;
      box.style.top = `${Math.min(p.y, q.y)}px`;
      box.style.width = `${Math.abs(q.x - p.x)}px`;
      box.style.height = `${Math.abs(q.y - p.y)}px`;
    };
    const move = (e) => place(this.overlayPoint(e));
    const up = (e) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      const q = this.overlayPoint(e);
      box.remove();
      this.finishAreaLink(p, q);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  finishAreaLink(p, q) {
    if (Math.abs(p.x - q.x) < 5 || Math.abs(p.y - q.y) < 5) {
      this.setMode(null);
      return;
    }
    const raw = window.prompt('URL do link (ex.: https://xsistemasdigitais.vercel.app):', 'https://');
    const url = normalizeUrl(raw);
    if (!url || url === 'https://') {
      this.setMode(null);
      return;
    }

    const [x0, y0] = this.viewport.convertToPdfPoint(p.x, p.y);
    const [x1, y1] = this.viewport.convertToPdfPoint(q.x, q.y);
    const key = this.newId('l');
    this.edits.set(key, {
      key,
      kind: 'link',
      origin: 'user',
      pageNum: this.currentPageNum,
      bx: Math.min(x0, x1),
      by: Math.min(y0, y1),
      bw: Math.abs(x1 - x0),
      bh: Math.abs(y1 - y0),
      url,
      dirty: true
    });
    this.setMode(null);
    this.refresh();
    this.select(key);
  }

  updateCounter() {
    const count = this.edits.size;
    if (count > 0) {
      this.dom.editsCounter.textContent = `${count} ${count === 1 ? 'alteração pendente' : 'alterações pendentes'}`;
      this.dom.editsCounter.classList.remove('hidden');
    } else {
      this.dom.editsCounter.classList.add('hidden');
    }
  }

  changePage(delta) {
    const next = this.currentPageNum + delta;
    if (next >= 1 && next <= this.totalPages) {
      this.goToPage(next);
    }
  }

  async goToPage(pageNum) {
    this.currentPageNum = pageNum;
    await this.renderCurrentPage();
  }

  adjustZoom(delta) {
    const newScale = Math.max(0.5, Math.min(3.0, this.currentScale + delta));
    this.currentScale = parseFloat(newScale.toFixed(2));
    this.dom.zoomValue.textContent = `${Math.round(this.currentScale * 100)}%`;
    this.renderCurrentPage();
  }

  fitToWidth() {
    const viewportWidth = this.dom.viewportContainer.clientWidth - 80;
    if (viewportWidth > 0 && this.dom.canvas.width > 0) {
      const pageOriginalWidth = this.dom.canvas.width / (window.devicePixelRatio || 1) / this.currentScale;
      this.currentScale = parseFloat((viewportWidth / pageOriginalWidth).toFixed(2));
      this.dom.zoomValue.textContent = `${Math.round(this.currentScale * 100)}%`;
      this.renderCurrentPage();
    }
  }

  /* ---------- salvar ---------- */

  async savePdf(saveAs = false) {
    if (!this.pdfBytes) return;
    const btn = this.dom.btnSave;
    btn.disabled = true;
    btn.innerText = 'Salvando...';

    try {
      const modifiedBytes = await this.buildModifiedPdf();
      const result = await this.sendToBackend(modifiedBytes, saveAs);

      if (result === 'cancelled') return; // usuário fechou o diálogo: mantém as alterações
      if (result === 'unavailable') this.downloadBytes(modifiedBytes);

      // Recarrega o PDF salvo para que a tela reflita o arquivo real
      await this.loadPdfBytes(modifiedBytes.slice().buffer, this.currentFileName, { keepPage: true });
    } catch (err) {
      console.error('Erro ao salvar PDF:', err);
      alert('Erro ao salvar o PDF: ' + err.message);
    } finally {
      btn.disabled = false;
      btn.innerText = '💾 Salvar';
    }
  }

  // Gera o novo PDF com pdf-lib aplicando todas as alterações
  async buildModifiedPdf() {
    const { PDFDocument, rgb, StandardFonts } = window.PDFLib;
    const pdfDoc = await PDFDocument.load(this.pdfBytes);

    const fonts = {
      Helvetica: await pdfDoc.embedFont(StandardFonts.Helvetica),
      TimesRoman: await pdfDoc.embedFont(StandardFonts.TimesRoman),
      Courier: await pdfDoc.embedFont(StandardFonts.Courier)
    };

    // 1) Remove do PDF os links existentes que foram apagados ou trocados
    const removedByPage = new Map();
    for (const e of this.edits.values()) {
      if (e.kind === 'existing' && e.removed) {
        const list = removedByPage.get(e.pageNum) || [];
        list.push([e.bx, e.by, e.bx + e.bw, e.by + e.bh]);
        removedByPage.set(e.pageNum, list);
      }
    }
    for (const [pageNum, rects] of removedByPage) {
      this.removeLinkAnnots(pdfDoc, pdfDoc.getPage(pageNum - 1), rects);
    }

    // 2) Aplica as alterações
    for (const e of this.edits.values()) {
      if (e.kind === 'existing') continue;
      const page = pdfDoc.getPage(e.pageNum - 1);

      if (e.kind === 'image') {
        if (e.deleted) this.coverRect(page, e.orig || e, rgb);
        continue;
      }

      if (e.kind === 'text') {
        if (e.origin === 'pdf') this.coverRect(page, e.orig, rgb); // apaga o texto original
        if (!e.deleted) this.drawEditedText(page, e, fonts, rgb);
        if (e.url && !e.deleted) this.addLinkAnnot(pdfDoc, page, e);
        continue;
      }

      if (e.kind === 'link') {
        this.addLinkAnnot(pdfDoc, page, e);
      }
    }

    return pdfDoc.save();
  }

  // Cobre uma área com branco (limitação: não reproduz fundos coloridos)
  coverRect(page, b, rgb) {
    page.drawRectangle({
      x: b.bx - 1,
      y: b.by - 1,
      width: b.bw + 2,
      height: b.bh + 2,
      color: rgb(1, 1, 1),
      borderWidth: 0
    });
  }

  drawEditedText(page, e, fonts, rgb) {
    const font = fonts[e.fontFamily] || fonts.Helvetica;
    const color = hexToRgb(e.color, rgb);
    const fs = e.fs || 12;
    const lines = String(e.newText ?? '').replace(/\r/g, '').split('\n').map(l => safeLine(font, l));

    // Reduz a fonte se a linha mais longa não couber na largura da caixa
    const longest = Math.max(0, ...lines.map(l => font.widthOfTextAtSize(l, fs)));
    const size = longest > e.bw - 2 && longest > 0 ? Math.max(4, fs * (e.bw - 2) / longest) : fs;

    const baseY = e.by + BASE_RATIO * fs;
    const lineHeight = size * 1.2;

    lines.forEach((line, i) => {
      if (!line.trim()) return;
      const y = baseY - i * lineHeight;
      page.drawText(line, { x: e.bx, y, size, font, color });
      if (e.url) {
        const w = font.widthOfTextAtSize(line, size);
        const uy = y - size * 0.12;
        page.drawLine({
          start: { x: e.bx, y: uy },
          end: { x: e.bx + w, y: uy },
          thickness: Math.max(0.5, size * 0.06),
          color: rgb(0.11, 0.31, 0.85)
        });
      }
    });
  }

  // Cria uma anotação /Link com ação de URI sobre o retângulo da caixa
  addLinkAnnot(pdfDoc, page, e) {
    const { PDFName, PDFString } = window.PDFLib;
    const ctx = pdfDoc.context;
    const annot = ctx.obj({
      Type: PDFName.of('Annot'),
      Subtype: PDFName.of('Link'),
      Rect: [e.bx, e.by, e.bx + e.bw, e.by + e.bh],
      Border: [0, 0, 0],
      A: {
        Type: PDFName.of('Action'),
        S: PDFName.of('URI'),
        URI: PDFString.of(e.url)
      }
    });
    page.node.addAnnot(ctx.register(annot));
  }

  // Remove do PDF as anotações de link cujo retângulo coincide com os informados
  removeLinkAnnots(pdfDoc, page, rects) {
    const { PDFName } = window.PDFLib;
    const annots = page.node.Annots();
    if (!annots) return;
    const ctx = pdfDoc.context;
    const num = (obj) => {
      const v = ctx.lookup(obj);
      if (v && typeof v.asNumber === 'function') return v.asNumber();
      return parseFloat(String(v));
    };

    for (let i = annots.size() - 1; i >= 0; i--) {
      const dict = ctx.lookup(annots.get(i));
      if (!dict || typeof dict.get !== 'function') continue;
      const subtype = String(dict.get(PDFName.of('Subtype')) || '').replace(/^\//, '');
      if (subtype !== 'Link') continue;
      const rectArr = ctx.lookup(dict.get(PDFName.of('Rect')));
      if (!rectArr || typeof rectArr.get !== 'function') continue;
      const r = [0, 1, 2, 3].map(k => num(rectArr.get(k)));
      const match = rects.some(q => q.every((v, k) => Math.abs(v - r[k]) < 1));
      if (match) annots.remove(i);
    }
  }

  async sendToBackend(bytes, saveAs) {
    const base64Data = this.bytesToBase64(bytes);
    try {
      const endpoint = saveAs ? '/api/save-as-dialog' : '/api/save-pdf';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filePath: this.currentFilePath,
          base64Data,
          name: this.currentFileName
        })
      });
      const data = await res.json().catch(() => ({}));
      if (data.success) {
        this.currentFilePath = data.path || this.currentFilePath;
        alert(`PDF salvo com sucesso!\nCaminho: ${data.path || 'Salvo no disco'}`);
        return 'saved';
      }
      if (data.error && /cancelad/i.test(data.error)) return 'cancelled';
      return 'unavailable';
    } catch (e) {
      console.log('Backend não respondeu ao salvamento direto:', e);
      return 'unavailable';
    }
  }

  bytesToBase64(bytes) {
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  downloadBytes(bytes) {
    const blob = new Blob([bytes], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = this.currentFileName.replace(/\.pdf$/i, '') + '_editado.pdf';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }
}

// Inicializa a aplicação ao carregar a página
window.addEventListener('DOMContentLoaded', () => {
  window.pdfEditor = new PdfClawEditor();
});
