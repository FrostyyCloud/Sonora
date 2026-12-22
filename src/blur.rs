// Capas borradas prontas. Borrar na tela custa placa de vídeo a cada quadro; aqui borra uma vez e guarda.
use crate::api::{image_bytes, img_cache_path};
use crate::store::*;
use axum::{
    extract::{Query, State as St},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
};
use std::{collections::HashMap, fs, io::Cursor, sync::Arc};

/// Diminui, borra, puxa a cor e devolve um JPEG pequeno e liso. `sigma` vale na imagem já diminuída.
fn soften(raw: &[u8], width: u32, sigma: f32, sat: f32) -> Option<Vec<u8>> {
    use image::imageops::FilterType::{CatmullRom, Triangle};
    let small = image::load_from_memory(raw).ok()?.resize(width, width, Triangle);
    let mut im = image::DynamicImage::ImageRgb8(small.to_rgb8());
    if sigma > 0.05 { im = im.fast_blur(sigma); }
    if width < 192 { im = im.resize(192, 192, CatmullRom); } // esticar daqui em diante não mostra quadradinhos
    let mut rgb = im.to_rgb8();
    for p in rgb.pixels_mut() {
        let [r, g, b] = p.0.map(f32::from);
        let l = 0.213 * r + 0.715 * g + 0.072 * b;
        p.0 = [r, g, b].map(|c| (l + (c - l) * sat).clamp(0.0, 255.0) as u8);
    }
    let mut out = Cursor::new(vec![]);
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 90).encode_image(&rgb).ok()?;
    Some(out.into_inner())
}

pub async fn get(St(st): St<Arc<State>>, Query(q): Query<HashMap<String, String>>) -> Response {
    let u = q.get("u").cloned().unwrap_or_default();
    let num = |k: &str, d: f32, a: f32, b: f32| q.get(k).and_then(|v| v.parse::<f32>().ok()).filter(|v| v.is_finite()).unwrap_or(d).clamp(a, b);
    let (w, sigma, sat) = (num("w", 64.0, 32.0, 960.0) as u32, num("b", 2.5, 0.0, 40.0), num("s", 1.7, 0.0, 3.0));
    let answer = |b: Vec<u8>| ([(header::CONTENT_TYPE, "image/jpeg"), (header::CACHE_CONTROL, "max-age=604800")], b).into_response();
    let cache = img_cache_path(&st.root, &format!("blur:{w}:{sigma:.2}:{sat:.2}:{}", u.split("=w").next().unwrap_or(&u)));
    if let Ok(b) = fs::read(&cache) { return answer(b); }
    let Some(raw) = image_bytes(&st, &u).await else { return StatusCode::NOT_FOUND.into_response() };
    match tokio::task::spawn_blocking(move || soften(&raw, w, sigma, sat)).await.ok().flatten() {
        Some(b) => { let _ = fs::write(&cache, &b); answer(b) }
        None => StatusCode::UNSUPPORTED_MEDIA_TYPE.into_response(),
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn borra_e_encolhe() {
        let im = image::RgbImage::from_fn(300, 200, |x, _| if x < 150 { image::Rgb([200, 40, 40]) } else { image::Rgb([20, 20, 90]) });
        let mut png = std::io::Cursor::new(vec![]);
        im.write_to(&mut png, image::ImageFormat::Png).unwrap();
        let out = super::soften(png.get_ref(), 64, 2.5, 1.7).unwrap();
        let r = image::load_from_memory(&out).unwrap();
        assert!(r.width() == 192 && r.height().abs_diff(128) <= 1); // o arredondamento pode dar 1 ponto
        assert!(out.len() < 20_000);
        assert!(super::soften(b"nada", 64, 2.0, 1.0).is_none());
    }
}
