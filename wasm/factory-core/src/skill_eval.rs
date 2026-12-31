use crate::tokenizer::count_tokens;
use serde::{Deserialize, Serialize};

pub const MIN_PROMOTION_REUSE_COUNT: usize = 3;
pub const MIN_PROMOTION_COMPOSITE_SCORE: f64 = 0.75;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillEvalRequest {
    pub case_id: String,
    pub language: String,
    pub framework: String,
    pub error_signature: String,
    pub problem_summary: String,
    pub verified_solution: String,
    pub outcome: String,
    pub reuse_count: usize,
    pub compiler_passed: bool,
    pub tests_passed: bool,
    /// Optional average retry reduction observed when case was injected (0..1)
    #[serde(default)]
    pub observed_retry_reduction: Option<f64>,
    /// Optional project-specific terms (names/slugs) to guard against domain leakage
    #[serde(default)]
    pub forbidden_project_terms: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillEvalResult {
    pub case_id: String,
    pub safety: f64,
    pub completeness: f64,
    pub executability: f64,
    pub maintainability: f64,
    pub cost_awareness: f64,
    pub composite_score: f64,
    pub eligible_for_promotion: bool,
    pub rejection_reasons: Vec<String>,
    pub token_cost: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PromotedSkillMdRequest {
    pub skill_id: String,
    pub name: String,
    pub description: String,
    pub language: String,
    pub framework: String,
    pub error_signature: String,
    pub rule_text: String,
    pub snippet: String,
    #[serde(default)]
    pub tags: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PromotedSkillMdResult {
    pub skill_md: String,
    pub token_cost: usize,
}

fn contains_unsafe_pattern(text: &str) -> Option<&'static str> {
    let lower = text.to_lowercase();
    const PATTERNS: [(&str, &str); 7] = [
        ("eval(", "unsafe eval()"),
        ("new function(", "unsafe Function constructor"),
        ("dangerouslysetinnerhtml", "dangerouslySetInnerHTML"),
        ("child_process", "child_process usage"),
        ("sk-", "possible API key prefix"),
        ("api_key=", "possible hardcoded api_key"),
        ("password=", "possible hardcoded password"),
    ];
    for (pat, label) in PATTERNS {
        if lower.contains(pat) {
            return Some(label);
        }
    }
    None
}

/// Deterministic SkillNet 5-axis evaluation and promotion gate:
/// Safety, Completeness, Executability, Maintainability, Cost-awareness.
pub fn evaluate_skill_candidate(req: SkillEvalRequest) -> SkillEvalResult {
    let mut rejection_reasons: Vec<String> = Vec::new();
    let combined = format!(
        "{}\n{}",
        req.problem_summary.trim(),
        req.verified_solution.trim()
    );
    let token_cost = count_tokens(&combined);

    // 1. Safety (0..1)
    let mut safety: f64 = 1.0;
    if let Some(reason) = contains_unsafe_pattern(&combined) {
        safety = 0.0;
        rejection_reasons.push(format!("Safety failure: {reason}."));
    }
    for term in &req.forbidden_project_terms {
        let t = term.trim().to_lowercase();
        if t.len() >= 4 && combined.to_lowercase().contains(&t) {
            safety = safety.min(0.4);
            rejection_reasons.push(format!("Domain leakage detected: contains project term '{t}'."));
            break;
        }
    }

    // 2. Completeness (0..1)
    let mut completeness = 0.0;
    if !req.error_signature.trim().is_empty() {
        completeness += 0.30;
    }
    if req.problem_summary.trim().len() >= 15 {
        completeness += 0.35;
    }
    if req.verified_solution.trim().len() >= 20 {
        completeness += 0.35;
    }

    // 3. Executability (0..1)
    let mut executability = 0.0;
    if req.compiler_passed {
        executability += 0.50;
    }
    if req.tests_passed {
        executability += 0.50;
    }

    // 4. Maintainability (0..1)
    let mut maintainability = 0.0;
    if token_cost <= 250 {
        maintainability += 0.60;
    } else if token_cost <= 400 {
        maintainability += 0.35;
    } else {
        maintainability += 0.10;
    }
    if !req.language.trim().is_empty() {
        maintainability += 0.20;
    }
    if !req.framework.trim().is_empty() {
        maintainability += 0.20;
    }

    // 5. Cost-awareness (0..1)
    let cost_awareness = if let Some(rr) = req.observed_retry_reduction {
        rr.clamp(0.0, 1.0)
    } else {
        // Heuristic proxy from reuse count and conciseness
        let reuse_score = ((req.reuse_count as f64) / 5.0).min(1.0);
        let size_score = if token_cost <= 180 { 1.0 } else { 0.7 };
        (0.6 * reuse_score + 0.4 * size_score).clamp(0.0, 1.0)
    };

    let composite_score =
        (safety + completeness + executability + maintainability + cost_awareness) / 5.0;

    if req.outcome.trim().to_lowercase() != "recovered" {
        rejection_reasons.push(format!(
            "Outcome '{}' is not 'recovered'.",
            req.outcome.trim()
        ));
    }
    if req.reuse_count < MIN_PROMOTION_REUSE_COUNT {
        rejection_reasons.push(format!(
            "Reuse count {} < minimum {}.",
            req.reuse_count, MIN_PROMOTION_REUSE_COUNT
        ));
    }
    if safety < 0.8 {
        rejection_reasons.push(format!("Safety score {safety:.2} < 0.80."));
    }
    if composite_score < MIN_PROMOTION_COMPOSITE_SCORE {
        rejection_reasons.push(format!(
            "Composite score {composite_score:.2} < {MIN_PROMOTION_COMPOSITE_SCORE:.2}."
        ));
    }

    let eligible_for_promotion = rejection_reasons.is_empty();

    SkillEvalResult {
        case_id: req.case_id,
        safety,
        completeness,
        executability,
        maintainability,
        cost_awareness,
        composite_score,
        eligible_for_promotion,
        rejection_reasons,
        token_cost,
    }
}

/// Renders a canonical SKILL.md document compatible with `factory-capability-graph.service.ts`.
pub fn render_promoted_skill_md(req: PromotedSkillMdRequest) -> PromotedSkillMdResult {
    let mut all_tags = vec![
        "memento-promoted".to_string(),
        req.language.trim().to_lowercase(),
        req.framework.trim().to_lowercase(),
    ];
    for t in req.tags {
        let trimmed = t.trim().to_lowercase();
        if !trimmed.is_empty() && !all_tags.contains(&trimmed) {
            all_tags.push(trimmed);
        }
    }

    let tags_json = serde_json::to_string(&all_tags).unwrap_or_else(|_| "[]".to_string());
    let desc_json = serde_json::to_string(req.description.trim()).unwrap_or_else(|_| "\"\"".to_string());
    let verify_json = serde_json::to_string(req.error_signature.trim()).unwrap_or_else(|_| "\"\"".to_string());

    let mut lines = vec![
        "---".to_string(),
        format!("id: {}", req.skill_id.trim()),
        "kind: rule".to_string(),
        format!("name: {}", req.name.trim()),
        format!("description: {desc_json}"),
        "enabled: true".to_string(),
        format!("tags: {tags_json}"),
        format!("verify_check: {verify_json}"),
        "---".to_string(),
        String::new(),
        format!("# {}", req.name.trim()),
        String::new(),
        req.description.trim().to_string(),
        String::new(),
        "## Rule".to_string(),
        String::new(),
        req.rule_text.trim().to_string(),
        String::new(),
    ];

    if !req.snippet.trim().is_empty() {
        lines.push("## Starter Snippet".to_string());
        lines.push(String::new());
        lines.push(format!("```{}", req.language.trim().to_lowercase()));
        lines.push(req.snippet.trim().to_string());
        lines.push("```".to_string());
        lines.push(String::new());
    }

    let skill_md = lines.join("\n");
    let token_cost = count_tokens(&skill_md);
    PromotedSkillMdResult {
        skill_md,
        token_cost,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tokenizer::clear_tokenizer;

    #[test]
    fn promotes_clean_recovered_case_above_threshold() {
        clear_tokenizer();
        let res = evaluate_skill_candidate(SkillEvalRequest {
            case_id: "case-1".into(),
            language: "typescript".into(),
            framework: "nextjs".into(),
            error_signature: "MODULE_NOT_FOUND:package:number".into(),
            problem_summary: "Hallucinated import of TS primitive `number` from npm.".into(),
            verified_solution: "Remove `import { number } from 'number';` because primitives are built into TypeScript.".into(),
            outcome: "recovered".into(),
            reuse_count: 3,
            compiler_passed: true,
            tests_passed: true,
            observed_retry_reduction: Some(0.85),
            forbidden_project_terms: vec!["Simply Coffee".into()],
        });
        assert!(res.eligible_for_promotion);
        assert!(res.composite_score >= 0.75);
        assert!(res.rejection_reasons.is_empty());
    }

    #[test]
    fn rejects_unsafe_or_leaked_candidates() {
        clear_tokenizer();
        let leaked = evaluate_skill_candidate(SkillEvalRequest {
            case_id: "case-2".into(),
            language: "typescript".into(),
            framework: "nextjs".into(),
            error_signature: "TS2300:duplicate_declaration".into(),
            problem_summary: "Duplicate MenuItem in Simply Coffee app.".into(),
            verified_solution: "Remove the duplicate interface block.".into(),
            outcome: "recovered".into(),
            reuse_count: 5,
            compiler_passed: true,
            tests_passed: true,
            observed_retry_reduction: Some(0.9),
            forbidden_project_terms: vec!["Simply Coffee".into()],
        });
        assert!(!leaked.eligible_for_promotion);
        assert!(leaked.safety < 0.8);
    }
}
