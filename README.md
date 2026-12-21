# 📑 PDF Claw Editor

<div align="center">

[![Rust](https://img.shields.io/badge/Rust-1.75%2B-orange.svg?logo=rust&logoColor=white)](https://www.rust-lang.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/Platform-Windows%20%7C%20Linux%20%7C%20macOS-lightgrey.svg)]()
[![RAM Usage](https://img.shields.io/badge/RAM_Idle-%3C_5MB-brightgreen.svg)]()
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](https://github.com/)

**Um editor de PDF desktop ultraleve, seguro e de alto desempenho construído em Rust.**  
*Edição de textos no estilo Adobe Acrobat: rápido, direto no documento e sem travar o computador.*

[Recursos](#-recursos-principais) •
[Como Executar](#-como-executar) •
[Como Usar](#-guia-de-uso) •
[Arquitetura](#-arquitetura-do-projeto) •
[English Guide](#-english-overview)

</div>

---

## 💡 Por que o PDF Claw Editor?

Editores de PDF tradicionais são conhecidos por serem pesados, caros, cheios de recursos desnecessários e lentos (muitas vezes consumindo 300MB a 1GB de memória RAM com Electron ou suítes proprietárias).

O **PDF Claw Editor** foi desenvolvido para resolver uma dor simples com máxima eficiência:
> **"Subir um PDF, clicar no texto que precisa mudar, editar estilo Adobe, salvar e exportar."**

Tudo isso rodando sobre um motor nativo em **Rust** que consome **menos de 5MB de RAM** em repouso e processa os arquivos 100% localmente na sua máquina.

---

## ⚡ Recursos Principais

- ✏️ **Edição Direta Estilo Adobe**: Detecta as caixas de texto (*bounding boxes*) da página automaticamente. Basta clicar em qualquer texto e digitar a alteração.
- 🪶 **Ultraleve & Instantâneo**: Desenvolvido em Rust (Axum + `lopdf`). Inicializa em menos de 0.2 segundos com consumo insignificante de CPU e memória.
- 📐 **Preservação Vetorial Absoluta**: Mantém imagens, linhas, tabelas, gráficos vetoriais e a diagramação original intactos.
- 🔤 **Substituição Inteligente de Fontes**: PDFs frequentemente possuem fontes *subsetted* (incompletas). O editor faz fallback suave para fontes universais padrão (Helvetica, Times, Courier), garantindo que novos caracteres nunca quebrem a renderização.
- 🎨 **Barra de Formatação Flutuante**: Altere tamanho da fonte, cor e família tipográfica da caixa selecionada com um clique.
- ➕ **Adicionar Novos Textos**: Clique em "Novo Texto" e posicione novas caixas em qualquer coordenada da folha.
- 🔒 **100% Offline & Seguro**: Nenhum dado é enviado para servidores externos ou nuvem. Total privacidade para documentos confidenciais.
- 📂 **Diálogos Nativos do Sistema**: Integração com o Windows Explorer para escolher arquivos e salvar com diálogos nativos.

---

## 🚀 Como Executar

### Pré-requisitos
- [Rust & Cargo](https://rustup.rs/) instalados.

### 1. Inicialização Rápida no Windows (1 Clique)
Basta dar um duplo clique no arquivo:
```cmd
iniciar-editor-PDF.bat
```

### 2. Via Linha de Comando (Qualquer Sistema)
Clone o repositório e execute:
```bash
# Entrar na pasta do projeto
cd pdf-claw-editor

# Executar em modo desenvolvimento
cargo run

# Ou compilar o binário otimizado para produção
cargo run --release
```

O aplicativo iniciará o motor Rust na porta `3789` e abrirá a interface visual automaticamente no seu navegador padrão.

---

## 📖 Guia de Uso

```
  +------------------------------------------------------------------------+
  | [📑 ClawPDF] [📂 Abrir] [💾 Salvar] [📥 Salvar Como] | Zoom | Páginas  |
  +------------------------------------------------------------------------+
  |  +------------+  +--------------------------------------------------+  |
  |  | Miniaturas |  |                                                  |  |
  |  |   [ Pág 1] |  |   Título do Documento                            |  |
  |  |   [ Pág 2] |  |   +--------------------------------------------+ |  |
  |  |   [ Pág 3] |  |   | [Texto clicável para edição estilo Adobe]  | |  |
  |  |            |  |   +--------------------------------------------+ |  |
  |  |            |  |                                                  |  |
  |  +------------+  +--------------------------------------------------+  |
  +------------------------------------------------------------------------+
  | Status: Backend Rust Conectado • 0 alterações pendentes                 |
  +------------------------------------------------------------------------+
```

1. **Abrir PDF**:
   - Clique em **"Abrir PDF"** ou arraste e solte o arquivo em qualquer lugar da tela.
2. **Editar Texto**:
   - As caixas de texto existentes serão destacadas suavemente.
   - Dê um clique sobre o texto desejado e digite a alteração.
   - Ajuste tamanho, cor ou fonte na barra flutuante que aparece acima da caixa.
3. **Novo Texto**:
   - Clique em **"➕ Novo Texto"** na barra superior e clique no ponto da folha onde deseja escrever.
4. **Salvar / Exportar**:
   - Clique em **"💾 Salvar"** para sobrescrever o arquivo original com segurança.
   - Ou clique em **"📥 Salvar Como..."** para escolher um novo nome e pasta de destino.

---

## 🏗️ Arquitetura do Projeto

O projeto utiliza uma arquitetura híbrida de alto desempenho:
1. **Core / Backend (Rust)**:
   - `lopdf`: Manipulação e parsing de objetos PDF, fluxos de conteúdo de páginas e operadores `Tj`/`TJ`.
   - `axum` + `tokio`: Servidor HTTP assíncrono ultrarrápido para IPC e API local.
   - `rfd`: Diálogos nativos de arquivos do sistema operacional.
2. **Frontend / Engine de Renderização**:
   - `PDF.js` (Mozilla): Renderização Canvas de alta resolução com suporte a HiDPI / Retina.
   - `TextLayer Interativo`: Mapeamento das coordenadas vetoriais do PDF para elementos HTML editáveis.
   - `PDF-Lib`: Recomposição vetorial na exportação com fontes padrão universais.

### Estrutura de Diretórios
```
pdf-claw-editor/
├── Cargo.toml                  # Configuração de dependências Rust
├── LICENSE                     # Licença MIT
├── README.md                   # Documentação do projeto
├── iniciar-editor-PDF.bat          # Launcher rápido para Windows
├── src/
│   ├── main.rs                 # Servidor Axum e rotas IPC
│   └── pdf_engine.rs           # Motor de manipulação de PDF em Rust
└── static/
    ├── index.html              # Layout da interface do editor
    ├── style.css               # Design System Slate Dark (sem roxo)
    ├── app.js                  # Lógica de edição in-place e eventos
    └── vendor/
        ├── pdf.min.js          # Core do Mozilla PDF.js
        ├── pdf.worker.min.js   # Web Worker assíncrono
        └── pdf-lib.min.js      # Composição e serialização vetorial
```

---

## 🧪 Testes Unitários

Para rodar os testes da engine de PDF em Rust:
```bash
cargo test
```

---

## 🌐 English Overview

**PDF Claw Editor** is an ultra-lightweight, high-performance desktop PDF editor built with **Rust**.
- **Adobe-Style Text Editing**: Automatically detects text boxes in your PDF and lets you edit text directly on the page.
- **Ultra Low Footprint**: Uses less than 5MB of RAM idle (unlike heavyweight 300MB+ Electron apps).
- **Zero Cloud / 100% Private**: Runs entirely locally on your machine.
- **Smart Font Fallback**: Replaces subsetted fonts seamlessly with universal standards (Helvetica, Times, Courier) to prevent rendering glitches.
- **Vector Preservation**: Keeps original layout, images, and graphics intact.

### Running with Cargo:
```bash
git clone https://github.com/your-username/pdf-claw-editor.git
cd pdf-claw-editor
cargo run --release
```

---

## 📄 Licença

Distribuído sob a licença **MIT**. Consulte o arquivo [LICENSE](LICENSE) para mais informações.
