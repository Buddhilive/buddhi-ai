pub mod capability_gate;
pub mod cheatsheet;
pub mod classroom_fsm;
pub mod classroom_mastery;
pub mod classroom_router;
pub mod depth_gate;
pub mod log_digest;
pub mod mem0;
pub mod memgpt;
pub mod memento;
pub mod packer;
pub mod rrf;
pub mod skill_eval;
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

// ---- MemGPT Unified Kernel Exports ----

#[wasm_bindgen]
pub fn format_core_memory_xml(blocks: JsValue) -> Result<String, JsValue> {
    let parsed: Vec<memgpt::CoreBlockInput> =
        serde_wasm_bindgen::from_value(blocks).map_err(|e| JsValue::from_str(&e.to_string()))?;
    Ok(memgpt::format_core_memory_xml(&parsed))
}

#[wasm_bindgen]
pub fn apply_core_memory_mutation(
    current: &str,
    char_limit: usize,
    op: &str,
    new_content: &str,
    old_content: Option<String>,
) -> Result<JsValue, JsValue> {
    let res = memgpt::apply_core_memory_mutation(
        current,
        char_limit,
        op,
        new_content,
        old_content.as_deref(),
    );
    serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn compute_context_budget(request: JsValue) -> Result<JsValue, JsValue> {
    let req: memgpt::ContextBudgetRequest =
        serde_wasm_bindgen::from_value(request).map_err(|e| JsValue::from_str(&e.to_string()))?;
    let res = memgpt::compute_context_budget(req);
    serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn resolve_memgpt_mode(model_id: &str) -> String {
    memgpt::resolve_memgpt_mode(model_id)
}

#[wasm_bindgen]
pub fn parse_memgpt_tool_calls(raw: &str) -> Result<JsValue, JsValue> {
    let res = memgpt::parse_memgpt_tool_calls(raw);
    serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn format_tool_results_observation(results: JsValue) -> Result<String, JsValue> {
    let parsed: Vec<memgpt::MemGptToolResultInput> =
        serde_wasm_bindgen::from_value(results).map_err(|e| JsValue::from_str(&e.to_string()))?;
    Ok(memgpt::format_tool_results_observation(&parsed))
}

#[wasm_bindgen]
pub fn extract_salient_fact_heuristic(user_prompt: &str) -> Option<String> {
    memgpt::extract_salient_fact_heuristic(user_prompt)
}

// ---- Mem0 Unified Kernel Exports ----

#[wasm_bindgen]
pub fn safe_parse_json_object(raw: &str) -> Result<JsValue, JsValue> {
    match mem0::safe_parse_json_object(raw) {
        Some(v) => serde_wasm_bindgen::to_value(&v).map_err(|e| JsValue::from_str(&e.to_string())),
        None => Ok(JsValue::NULL),
    }
}

#[wasm_bindgen]
pub fn normalize_entity_name(name: &str) -> String {
    mem0::normalize_entity_name(name)
}

#[wasm_bindgen]
pub fn normalize_relation(relation: &str) -> String {
    mem0::normalize_relation(relation)
}

#[wasm_bindgen]
pub fn parse_mem0_pass1(raw: &str) -> Result<JsValue, JsValue> {
    let res = mem0::parse_mem0_pass1(raw);
    serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn normalize_mem0_pass1(obj: JsValue) -> Result<JsValue, JsValue> {
    let parsed: Option<serde_json::Value> =
        serde_wasm_bindgen::from_value(obj).unwrap_or(None);
    let res = mem0::normalize_mem0_pass1(parsed.as_ref());
    serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn parse_mem0_pass2(raw: &str) -> Result<JsValue, JsValue> {
    let res = mem0::parse_mem0_pass2(raw);
    serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn normalize_mem0_pass2(obj: JsValue) -> Result<JsValue, JsValue> {
    let parsed: Option<serde_json::Value> =
        serde_wasm_bindgen::from_value(obj).unwrap_or(None);
    let res = mem0::normalize_mem0_pass2(parsed.as_ref());
    serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn reconcile_mem0_deterministic(request: JsValue) -> Result<JsValue, JsValue> {
    let req: mem0::Mem0DeterministicReconcileRequest =
        serde_wasm_bindgen::from_value(request).map_err(|e| JsValue::from_str(&e.to_string()))?;
    let res = mem0::reconcile_mem0_deterministic(req);
    serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn compute_salience(request: JsValue) -> Result<f64, JsValue> {
    let req: mem0::SalienceRequest =
        serde_wasm_bindgen::from_value(request).map_err(|e| JsValue::from_str(&e.to_string()))?;
    Ok(mem0::compute_salience(req))
}

// ---- Test-Time Learning (Dynamic Cheatsheet + Memento + SkillNet) Exports ----

#[wasm_bindgen]
pub fn sanitize_and_cap_cheatsheet(request: JsValue) -> Result<JsValue, JsValue> {
    let req: cheatsheet::CheatsheetSanitizeRequest =
        serde_wasm_bindgen::from_value(request).map_err(|e| JsValue::from_str(&e.to_string()))?;
    let res = cheatsheet::sanitize_and_cap_cheatsheet(req);
    serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn build_curator_input(request: JsValue) -> Result<JsValue, JsValue> {
    let req: cheatsheet::CuratorInputRequest =
        serde_wasm_bindgen::from_value(request).map_err(|e| JsValue::from_str(&e.to_string()))?;
    let res = cheatsheet::build_curator_input(req);
    serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn normalize_error_signature(raw: &str) -> String {
    memento::normalize_error_signature(raw)
}

#[wasm_bindgen]
pub fn select_memento_cases(request: JsValue) -> Result<JsValue, JsValue> {
    let req: memento::MementoSelectRequest =
        serde_wasm_bindgen::from_value(request).map_err(|e| JsValue::from_str(&e.to_string()))?;
    let res = memento::select_memento_cases(req);
    serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn evaluate_skill_candidate(request: JsValue) -> Result<JsValue, JsValue> {
    let req: skill_eval::SkillEvalRequest =
        serde_wasm_bindgen::from_value(request).map_err(|e| JsValue::from_str(&e.to_string()))?;
    let res = skill_eval::evaluate_skill_candidate(req);
    serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn render_promoted_skill_md(request: JsValue) -> Result<JsValue, JsValue> {
    let req: skill_eval::PromotedSkillMdRequest =
        serde_wasm_bindgen::from_value(request).map_err(|e| JsValue::from_str(&e.to_string()))?;
    let res = skill_eval::render_promoted_skill_md(req);
    serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
}

// ---- Classroom Phase 2 Kernel Exports ----

#[wasm_bindgen]
pub fn evaluate_classroom_stage(request: JsValue) -> Result<JsValue, JsValue> {
    let req: classroom_fsm::ClassroomStageRequest =
        serde_wasm_bindgen::from_value(request).map_err(|e| JsValue::from_str(&e.to_string()))?;
    let res = classroom_fsm::evaluate_classroom_stage(req);
    serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn route_next_speaker(request: JsValue) -> Result<JsValue, JsValue> {
    let req: classroom_router::NextSpeakerRequest =
        serde_wasm_bindgen::from_value(request).map_err(|e| JsValue::from_str(&e.to_string()))?;
    let res = classroom_router::route_next_speaker(req);
    serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
}

// ---- Classroom Phase 3 Mastery & ZPD Exports ----

#[wasm_bindgen]
pub fn compute_effective_mastery(request: JsValue) -> Result<JsValue, JsValue> {
    let req: classroom_mastery::EffectiveMasteryRequest =
        serde_wasm_bindgen::from_value(request).map_err(|e| JsValue::from_str(&e.to_string()))?;
    let res = classroom_mastery::compute_effective_mastery(req);
    serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn evaluate_mastery_transition(request: JsValue) -> Result<JsValue, JsValue> {
    let req: classroom_mastery::MasteryTransitionRequest =
        serde_wasm_bindgen::from_value(request).map_err(|e| JsValue::from_str(&e.to_string()))?;
    let res = classroom_mastery::evaluate_mastery_transition(req);
    serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
}
