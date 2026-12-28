pub mod capability_gate;
pub mod depth_gate;
pub mod log_digest;
pub mod packer;
pub mod rrf;
pub mod tokenizer;

use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub fn load_tokenizer_json(raw_json: &str) -> Result<JsValue, JsValue> {
    let info = tokenizer::load_tokenizer_json(raw_json).map_err(|e| JsValue::from_str(&e))?;
    serde_wasm_bindgen::to_value(&info).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn clear_tokenizer() {
    tokenizer::clear_tokenizer();
}

#[wasm_bindgen]
pub fn active_tokenizer_info() -> Result<JsValue, JsValue> {
    let info = tokenizer::active_tokenizer_info();
    serde_wasm_bindgen::to_value(&info).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn count_tokens(text: &str) -> usize {
    tokenizer::count_tokens(text)
}

#[wasm_bindgen]
pub fn truncate_to_tokens(text: &str, max_tokens: usize, marker: &str) -> String {
    tokenizer::truncate_to_tokens(text, max_tokens, marker)
}

#[wasm_bindgen]
pub fn pack_context(request: JsValue) -> Result<JsValue, JsValue> {
    let req: packer::PackRequest =
        serde_wasm_bindgen::from_value(request).map_err(|e| JsValue::from_str(&e.to_string()))?;
    let res = packer::pack_context(req);
    serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn fuse_rrf(request: JsValue) -> Result<JsValue, JsValue> {
    let req: rrf::RrfRequest =
        serde_wasm_bindgen::from_value(request).map_err(|e| JsValue::from_str(&e.to_string()))?;
    let res = rrf::fuse_rrf(req);
    serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn gate_capabilities(request: JsValue) -> Result<JsValue, JsValue> {
    let req: capability_gate::CapabilityGateRequest =
        serde_wasm_bindgen::from_value(request).map_err(|e| JsValue::from_str(&e.to_string()))?;
    let res = capability_gate::gate_capabilities(req);
    serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn validate_rlm_query(request: JsValue) -> Result<JsValue, JsValue> {
    let req: depth_gate::DepthGateRequest =
        serde_wasm_bindgen::from_value(request).map_err(|e| JsValue::from_str(&e.to_string()))?;
    let res = depth_gate::validate_rlm_query(req);
    serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn cap_rlm_output(text: &str, max_tokens: Option<usize>) -> Result<JsValue, JsValue> {
    let res = depth_gate::cap_rlm_output(text, max_tokens);
    serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn digest_log(request: JsValue) -> Result<JsValue, JsValue> {
    let req: log_digest::LogDigestRequest =
        serde_wasm_bindgen::from_value(request).map_err(|e| JsValue::from_str(&e.to_string()))?;
    let res = log_digest::digest_log(req);
    serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
}
