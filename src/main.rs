mod pdf_engine;

use axum::{
    extract::Json,
    http::StatusCode,
    response::IntoResponse,
    routing::{get, post},
    Router,
};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::{Deserialize, Serialize};
use std::{net::SocketAddr, path::PathBuf};
use tower_http::{cors::CorsLayer, services::ServeDir};
use tracing::{error, info};

#[derive(Serialize)]
struct StatusResponse {
    status: &'static str,
    version: &'static str,
    engine: &'static str,
}

#[derive(Serialize)]
struct FileDialogResponse {
    success: bool,
    path: Option<String>,
    name: Option<String>,
    base64: Option<String>,
    error: Option<String>,
}

#[derive(Deserialize)]
struct SavePdfRequest {
    #[serde(rename = "filePath")]
    file_path: Option<String>,
    #[serde(rename = "base64Data")]
    base64_data: String,
    name: Option<String>,
}

#[derive(Serialize)]
struct SaveResponse {
    success: bool,
    path: Option<String>,
    error: Option<String>,
}

#[derive(Deserialize)]
struct ReplaceTextRequest {
    #[serde(rename = "base64Pdf")]
    base64_pdf: String,
    replacements: Vec<ReplacementItem>,
}

#[derive(Deserialize)]
struct ReplacementItem {
    original: String,
    #[serde(rename = "newText")]
    new_text: String,
}

#[derive(Serialize)]
struct ReplaceTextResponse {
    success: bool,
    #[serde(rename = "modifiedPdfBase64")]
    modified_pdf_base64: Option<String>,
    error: Option<String>,
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt::init();

    // Localização resiliente da pasta static
    let exe_dir = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|p| p.to_path_buf()))
        .unwrap_or_else(|| PathBuf::from("."));

    let static_dir = if PathBuf::from("static").exists() {
        PathBuf::from("static")
    } else if exe_dir.join("static").exists() {
        exe_dir.join("static")
    } else if exe_dir.join("../../static").exists() {
        exe_dir.join("../../static")
    } else if PathBuf::from("pdf-claw-editor/static").exists() {
        PathBuf::from("pdf-claw-editor/static")
    } else {
        PathBuf::from("static")
    };

    info!("Diretório static resolvido para: {:?}", static_dir);

    let app = Router::new()
        .route("/api/status", get(api_status))
        .route("/api/open-file-dialog", post(api_open_file_dialog))
        .route("/api/save-as-dialog", post(api_save_as_dialog))
        .route("/api/save-pdf", post(api_save_pdf))
        .route("/api/replace-text", post(api_replace_text))
        .fallback_service(ServeDir::new(static_dir).append_index_html_on_directories(true))
        .layer(CorsLayer::permissive());

    let port = 3789;
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let url = format!("http://{}", addr);

    info!("⚡ PDF Claw Editor inicializado com sucesso!");
    info!("🌐 Servidor rodando em: {}", url);
    println!("\n=======================================================");
    println!("  🚀 PDF CLAW EDITOR (Rust + Axum/Tauri Core)");
    println!("  🌐 Interface disponível em: {}", url);
    println!("  💡 Pressione Ctrl+C para encerrar.");
    println!("=======================================================\n");

    // Abre automaticamente no navegador padrão do usuário via comando nativo
    let _ = std::process::Command::new("cmd")
        .args(["/c", "start", &url])
        .spawn();

    let listener = match tokio::net::TcpListener::bind(addr).await {
        Ok(l) => l,
        Err(e) => {
            error!("Erro ao fazer bind na porta {}: {}", port, e);
            eprintln!("Erro ao iniciar servidor na porta {}: {}", port, e);
            return;
        }
    };

    if let Err(e) = axum::serve(listener, app).await {
        error!("Erro no servidor axum: {}", e);
    }
}

async fn api_status() -> impl IntoResponse {
    Json(StatusResponse {
        status: "ok",
        version: "0.1.0",
        engine: "lopdf + rust + axum",
    })
}

async fn api_open_file_dialog() -> impl IntoResponse {
    let picked = tokio::task::spawn_blocking(|| {
        rfd::FileDialog::new()
            .add_filter("Arquivos PDF", &["pdf"])
            .set_title("Selecione o PDF para editar")
            .pick_file()
    })
    .await
    .unwrap_or(None);

    if let Some(path) = picked {
        match std::fs::read(&path) {
            Ok(bytes) => {
                let encoded = BASE64.encode(&bytes);
                let file_name = path
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("documento.pdf")
                    .to_string();

                Json(FileDialogResponse {
                    success: true,
                    path: Some(path.to_string_lossy().to_string()),
                    name: Some(file_name),
                    base64: Some(encoded),
                    error: None,
                })
            }
            Err(e) => Json(FileDialogResponse {
                success: false,
                path: None,
                name: None,
                base64: None,
                error: Some(format!("Erro ao ler arquivo: {}", e)),
            }),
        }
    } else {
        Json(FileDialogResponse {
            success: false,
            path: None,
            name: None,
            base64: None,
            error: Some("Seleção cancelada pelo usuário".to_string()),
        })
    }
}

async fn api_save_as_dialog(Json(payload): Json<SavePdfRequest>) -> impl IntoResponse {
    let default_name = payload.name.unwrap_or_else(|| "documento_editado.pdf".to_string());

    let picked = tokio::task::spawn_blocking(move || {
        rfd::FileDialog::new()
            .add_filter("Arquivos PDF", &["pdf"])
            .set_title("Salvar PDF Como...")
            .set_file_name(&default_name)
            .save_file()
    })
    .await
    .unwrap_or(None);

    if let Some(path) = picked {
        match BASE64.decode(&payload.base64_data) {
            Ok(bytes) => match std::fs::write(&path, bytes) {
                Ok(_) => Json(SaveResponse {
                    success: true,
                    path: Some(path.to_string_lossy().to_string()),
                    error: None,
                }),
                Err(e) => Json(SaveResponse {
                    success: false,
                    path: None,
                    error: Some(format!("Erro ao gravar arquivo: {}", e)),
                }),
            },
            Err(e) => Json(SaveResponse {
                success: false,
                path: None,
                error: Some(format!("Erro ao decodificar Base64: {}", e)),
            }),
        }
    } else {
        Json(SaveResponse {
            success: false,
            path: None,
            error: Some("Salvamento cancelado".to_string()),
        })
    }
}

async fn api_save_pdf(Json(payload): Json<SavePdfRequest>) -> impl IntoResponse {
    let target_path = match payload.file_path {
        Some(ref p) if std::path::Path::new(p).is_absolute() => PathBuf::from(p),
        _ => {
            return api_save_as_dialog(Json(payload)).await.into_response();
        }
    };

    match BASE64.decode(&payload.base64_data) {
        Ok(bytes) => match std::fs::write(&target_path, bytes) {
            Ok(_) => (
                StatusCode::OK,
                Json(SaveResponse {
                    success: true,
                    path: Some(target_path.to_string_lossy().to_string()),
                    error: None,
                }),
            )
                .into_response(),
            Err(e) => (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(SaveResponse {
                    success: false,
                    path: None,
                    error: Some(format!("Erro ao escrever arquivo: {}", e)),
                }),
            )
                .into_response(),
        },
        Err(e) => (
            StatusCode::BAD_REQUEST,
            Json(SaveResponse {
                success: false,
                path: None,
                error: Some(format!("Base64 inválido: {}", e)),
            }),
        )
            .into_response(),
    }
}

async fn api_replace_text(Json(payload): Json<ReplaceTextRequest>) -> impl IntoResponse {
    let bytes = match BASE64.decode(&payload.base64_pdf) {
        Ok(b) => b,
        Err(e) => {
            return Json(ReplaceTextResponse {
                success: false,
                modified_pdf_base64: None,
                error: Some(format!("Base64 inválido: {}", e)),
            })
        }
    };

    let replacements: Vec<(String, String)> = payload
        .replacements
        .into_iter()
        .map(|r| (r.original, r.new_text))
        .collect();

    match pdf_engine::PdfEngine::replace_text_in_streams(&bytes, &replacements) {
        Ok(modified_bytes) => {
            let encoded = BASE64.encode(&modified_bytes);
            Json(ReplaceTextResponse {
                success: true,
                modified_pdf_base64: Some(encoded),
                error: None,
            })
        }
        Err(e) => Json(ReplaceTextResponse {
            success: false,
            modified_pdf_base64: None,
            error: Some(format!("Erro ao substituir texto no PDF: {}", e)),
        }),
    }
}
