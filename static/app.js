/**
 * PDF CLAW EDITOR - Lógica de Edição de PDF Estilo Adobe
 * Engine: Rust Backend + PDF.js + PDF-Lib
 */

// Configuração do Worker do PDF.js
if (window.pdfjsLib) {
  window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
}

class PdfClawEditor {
  constructor() {
    this.pdfDoc = null;
    this.pdfBytes = null;
    this.currentFilePath = null;
    this.currentPageNum = 1;
    this.totalPages = 0;
    this.currentScale = 1.25;
    this.highlightBoxes = true;
    
    // Mapa de alterações: chave = "page_itemIndex", valor = dados da modificação
    this.modifications = new Map();
    this.selectedBox = null;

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
      btnToggleBoxes: document.getElementById('btn-toggle-boxes'),
      boxesStatus: document.getElementById('boxes-status'),
      floatingToolbar: document.getElementById('floating-text-toolbar'),
      fontSizeInput: document.getElementById('font-size-input'),
      fontColorInput: document.getElementById('font-color-input'),
      fontFamilySelect: document.getElementById('font-family-select'),
      btnDeleteBox: document.getElementById('btn-delete-box'),
      
      // Sidebar de Miniaturas
      sidebarThumbnails: document.getElementById('sidebar-thumbnails'),
      thumbnailsContainer: document.getElementById('thumbnails-container'),

      // Status Bar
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

    // Drag and Drop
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

    // Alternar destaque de caixas
    this.dom.btnToggleBoxes.addEventListener('click', () => {
      this.highlightBoxes = !this.highlightBoxes;
      this.dom.boxesStatus.textContent = this.highlightBoxes ? 'ON' : 'OFF';
      this.dom.btnToggleBoxes.classList.toggle('active', this.highlightBoxes);
      this.dom.textOverlay.classList.toggle('highlight-boxes', this.highlightBoxes);
    });

    // Adicionar novo texto
    this.dom.btnAddText.addEventListener('click', () => this.enableAddTextMode());

    // Salvar e Salvar Como
    this.dom.btnSave.addEventListener('click', () => this.savePdf(false));
    this.dom.btnSaveAs.addEventListener('click', () => this.savePdf(true));

    // Toolbar Flutuante
    this.dom.fontSizeInput.addEventListener('input', (e) => {
      if (this.selectedBox) {
        const size = parseInt(e.target.value, 10);
        this.selectedBox.element.style.fontSize = `${size}px`;
        this.updateSelectedBoxData({ fontSize: size });
      }
    });

    this.dom.fontColorInput.addEventListener('input', (e) => {
      if (this.selectedBox) {
        this.selectedBox.element.style.color = e.target.value;
        this.updateSelectedBoxData({ color: e.target.value });
      }
    });

    this.dom.fontFamilySelect.addEventListener('change', (e) => {
      if (this.selectedBox) {
        this.selectedBox.element.style.fontFamily = e.target.value;
        this.updateSelectedBoxData({ fontFamily: e.target.value });
      }
    });

    this.dom.btnDeleteBox.addEventListener('click', () => {
      if (this.selectedBox) {
        this.selectedBox.element.innerText = '';
        this.selectedBox.element.classList.add('modified');
        this.updateSelectedBoxData({ newText: '', deleted: true });
        this.hideFloatingToolbar();
      }
    });

    // Fechar toolbar flutuante ao clicar fora
    document.addEventListener('click', (e) => {
      if (this.selectedBox && 
          !this.selectedBox.element.contains(e.target) && 
          !this.dom.floatingToolbar.contains(e.target)) {
        this.hideFloatingToolbar();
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
    // Tenta primeiro abrir pelo diálogo nativo do Rust (se disponível)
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

    // Fallback: abre input de arquivo HTML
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

  async loadPdfBytes(arrayBuffer, fileName) {
    try {
      this.pdfBytes = arrayBuffer.slice(0);
      const loadingTask = window.pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer) });
      this.pdfDoc = await loadingTask.promise;
      this.totalPages = this.pdfDoc.numPages;
      this.currentPageNum = 1;
      this.modifications.clear();
      this.updateEditsCounter();

      // Atualiza interface
      this.dom.emptyState.classList.add('hidden');
      this.dom.pdfStage.classList.remove('hidden');
      this.dom.sidebarThumbnails.classList.remove('hidden');
      this.dom.textOverlay.classList.toggle('highlight-boxes', this.highlightBoxes);

      this.dom.btnSave.disabled = false;
      this.dom.btnSaveAs.disabled = false;
      this.dom.btnAddText.disabled = false;
      this.dom.inputPageNum.disabled = false;
      this.dom.inputPageNum.max = this.totalPages;
      this.dom.totalPagesSpan.textContent = this.totalPages;
      this.dom.fileInfo.textContent = fileName;
      this.dom.statusSeparator.classList.remove('hidden');

      await this.renderThumbnails();
      await this.renderCurrentPage();
    } catch (err) {
      console.error('Erro ao abrir PDF:', err);
      alert('Falha ao processar o arquivo PDF. Verifique se o arquivo não está corrompido ou protegido por senha.');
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
      const ctx = canvas.getContext('2d');

      await page.render({ canvasContext: ctx, viewport }).promise;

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

    this.dom.inputPageNum.value = this.currentPageNum;
    this.dom.btnPrevPage.disabled = this.currentPageNum <= 1;
    this.dom.btnNextPage.disabled = this.currentPageNum >= this.totalPages;

    // Atualiza miniatura ativa
    const thumbs = this.dom.thumbnailsContainer.querySelectorAll('.thumb-item');
    thumbs.forEach(t => t.classList.toggle('active', parseInt(t.dataset.page, 10) === this.currentPageNum));

    const page = await this.pdfDoc.getPage(this.currentPageNum);
    const viewport = page.getViewport({ scale: this.currentScale });

    // Configura canvas de alta fidelidade
    const outputScale = window.devicePixelRatio || 1;
    const canvas = this.dom.canvas;
    const ctx = canvas.getContext('2d');

    canvas.width = Math.floor(viewport.width * outputScale);
    canvas.height = Math.floor(viewport.height * outputScale);
    canvas.style.width = Math.floor(viewport.width) + 'px';
    canvas.style.height = Math.floor(viewport.height) + 'px';

    this.dom.pageWrapper.style.width = Math.floor(viewport.width) + 'px';
    this.dom.pageWrapper.style.height = Math.floor(viewport.height) + 'px';

    const transform = outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : null;
    const renderContext = {
      canvasContext: ctx,
      transform: transform,
      viewport: viewport
    };

    await page.render(renderContext).promise;

    // Extrai o conteúdo de texto para montar as caixas estilo Adobe
    const textContent = await page.getTextContent();
    this.buildTextOverlay(textContent, viewport, page);
  }

  buildTextOverlay(textContent, viewport, page) {
    const overlay = this.dom.textOverlay;
    overlay.innerHTML = '';
    this.hideFloatingToolbar();

    textContent.items.forEach((item, index) => {
      if (!item.str || item.str.trim() === '') return;

      const tx = item.transform; // [a, b, c, d, e, f] -> e = x, f = y (coordenadas PDF)
      const pdfX = tx[4];
      const pdfY = tx[5];
      
      // Converte coordenadas do PDF para coordenadas de tela do Viewport
      const [viewX, viewY] = viewport.convertToViewportPoint(pdfX, pdfY);
      
      // Cálculo do tamanho da fonte e dimensões
      const fontSize = Math.sqrt(tx[0] * tx[0] + tx[1] * tx[1]) * this.currentScale;
      const width = (item.width * this.currentScale) || (item.str.length * fontSize * 0.55);
      const height = fontSize * 1.2;
      const top = viewY - height * 0.85;

      const boxKey = `${this.currentPageNum}_${index}`;
      const savedMod = this.modifications.get(boxKey);

      const textBox = document.createElement('div');
      textBox.className = 'text-box';
      textBox.dataset.key = boxKey;
      textBox.dataset.index = index;
      textBox.dataset.original = item.str;
      textBox.dataset.pdfX = pdfX;
      textBox.dataset.pdfY = pdfY;
      textBox.dataset.pdfWidth = item.width;
      textBox.dataset.pdfHeight = item.height || (fontSize / this.currentScale);
      textBox.dataset.fontSize = fontSize / this.currentScale;

      textBox.style.left = `${Math.max(0, viewX)}px`;
      textBox.style.top = `${Math.max(0, top)}px`;
      textBox.style.width = `${Math.max(20, width + 4)}px`;
      textBox.style.minHeight = `${height}px`;
      textBox.style.fontSize = `${Math.round(fontSize)}px`;

      if (savedMod) {
        textBox.innerText = savedMod.newText;
        textBox.classList.add('modified');
        if (savedMod.fontSize) textBox.style.fontSize = `${savedMod.fontSize}px`;
        if (savedMod.color) textBox.style.color = savedMod.color;
        if (savedMod.fontFamily) textBox.style.fontFamily = savedMod.fontFamily;
      } else {
        textBox.innerText = item.str;
      }

      // Eventos de clique para edição estilo Adobe Acrobat
      textBox.addEventListener('click', (e) => {
        e.stopPropagation();
        this.selectBoxForEditing(textBox, item, pdfX, pdfY);
      });

      overlay.appendChild(textBox);
    });
  }

  selectBoxForEditing(element, item, pdfX, pdfY) {
    if (this.selectedBox && this.selectedBox.element === element) return;

    this.selectedBox = {
      element,
      item,
      key: element.dataset.key,
      pdfX: parseFloat(element.dataset.pdfX),
      pdfY: parseFloat(element.dataset.pdfY),
      pdfWidth: parseFloat(element.dataset.pdfWidth),
      pdfHeight: parseFloat(element.dataset.pdfHeight),
      originalText: element.dataset.original
    };

    element.contentEditable = 'true';
    element.classList.add('editing');
    element.focus();

    // Posiciona a barra de ferramentas flutuante acima da caixa
    const rect = element.getBoundingClientRect();
    const viewportRect = this.dom.viewportContainer.getBoundingClientRect();
    const toolbar = this.dom.floatingToolbar;

    toolbar.classList.remove('hidden');
    const toolbarTop = Math.max(10, rect.top - viewportRect.top - 46);
    const toolbarLeft = Math.max(10, rect.left - viewportRect.left);

    toolbar.style.top = `${toolbarTop}px`;
    toolbar.style.left = `${toolbarLeft}px`;

    // Sincroniza valores na barra flutuante
    const computedStyle = window.getComputedStyle(element);
    this.dom.fontSizeInput.value = parseInt(computedStyle.fontSize, 10) || 14;

    // Detecta modificação ao digitar
    const handleInput = () => {
      const newText = element.innerText;
      const isModified = newText !== element.dataset.original;
      
      if (isModified) {
        element.classList.add('modified');
        this.modifications.set(element.dataset.key, {
          pageNum: this.currentPageNum,
          originalText: element.dataset.original,
          newText: newText,
          pdfX: parseFloat(element.dataset.pdfX),
          pdfY: parseFloat(element.dataset.pdfY),
          pdfWidth: parseFloat(element.dataset.pdfWidth),
          pdfHeight: parseFloat(element.dataset.pdfHeight),
          fontSize: parseFloat(element.dataset.fontSize),
          color: this.dom.fontColorInput.value,
          fontFamily: this.dom.fontFamilySelect.value
        });
      } else {
        element.classList.remove('modified');
        this.modifications.delete(element.dataset.key);
      }
      this.updateEditsCounter();
    };

    element.oninput = handleInput;
    element.onblur = () => {
      element.contentEditable = 'false';
      element.classList.remove('editing');
    };
  }

  updateSelectedBoxData(data) {
    if (!this.selectedBox) return;
    const current = this.modifications.get(this.selectedBox.key) || {
      pageNum: this.currentPageNum,
      originalText: this.selectedBox.originalText,
      newText: this.selectedBox.element.innerText,
      pdfX: this.selectedBox.pdfX,
      pdfY: this.selectedBox.pdfY,
      pdfWidth: this.selectedBox.pdfWidth,
      pdfHeight: this.selectedBox.pdfHeight,
      fontSize: parseFloat(this.selectedBox.element.dataset.fontSize)
    };

    Object.assign(current, data);
    this.modifications.set(this.selectedBox.key, current);
    this.selectedBox.element.classList.add('modified');
    this.updateEditsCounter();
  }

  hideFloatingToolbar() {
    this.dom.floatingToolbar.classList.add('hidden');
    if (this.selectedBox) {
      this.selectedBox.element.contentEditable = 'false';
      this.selectedBox.element.classList.remove('editing');
      this.selectedBox = null;
    }
  }

  enableAddTextMode() {
    alert('Clique em qualquer lugar da página para inserir a nova caixa de texto.');
    const overlay = this.dom.textOverlay;
    
    const handleClick = (e) => {
      const rect = overlay.getBoundingClientRect();
      const clickX = e.clientX - rect.left;
      const clickY = e.clientY - rect.top;

      // Converte coordenadas de tela de volta para PDF
      const pdfX = clickX / this.currentScale;
      const pdfY = (rect.height - clickY) / this.currentScale;

      const newKey = `new_${Date.now()}`;
      const newBox = document.createElement('div');
      newBox.className = 'text-box modified';
      newBox.dataset.key = newKey;
      newBox.dataset.original = '';
      newBox.dataset.pdfX = pdfX;
      newBox.dataset.pdfY = pdfY;
      newBox.dataset.pdfWidth = 100;
      newBox.dataset.pdfHeight = 16;
      newBox.dataset.fontSize = 12;

      newBox.style.left = `${clickX}px`;
      newBox.style.top = `${clickY}px`;
      newBox.style.minWidth = '80px';
      newBox.style.minHeight = '20px';
      newBox.style.fontSize = '14px';
      newBox.innerText = 'Novo Texto';

      this.modifications.set(newKey, {
        pageNum: this.currentPageNum,
        originalText: '',
        newText: 'Novo Texto',
        pdfX: pdfX,
        pdfY: pdfY,
        pdfWidth: 100,
        pdfHeight: 16,
        fontSize: 12,
        isNew: true
      });

      newBox.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.selectBoxForEditing(newBox, null, pdfX, pdfY);
      });

      overlay.appendChild(newBox);
      this.selectBoxForEditing(newBox, null, pdfX, pdfY);
      this.updateEditsCounter();

      overlay.removeEventListener('click', handleClick);
    };

    overlay.addEventListener('click', handleClick, { once: true });
  }

  updateEditsCounter() {
    const count = this.modifications.size;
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

  /**
   * Salva e exporta o PDF com todas as modificações aplicadas em alta resolução vetorial
   */
  async savePdf(saveAs = false) {
    if (!this.pdfBytes) return;

    try {
      this.dom.btnSave.disabled = true;
      this.dom.btnSave.innerText = 'Salvando...';

      // 1. Carrega o documento com PDF-Lib para recompor os vetores e textos
      const { PDFDocument, rgb, StandardFonts } = window.PDFLib;
      const pdfDoc = await PDFDocument.load(this.pdfBytes);

      // Carrega fontes padrão universais (Garantia de nunca quebrar por falta de caracteres)
      const helveticaFont = await pdfDoc.embedFont(StandardFonts.Helvetica);
      const timesFont = await pdfDoc.embedFont(StandardFonts.TimesRoman);
      const courierFont = await pdfDoc.embedFont(StandardFonts.Courier);

      const fontMap = {
        'Helvetica': helveticaFont,
        'TimesRoman': timesFont,
        'Courier': courierFont
      };

      // 2. Aplica as modificações página por página
      for (const [key, mod] of this.modifications.entries()) {
        const page = pdfDoc.getPage(mod.pageNum - 1);
        const { width: pageWidth, height: pageHeight } = page.getSize();

        const x = mod.pdfX;
        const y = mod.pdfY;
        const w = mod.pdfWidth || 50;
        const h = mod.pdfHeight || 14;

        // Se o texto foi editado ou apagado, cobre o texto original com fundo branco preciso
        if (!mod.isNew) {
          page.drawRectangle({
            x: Math.max(0, x - 1),
            y: Math.max(0, y - 2),
            width: w + 4,
            height: h + 4,
            color: rgb(1, 1, 1), // Branco opaco para cobrir o texto anterior
            borderWidth: 0
          });
        }

        // Desenha o novo texto se houver conteúdo
        if (mod.newText && mod.newText.trim() !== '' && !mod.deleted) {
          const selectedFont = fontMap[mod.fontFamily] || helveticaFont;
          const fontSize = mod.fontSize || 12;

          // Processamento de cor HEX -> RGB
          let textColor = rgb(0, 0, 0);
          if (mod.color && mod.color.startsWith('#')) {
            const r = parseInt(mod.color.slice(1, 3), 16) / 255;
            const g = parseInt(mod.color.slice(3, 5), 16) / 255;
            const b = parseInt(mod.color.slice(5, 7), 16) / 255;
            textColor = rgb(r, g, b);
          }

          page.drawText(mod.newText, {
            x: x,
            y: y,
            size: fontSize,
            font: selectedFont,
            color: textColor
          });
        }
      }

      // 3. Serializa o novo PDF
      const modifiedBytes = await pdfDoc.save();

      // 4. Envia para o backend Rust para persistência nativa ou diálogo do Windows
      let savedViaBackend = false;
      try {
        const base64Data = btoa(
          new Uint8Array(modifiedBytes).reduce((data, byte) => data + String.fromCharCode(byte), '')
        );

        const endpoint = saveAs ? '/api/save-as-dialog' : '/api/save-pdf';
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            filePath: this.currentFilePath,
            base64Data: base64Data,
            name: this.currentFilePath ? this.currentFilePath.replace(/\\/g, '/').split('/').pop() : 'documento_editado.pdf'
          })
        });

        if (res.ok) {
          const respData = await res.json();
          if (respData.success) {
            savedViaBackend = true;
            alert(`PDF salvo com sucesso!\nCaminho: ${respData.path || 'Salvo no disco'}`);
          }
        }
      } catch (e) {
        console.log('Backend não respondeu ao salvamento direto, acionando download:', e);
      }

      // Se não salvou pelo backend nativo, aciona o download nativo do navegador
      if (!savedViaBackend) {
        const blob = new Blob([modifiedBytes], { type: 'application/pdf' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        const currentName = this.currentFilePath ? this.currentFilePath.split(/[\\/]/).pop() : 'documento.pdf';
        a.download = currentName.replace('.pdf', '_editado.pdf');
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      }

      // Atualiza o buffer original para refletir o novo estado
      this.pdfBytes = modifiedBytes.buffer;
      this.modifications.clear();
      this.updateEditsCounter();
      await this.renderCurrentPage();

    } catch (err) {
      console.error('Erro ao salvar PDF:', err);
      alert('Erro ao salvar o PDF: ' + err.message);
    } finally {
      this.dom.btnSave.disabled = false;
      this.dom.btnSave.innerText = '💾 Salvar';
    }
  }
}

// Inicializa a aplicação ao carregar a página
window.addEventListener('DOMContentLoaded', () => {
  window.pdfEditor = new PdfClawEditor();
});
