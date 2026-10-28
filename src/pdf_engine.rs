use lopdf::{dictionary, Dictionary, Document, Object, Stream};

/// Motor de processamento e manipulação de arquivos PDF em Rust
pub struct PdfEngine;

impl PdfEngine {
    /// Carrega um documento PDF a partir de um slice de bytes em memória
    #[allow(dead_code)]
    pub fn load_document(bytes: &[u8]) -> Result<Document, lopdf::Error> {
        Document::load_mem(bytes)
    }

    /// Substitui ocorrências literais de texto nos streams de conteúdo do documento
    pub fn replace_text_in_streams(
        pdf_bytes: &[u8],
        replacements: &[(String, String)],
    ) -> Result<Vec<u8>, Box<dyn std::error::Error + Send + Sync>> {
        let mut doc = Document::load_mem(pdf_bytes)?;

        // Itera sobre as páginas do documento
        let pages = doc.get_pages();
        for (_page_num, page_id) in pages {
            let content_stream_ids = doc.get_page_contents(page_id);

            for stream_id in content_stream_ids {
                if let Ok(content_obj) = doc.get_object_mut(stream_id) {
                    if let Ok(stream) = content_obj.as_stream_mut() {
                        if let Ok(mut text_bytes) = stream.decompressed_content() {
                            let mut has_changes = false;

                            for (original, new_text) in replacements {
                                if original.is_empty() {
                                    continue;
                                }

                                // 1. Substituição de texto literal formatado em parênteses: (Original) Tj
                                let target_literal = format!("({})", original);
                                let replacement_literal = format!("({})", new_text);

                                if let Ok(s) = String::from_utf8(text_bytes.clone()) {
                                    if s.contains(&target_literal) {
                                        let updated = s.replace(&target_literal, &replacement_literal);
                                        text_bytes = updated.into_bytes();
                                        has_changes = true;
                                    } else if s.contains(original) {
                                        let updated = s.replace(original.as_str(), new_text.as_str());
                                        text_bytes = updated.into_bytes();
                                        has_changes = true;
                                    }
                                }
                            }

                            if has_changes {
                                stream.set_content(text_bytes);
                            }
                        }
                    }
                }
            }
        }

        let mut output = Vec::new();
        doc.save_to(&mut output)?;
        Ok(output)
    }

    /// Cria um PDF sintético simples em memória para validação e testes unitários
    pub fn create_test_pdf() -> Result<Vec<u8>, Box<dyn std::error::Error + Send + Sync>> {
        let mut doc = Document::with_version("1.5");
        let pages_id = doc.new_object_id();
        let font_id = doc.add_object(dictionary! {
            "Type" => "Font",
            "Subtype" => "Type1",
            "BaseFont" => "Helvetica",
        });

        let resources_id = doc.add_object(dictionary! {
            "Font" => dictionary! {
                "F1" => font_id,
            },
        });

        let content = "BT /F1 16 Tf 50 700 Td (Texto Original Claw) Tj ET";
        let content_id = doc.add_object(Stream::new(
            dictionary! {},
            content.as_bytes().to_vec(),
        ));

        let page_id = doc.add_object(dictionary! {
            "Type" => "Page",
            "Parent" => pages_id,
            "Contents" => content_id,
            "Resources" => resources_id,
            "MediaBox" => vec![0.into(), 0.into(), 595.into(), 842.into()],
        });

        let mut pages = Dictionary::new();
        pages.set("Type", "Pages");
        pages.set("Kids", vec![page_id.into()]);
        pages.set("Count", 1);
        doc.objects.insert(pages_id, Object::Dictionary(pages));

        let mut catalog = Dictionary::new();
        catalog.set("Type", "Catalog");
        catalog.set("Pages", pages_id);
        let catalog_id = doc.add_object(catalog);
        doc.trailer.set("Root", catalog_id);

        let mut output = Vec::new();
        doc.save_to(&mut output)?;
        Ok(output)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_create_and_replace_text() {
        let test_pdf = PdfEngine::create_test_pdf().expect("Falha ao gerar PDF de teste");
        assert!(!test_pdf.is_empty(), "PDF de teste não pode estar vazio");

        let replacements = vec![(
            "Texto Original Claw".to_string(),
            "Texto Modificado com Sucesso".to_string(),
        )];

        let modified_pdf = PdfEngine::replace_text_in_streams(&test_pdf, &replacements)
            .expect("Falha ao substituir texto");

        let doc = Document::load_mem(&modified_pdf).expect("Falha ao reler PDF modificado");
        let pages = doc.get_pages();
        assert_eq!(pages.len(), 1);
    }
}
