use crate::tokenizer::{count_tokens, truncate_to_tokens};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

pub const DEFAULT_CHEATSHEET_MAX_TOKENS: usize = 350;
pub const DEFAULT_DIGEST_MAX_TOKENS: usize = 400;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CheatsheetSanitizeRequest {
    pub candidate_md: String,
    #[serde(default)]
    pub previous_md: String,
    pub max_tokens: Option<usize>,
    /// Jaccard similarity threshold for deduplicating bullets (default 0.72)
    pub dedup_threshold: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CheatsheetSanitizeResult {
    pub ok: bool,
    pub content_md: String,
    pub token_count: usize,
    pub kept_bullets: usize,
    pub dropped_duplicates: usize,
    pub rejected_reason: Option<String>,
    pub used_fallback_previous: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CuratorInputRequest {
    pub current_cheatsheet_md: String,
    pub task_title: String,
    pub target_file: String,
    /// One of: "pass" | "recovered" | "fail"
    pub verifier_status: String,
    pub verifier_digest: String,
    pub max_digest_tokens: Option<usize>,
    pub max_cheatsheet_tokens: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CuratorInputResult {
    pub prompt_context: String,
    pub digest_tokens: usize,
    pub total_tokens: usize,
}

fn strip_markdown_fences(raw: &str) -> String {
    let trimmed = raw.trim();
    if !trimmed.starts_with("```") {
        return trimmed.to_string();
    }
    let Some(first_nl) = trimmed.find('\n') else {
        return trimmed.trim_matches('`').trim().to_string();
    };
    let inner = &trimmed[first_nl + 1..];
    if let Some(end_idx) = inner.rfind("```") {
        inner[..end_idx].trim().to_string()
    } else {
        inner.trim().to_string()
    }
}

fn token_set(text: &str) -> HashSet<String> {
    text.to_lowercase()
        .split(|c: char| !c.is_alphanumeric() && c != '_' && c != '-')
        .filter(|tok| tok.len() >= 2)
        .filter(|tok| {
            !matches!(
                *tok,
                "the" | "and" | "for" | "with" | "from" | "that" | "this" | "into" | "are" | "was"
                    | "never" | "always" | "use" | "verified" | "unverified"
            )
        })
        .map(|s| s.to_string())
        .collect()
}

fn jaccard(a: &HashSet<String>, b: &HashSet<String>) -> f64 {
    if a.is_empty() && b.is_empty() {
        return 1.0;
    }
    if a.is_empty() || b.is_empty() {
        return 0.0;
    }
    let inter = a.intersection(b).count() as f64;
    let union = a.union(b).count() as f64;
    if union <= 0.0 {
        0.0
    } else {
        inter / union
    }
}

fn is_bullet_line(line: &str) -> bool {
    let t = line.trim_start();
    t.starts_with("- ") || t.starts_with("* ") || t.starts_with("• ")
}

fn count_verified_bullets(md: &str) -> usize {
    md.lines()
        .filter(|l| is_bullet_line(l) && l.to_lowercase().contains("[verified]"))
        .count()
}

fn normalize_bullet_text(line: &str) -> String {
    let t = line.trim();
    if let Some(rest) = t.strip_prefix("- ") {
        rest.trim().to_string()
    } else if let Some(rest) = t.strip_prefix("* ") {
        rest.trim().to_string()
    } else if let Some(rest) = t.strip_prefix("• ") {
        rest.trim().to_string()
    } else {
        t.to_string()
    }
}

/// Sanitizes, deduplicates, guards against catastrophic wipes, and enforces a line-aware
/// token cap on a Dynamic Cheatsheet update produced by the post-task LLM Curator.
pub fn sanitize_and_cap_cheatsheet(req: CheatsheetSanitizeRequest) -> CheatsheetSanitizeResult {
    let max_tokens = req.max_tokens.unwrap_or(DEFAULT_CHEATSHEET_MAX_TOKENS).max(32);
    let dedup_threshold = req.dedup_threshold.unwrap_or(0.72).clamp(0.4, 1.0);
    let prev = req.previous_md.trim();
    let prev_tokens = if prev.is_empty() { 0 } else { count_tokens(prev) };
    let prev_verified = count_verified_bullets(prev);

    let stripped = strip_markdown_fences(&req.candidate_md);
    if stripped.trim().is_empty() {
        return CheatsheetSanitizeResult {
            ok: false,
            content_md: prev.to_string(),
            token_count: prev_tokens,
            kept_bullets: prev.lines().filter(|l| is_bullet_line(l)).count(),
            dropped_duplicates: 0,
            rejected_reason: Some("Empty curator output; preserved previous cheatsheet.".to_string()),
            used_fallback_previous: true,
        };
    }

    let mut seen_sets: Vec<(HashSet<String>, bool)> = Vec::new();
    let mut cleaned_lines: Vec<String> = Vec::new();
    let mut dropped_duplicates = 0usize;

    for raw_line in stripped.lines() {
        let trimmed = raw_line.trim();
        if trimmed.is_empty() {
            continue;
        }
        // Keep compact markdown section headers as-is
        if trimmed.starts_with('#') {
            let header = trimmed.trim_end();
            if cleaned_lines.last().map(|l| l.as_str()) != Some(header) {
                cleaned_lines.push(header.to_string());
            }
            continue;
        }

        let body = normalize_bullet_text(trimmed);
        if body.is_empty() {
            continue;
        }
        let is_verified = body.to_lowercase().contains("[verified]");
        let toks = token_set(&body);

        let mut is_dup = false;
        if !toks.is_empty() {
            for (i, (existing, ex_verified)) in seen_sets.iter().enumerate() {
                if jaccard(&toks, existing) >= dedup_threshold {
                    is_dup = true;
                    // Prefer [verified] wording over unverified duplicate
                    if is_verified && !*ex_verified {
                        if let Some(slot) = cleaned_lines.iter_mut().rev().find(|l| {
                            is_bullet_line(l) && jaccard(&token_set(&normalize_bullet_text(l)), existing) >= dedup_threshold
                        }) {
                            *slot = format!("- {body}");
                            seen_sets[i] = (toks.clone(), true);
                        }
                    }
                    break;
                }
            }
        }
        if is_dup {
            dropped_duplicates += 1;
            continue;
        }

        seen_sets.push((toks, is_verified));
        cleaned_lines.push(format!("- {body}"));
    }

    // Remove trailing orphan headers with no bullets under them
    while cleaned_lines
        .last()
        .map(|l| l.starts_with('#'))
        .unwrap_or(false)
    {
        cleaned_lines.pop();
    }

    if cleaned_lines.is_empty() {
        return CheatsheetSanitizeResult {
            ok: false,
            content_md: prev.to_string(),
            token_count: prev_tokens,
            kept_bullets: prev.lines().filter(|l| is_bullet_line(l)).count(),
            dropped_duplicates,
            rejected_reason: Some("No valid bullets remained after sanitization.".to_string()),
            used_fallback_previous: true,
        };
    }

    // Guard against catastrophic wipe of [verified] rules (e.g. >50% dropped when >=2 existed)
    let joined_pre_cap = cleaned_lines.join("\n");
    let new_verified = count_verified_bullets(&joined_pre_cap);
    if prev_verified >= 2 && new_verified * 2 < prev_verified {
        return CheatsheetSanitizeResult {
            ok: false,
            content_md: prev.to_string(),
            token_count: prev_tokens,
            kept_bullets: prev.lines().filter(|l| is_bullet_line(l)).count(),
            dropped_duplicates,
            rejected_reason: Some(format!(
                "Rejected catastrophic wipe: verified rules dropped from {prev_verified} to {new_verified}."
            )),
            used_fallback_previous: true,
        };
    }

    // Line-aware token capping so we never slice a rule mid-sentence
    let mut final_lines: Vec<String> = Vec::new();
    let mut current_tokens = 0usize;
    for line in cleaned_lines {
        let line_tokens = count_tokens(&line).max(1);
        if current_tokens + line_tokens <= max_tokens {
            final_lines.push(line);
            current_tokens += line_tokens;
        } else if final_lines.is_empty() {
            // Single oversized line: hard-truncate cleanly
            final_lines.push(truncate_to_tokens(&line, max_tokens, "..."));
            break;
        } else {
            break;
        }
    }

    let final_md = final_lines.join("\n");
    let final_tokens = count_tokens(&final_md);
    let kept_bullets = final_lines.iter().filter(|l| is_bullet_line(l)).count();

    CheatsheetSanitizeResult {
        ok: true,
        content_md: final_md,
        token_count: final_tokens,
        kept_bullets,
        dropped_duplicates,
        rejected_reason: None,
        used_fallback_previous: false,
    }
}

/// Formats a compact, token-bounded input payload for the post-task LLM Curator turn.
pub fn build_curator_input(req: CuratorInputRequest) -> CuratorInputResult {
    let max_digest = req.max_digest_tokens.unwrap_or(DEFAULT_DIGEST_MAX_TOKENS).max(40);
    let max_cs = req
        .max_cheatsheet_tokens
        .unwrap_or(DEFAULT_CHEATSHEET_MAX_TOKENS)
        .max(64);

    let cs_trimmed = req.current_cheatsheet_md.trim();
    let cs_section = if cs_trimmed.is_empty() {
        "(empty)".to_string()
    } else if count_tokens(cs_trimmed) > max_cs {
        truncate_to_tokens(cs_trimmed, max_cs, "\n...")
    } else {
        cs_trimmed.to_string()
    };

    let digest_trimmed = req.verifier_digest.trim();
    let capped_digest = if digest_trimmed.is_empty() {
        "(no diagnostics)".to_string()
    } else if count_tokens(digest_trimmed) > max_digest {
        truncate_to_tokens(digest_trimmed, max_digest, "\n...[truncated]")
    } else {
        digest_trimmed.to_string()
    };
    let digest_tokens = count_tokens(&capped_digest);

    let status = match req.verifier_status.trim().to_lowercase().as_str() {
        "pass" => "pass",
        "recovered" => "recovered",
        _ => "fail",
    };

    let prompt_context = format!(
        "Task: {}\nTarget File: {}\nVerifier Status: {}\n\nCurrent Cheatsheet:\n{}\n\nVerifier Digest:\n{}",
        req.task_title.trim(),
        req.target_file.trim(),
        status,
        cs_section,
        capped_digest
    );
    let total_tokens = count_tokens(&prompt_context);

    CuratorInputResult {
        prompt_context,
        digest_tokens,
        total_tokens,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tokenizer::clear_tokenizer;

    #[test]
    fn strips_fences_deduplicates_and_prefers_verified() {
        clear_tokenizer();
        let req = CheatsheetSanitizeRequest {
            candidate_md: "```markdown\n## TypeScript Rules\n- Never import primitive types like number from packages\n- [verified] Never import primitive types like number from packages\n- [verified] Export interfaces only as named type exports\n```".into(),
            previous_md: String::new(),
            max_tokens: Some(350),
            dedup_threshold: Some(0.72),
        };
        let res = sanitize_and_cap_cheatsheet(req);
        assert!(res.ok);
        assert_eq!(res.dropped_duplicates, 1);
        assert_eq!(res.kept_bullets, 2);
        assert!(res.content_md.contains("[verified] Never import primitive types"));
        assert!(!res.content_md.contains("```"));
    }

    #[test]
    fn rejects_empty_and_catastrophic_wipe() {
        clear_tokenizer();
        let prev = "- [verified] Rule one about imports\n- [verified] Rule two about interfaces\n- [verified] Rule three about tests";
        let empty = sanitize_and_cap_cheatsheet(CheatsheetSanitizeRequest {
            candidate_md: "   ".into(),
            previous_md: prev.into(),
            max_tokens: Some(350),
            dedup_threshold: None,
        });
        assert!(!empty.ok);
        assert!(empty.used_fallback_previous);
        assert_eq!(empty.content_md, prev);

        let wiped = sanitize_and_cap_cheatsheet(CheatsheetSanitizeRequest {
            candidate_md: "- [unverified] Some random new note".into(),
            previous_md: prev.into(),
            max_tokens: Some(350),
            dedup_threshold: None,
        });
        assert!(!wiped.ok);
        assert!(wiped.used_fallback_previous);
        assert!(wiped.rejected_reason.unwrap_or_default().contains("catastrophic"));
    }

    #[test]
    fn caps_cheatsheet_line_aware_within_budget() {
        clear_tokenizer();
        let many_bullets = (0..40)
            .map(|i| format!("- [verified] Unique rule number {i} avoiding recurring mistake pattern alpha beta gamma"))
            .collect::<Vec<_>>()
            .join("\n");
        let res = sanitize_and_cap_cheatsheet(CheatsheetSanitizeRequest {
            candidate_md: many_bullets,
            previous_md: String::new(),
            max_tokens: Some(120),
            dedup_threshold: Some(0.9),
        });
        assert!(res.ok);
        assert!(res.token_count <= 120);
        assert!(res.kept_bullets > 0 && res.kept_bullets < 40);
    }
}
