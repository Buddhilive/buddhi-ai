use crate::tokenizer::{count_tokens, truncate_to_tokens};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

pub const DEFAULT_MEMENTO_MAX_TOKENS: usize = 450;
pub const DEFAULT_MAX_CASES: usize = 2;
const DEFAULT_RRF_K: f64 = 60.0;
const DEFAULT_HALF_LIFE_MS: f64 = 14.0 * 24.0 * 60.0 * 60.0 * 1000.0;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MementoCaseCandidate {
    pub id: String,
    pub language: String,
    pub framework: String,
    #[serde(default)]
    pub task_kind: String,
    #[serde(default)]
    pub error_signature: String,
    pub problem_summary: String,
    pub verified_solution: String,
    /// One of: "recovered" | "pass" | "fail"
    pub outcome: String,
    #[serde(default)]
    pub reuse_count: usize,
    #[serde(default)]
    pub updated_at_ms: f64,
    /// 1-indexed semantic vector rank (None if absent)
    #[serde(default)]
    pub vector_rank: Option<usize>,
    /// 1-indexed lexical FTS rank (None if absent)
    #[serde(default)]
    pub fts_rank: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MementoSelectRequest {
    pub language: String,
    pub framework: String,
    #[serde(default)]
    pub error_signature: String,
    #[serde(default)]
    pub is_retry: bool,
    pub now_ms: f64,
    pub half_life_ms: Option<f64>,
    pub max_cases: Option<usize>,
    pub max_tokens: Option<usize>,
    pub candidates: Vec<MementoCaseCandidate>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MementoSelectedCase {
    pub id: String,
    pub score: f64,
    pub role: String, // "exemplar" | "error_recovery" | "anti_pattern"
    pub outcome: String,
    pub error_signature: String,
    pub problem_summary: String,
    pub verified_solution: String,
    pub token_cost: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MementoSelectResult {
    pub selected: Vec<MementoSelectedCase>,
    pub formatted_md: String,
    pub total_tokens: usize,
    pub pruned_by_scope: usize,
    pub pruned_by_negative_filter: usize,
}

/// Normalizes runtime/compiler errors into stable cross-project signatures so recurring
/// SLM mistakes collapse to identical keys regardless of file path, worker hash, or line numbers.
pub fn normalize_error_signature(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let lower = trimmed.to_lowercase();

    // 1. MODULE_NOT_FOUND / Cannot find package 'foo'
    if lower.contains("module_not_found") || lower.contains("cannot find package") {
        if let Some(pkg) = extract_quoted_after(&lower, "cannot find package ") {
            return format!("MODULE_NOT_FOUND:package:{}", clean_sig_token(&pkg));
        }
        if let Some(pkg) = extract_quoted_after(&lower, "cannot find module ") {
            return format!("MODULE_NOT_FOUND:module:{}", clean_sig_token(&pkg));
        }
        return "MODULE_NOT_FOUND:unknown".to_string();
    }

    // 2. TypeScript diagnostic codes (TS2307, TS2300, TS2693, etc.)
    if let Some(code) = extract_ts_code(trimmed) {
        let category = match code.as_str() {
            "TS2300" => "duplicate_declaration",
            "TS2307" => "cannot_find_module",
            "TS2693" => "type_used_as_value",
            "TS2322" => "type_mismatch",
            "TS2339" => "missing_property",
            "TS2345" => "arg_type_mismatch",
            "TS2741" => "missing_required_prop",
            _ => "diagnostic",
        };
        if code == "TS2307" {
            if let Some(pkg) = extract_quoted_after(&lower, "cannot find module ") {
                return format!("{code}:{category}:{}", clean_sig_token(&pkg));
            }
        }
        return format!("{code}:{category}");
    }

    // 3. Common JS/Vitest runtime errors
    if lower.contains("cannot use import statement outside a module") {
        return "SYNTAX_ERROR:esm_import_outside_module".to_string();
    }
    if lower.contains("syntaxerror:") {
        let rest = lower.split("syntaxerror:").nth(1).unwrap_or("").trim();
        let slug = sanitize_error_body(rest);
        return format!("SYNTAX_ERROR:{slug}");
    }
    if lower.contains("referenceerror:") {
        let rest = lower.split("referenceerror:").nth(1).unwrap_or("").trim();
        let slug = sanitize_error_body(rest);
        return format!("REFERENCE_ERROR:{slug}");
    }
    if lower.contains("typeerror:") {
        let rest = lower.split("typeerror:").nth(1).unwrap_or("").trim();
        let slug = sanitize_error_body(rest);
        return format!("TYPE_ERROR:{slug}");
    }

    // 4. Generic fallback: strip paths, URLs, worker hashes, line:col, and truncate
    sanitize_error_body(&lower)
}

fn extract_ts_code(text: &str) -> Option<String> {
    let bytes = text.as_bytes();
    let mut i = 0;
    while i + 6 <= bytes.len() {
        if bytes[i] == b'T'
            && bytes[i + 1] == b'S'
            && bytes[i + 2].is_ascii_digit()
            && bytes[i + 3].is_ascii_digit()
            && bytes[i + 4].is_ascii_digit()
            && bytes[i + 5].is_ascii_digit()
        {
            return Some(text[i..i + 6].to_string());
        }
        i += 1;
    }
    None
}

fn extract_quoted_after(text: &str, needle: &str) -> Option<String> {
    let idx = text.find(needle)?;
    let rest = text[idx + needle.len()..].trim_start();
    let quote = rest.chars().next()?;
    if quote != '\'' && quote != '"' && quote != '`' {
        return None;
    }
    let after_quote = &rest[quote.len_utf8()..];
    let end = after_quote.find(quote)?;
    Some(after_quote[..end].to_string())
}

fn clean_sig_token(s: &str) -> String {
    let cleaned: String = s
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '/' || c == '@' {
                c
            } else {
                '_'
            }
        })
        .collect();
    cleaned.chars().take(40).collect()
}

fn sanitize_error_body(raw: &str) -> String {
    let mut tokens: Vec<String> = Vec::new();
    for part in raw.split_whitespace() {
        if part.starts_with("http://")
            || part.starts_with("https://")
            || part.starts_with("/workspace/")
            || part.starts_with("at ")
            || part.contains("worker-")
        {
            continue;
        }
        // Drop line:col patterns like 1148:11
        if part.chars().all(|c| c.is_ascii_digit() || c == ':' || c == ')' || c == '(') {
            continue;
        }
        let cleaned: String = part
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
            .collect();
        if cleaned.len() >= 2 {
            tokens.push(cleaned);
        }
        if tokens.len() >= 6 {
            break;
        }
    }
    if tokens.is_empty() {
        "generic_error".to_string()
    } else {
        tokens.join("_")
    }
}

fn outcome_weight(outcome: &str) -> f64 {
    match outcome.trim().to_lowercase().as_str() {
        "recovered" => 1.0,
        "pass" => 0.7,
        "fail" => 0.2,
        _ => 0.3,
    }
}

/// Utility-weighted Hybrid RRF case selector with hard language/framework scoping,
/// negative-case exact-signature gating, diversity cap (max 2 cases), and exact token cap.
pub fn select_memento_cases(req: MementoSelectRequest) -> MementoSelectResult {
    let lang = req.language.trim().to_lowercase();
    let fw = req.framework.trim().to_lowercase();
    let target_sig = normalize_error_signature(&req.error_signature);
    let max_cases = req.max_cases.unwrap_or(DEFAULT_MAX_CASES).max(1);
    let max_tokens = req.max_tokens.unwrap_or(DEFAULT_MEMENTO_MAX_TOKENS).max(64);
    let half_life = req.half_life_ms.unwrap_or(DEFAULT_HALF_LIFE_MS).max(1.0);

    let mut pruned_by_scope = 0usize;
    let mut pruned_by_negative_filter = 0usize;

    // Max possible single-channel RRF term = 1/(k+1); two channels = 2/(k+1) -> normalize to [0,1]
    let max_rrf = 2.0 / (DEFAULT_RRF_K + 1.0);
    let mut scored: Vec<(f64, MementoCaseCandidate, String)> = Vec::new();

    for cand in req.candidates {
        let c_lang = cand.language.trim().to_lowercase();
        let c_fw = cand.framework.trim().to_lowercase();
        if c_lang != lang || (c_fw != fw && c_fw != "generic") {
            pruned_by_scope += 1;
            continue;
        }

        let c_outcome = cand.outcome.trim().to_lowercase();
        let c_sig = normalize_error_signature(&cand.error_signature);
        let exact_sig_match = !target_sig.is_empty() && !c_sig.is_empty() && c_sig == target_sig;

        // Failed cases are only eligible when sharing an exact error signature
        if c_outcome == "fail" && !exact_sig_match {
            pruned_by_negative_filter += 1;
            continue;
        }

        let vec_term = cand
            .vector_rank
            .map_or(0.0, |r| 1.0 / (DEFAULT_RRF_K + r.max(1) as f64));
        let fts_term = cand
            .fts_rank
            .map_or(0.0, |r| 1.0 / (DEFAULT_RRF_K + r.max(1) as f64));
        let rrf_norm = ((vec_term + fts_term) / max_rrf).clamp(0.0, 1.0);

        let out_w = outcome_weight(&c_outcome);
        let reuse_norm = ((cand.reuse_count as f64) / 5.0).min(1.0);
        let age_ms = (req.now_ms - cand.updated_at_ms).max(0.0);
        let recency = (-std::f64::consts::LN_2 * (age_ms / half_life)).exp();

        let mut score = 0.50 * rrf_norm + 0.25 * out_w + 0.15 * reuse_norm + 0.10 * recency;
        if exact_sig_match {
            // Boost exact signature match cleanly for recovery
            score = (score + 0.25).min(1.25);
        }

        let role = if c_outcome == "fail" {
            "anti_pattern"
        } else if exact_sig_match && c_outcome == "recovered" {
            "error_recovery"
        } else {
            "exemplar"
        }
        .to_string();

        scored.push((score, cand, role));
    }

    scored.sort_by(|a, b| {
        b.0.partial_cmp(&a.0)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.1.id.cmp(&b.1.id))
    });

    // Diversity selection: max 1 positive exemplar + 1 matching error_recovery/anti_pattern on retry
    let mut chosen: Vec<(f64, MementoCaseCandidate, String)> = Vec::new();
    let mut role_counts: HashMap<String, usize> = HashMap::new();

    if req.is_retry && !target_sig.is_empty() {
        // First pick best recovery or anti_pattern case if available
        if let Some(pos) = scored
            .iter()
            .position(|(_, _, role)| role == "error_recovery" || role == "anti_pattern")
        {
            let entry = scored.remove(pos);
            *role_counts.entry(entry.2.clone()).or_insert(0) += 1;
            chosen.push(entry);
        }
    }

    for entry in scored {
        if chosen.len() >= max_cases {
            break;
        }
        let existing_role_count = role_counts.get(&entry.2).copied().unwrap_or(0);
        if max_cases >= 2 && existing_role_count >= 1 && entry.2 == "anti_pattern" {
            continue;
        }
        if max_cases >= 2 && chosen.len() == 1 && existing_role_count >= 1 {
            // Prefer diversity across roles when another role exists
            continue;
        }
        *role_counts.entry(entry.2.clone()).or_insert(0) += 1;
        chosen.push(entry);
    }

    // Format within hard token cap
    let mut selected: Vec<MementoSelectedCase> = Vec::new();
    let mut chunks: Vec<String> = Vec::new();
    let mut used_tokens = 0usize;

    for (score, cand, role) in chosen {
        let label = match role.as_str() {
            "error_recovery" => "Recovery Case",
            "anti_pattern" => "Avoid Anti-Pattern",
            _ => "Verified Exemplar",
        };
        let sig_line = if cand.error_signature.trim().is_empty() {
            String::new()
        } else {
            format!(" [{}]", normalize_error_signature(&cand.error_signature))
        };
        let raw_block = format!(
            "#### {label}{sig_line}\nProblem: {}\nSolution: {}",
            cand.problem_summary.trim(),
            cand.verified_solution.trim()
        );
        let left = max_tokens.saturating_sub(used_tokens);
        if left < 24 {
            break;
        }
        let block = if count_tokens(&raw_block) <= left {
            raw_block
        } else {
            truncate_to_tokens(&raw_block, left, "...")
        };
        let cost = count_tokens(&block);
        used_tokens += cost;
        selected.push(MementoSelectedCase {
            id: cand.id,
            score,
            role,
            outcome: cand.outcome,
            error_signature: normalize_error_signature(&cand.error_signature),
            problem_summary: cand.problem_summary,
            verified_solution: cand.verified_solution,
            token_cost: cost,
        });
        chunks.push(block);
    }

    let formatted_md = chunks.join("\n\n");
    let total_tokens = if formatted_md.is_empty() {
        0
    } else {
        count_tokens(&formatted_md)
    };

    MementoSelectResult {
        selected,
        formatted_md,
        total_tokens,
        pruned_by_scope,
        pruned_by_negative_filter,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tokenizer::clear_tokenizer;

    #[test]
    fn normalizes_module_not_found_and_ts_codes() {
        let e1 = "Error: MODULE_NOT_FOUND: Cannot find package 'number' from '/workspace/src/lib' at http://localhost:3000/worker-2RZNAZ7M.js:1148:11";
        assert_eq!(normalize_error_signature(e1), "MODULE_NOT_FOUND:package:number");

        let e2 = "src/lib/types.ts(12,1): error TS2300: Duplicate identifier 'MenuItem'.";
        assert_eq!(normalize_error_signature(e2), "TS2300:duplicate_declaration");

        let e3 = "SyntaxError: Cannot use import statement outside a module";
        assert_eq!(normalize_error_signature(e3), "SYNTAX_ERROR:esm_import_outside_module");
    }

    #[test]
    fn filters_scope_negative_cases_and_prioritizes_recovery_on_retry() {
        clear_tokenizer();
        let now = 1_700_000_000_000.0;
        let res = select_memento_cases(MementoSelectRequest {
            language: "typescript".into(),
            framework: "nextjs".into(),
            error_signature: "MODULE_NOT_FOUND:package:number".into(),
            is_retry: true,
            now_ms: now,
            half_life_ms: None,
            max_cases: Some(2),
            max_tokens: Some(450),
            candidates: vec![
                MementoCaseCandidate {
                    id: "wrong-lang".into(),
                    language: "python".into(),
                    framework: "generic".into(),
                    task_kind: "types".into(),
                    error_signature: "MODULE_NOT_FOUND:package:number".into(),
                    problem_summary: "Python case".into(),
                    verified_solution: "Ignored".into(),
                    outcome: "recovered".into(),
                    reuse_count: 5,
                    updated_at_ms: now,
                    vector_rank: Some(1),
                    fts_rank: Some(1),
                },
                MementoCaseCandidate {
                    id: "unrelated-fail".into(),
                    language: "typescript".into(),
                    framework: "nextjs".into(),
                    task_kind: "ui".into(),
                    error_signature: "TS2322:type_mismatch".into(),
                    problem_summary: "Unrelated fail".into(),
                    verified_solution: "Do not include".into(),
                    outcome: "fail".into(),
                    reuse_count: 0,
                    updated_at_ms: now,
                    vector_rank: Some(1),
                    fts_rank: Some(1),
                },
                MementoCaseCandidate {
                    id: "recovery-1".into(),
                    language: "typescript".into(),
                    framework: "generic".into(),
                    task_kind: "types".into(),
                    error_signature: "MODULE_NOT_FOUND:package:number".into(),
                    problem_summary: "Imported TS primitive `number` as runtime package.".into(),
                    verified_solution: "Remove `import { number } from 'number';` — TS primitives are built-in.".into(),
                    outcome: "recovered".into(),
                    reuse_count: 4,
                    updated_at_ms: now,
                    vector_rank: Some(2),
                    fts_rank: Some(1),
                },
                MementoCaseCandidate {
                    id: "exemplar-1".into(),
                    language: "typescript".into(),
                    framework: "nextjs".into(),
                    task_kind: "types".into(),
                    error_signature: "".into(),
                    problem_summary: "Clean interface-only module pattern.".into(),
                    verified_solution: "Use `export interface Foo { id: string; }` with no default export.".into(),
                    outcome: "pass".into(),
                    reuse_count: 3,
                    updated_at_ms: now,
                    vector_rank: Some(1),
                    fts_rank: Some(2),
                },
            ],
        });

        assert_eq!(res.pruned_by_scope, 1);
        assert_eq!(res.pruned_by_negative_filter, 1);
        assert_eq!(res.selected.len(), 2);
        assert_eq!(res.selected[0].id, "recovery-1");
        assert_eq!(res.selected[0].role, "error_recovery");
        assert_eq!(res.selected[1].id, "exemplar-1");
        assert_eq!(res.selected[1].role, "exemplar");
        assert!(res.total_tokens <= 450);
    }
}
