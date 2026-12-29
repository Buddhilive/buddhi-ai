use crate::tokenizer::count_tokens;
use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const SYSTEM_AND_CORE_RATIO: f64 = 0.2;
pub const SUMMARY_RATIO: f64 = 0.15;
pub const RETRIEVED_RATIO: f64 = 0.15;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CoreBlockInput {
    pub label: String,
    pub content: String,
    pub char_limit: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextBudgetRequest {
    pub max_context_tokens: usize,
    pub warn_ratio: f64,
    pub evict_ratio: f64,
    pub system_and_core_text: String,
    pub summary_text: String,
    pub retrieved_text: String,
    pub fifo_text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextBudgetBreakdown {
    pub max_tokens: usize,
    pub system_and_core_budget: usize,
    pub summary_budget: usize,
    pub retrieved_budget: usize,
    pub fifo_budget: usize,
    pub system_and_core_used: usize,
    pub summary_used: usize,
    pub retrieved_used: usize,
    pub fifo_used: usize,
    pub total_used: usize,
    pub usage_ratio: f64,
    pub pressure_level: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemGptToolCall {
    pub tool: String,
    pub args: Value,
    pub heartbeat: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParsedMemGptOutput {
    pub calls: Vec<MemGptToolCall>,
    pub visible_text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemGptToolResultInput {
    pub tool: String,
    pub ok: bool,
    pub output: Option<Value>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CoreMutationResult {
    pub ok: bool,
    pub content: String,
    pub error: Option<String>,
}

const ALLOWED_TOOLS: [&str; 6] = [
    "core_memory_append",
    "core_memory_replace",
    "archival_memory_insert",
    "archival_memory_search",
    "recall_memory_search",
    "send_message",
];

pub fn format_core_memory_xml(blocks: &[CoreBlockInput]) -> String {
    let mut inner = Vec::new();
    for b in blocks {
        let trimmed = b.content.trim();
        if trimmed.is_empty() {
            continue;
        }
        let char_len = b.content.chars().count();
        inner.push(format!(
            "<{} chars=\"{}/{}\">\n{}\n</{}>",
            b.label, char_len, b.char_limit, trimmed, b.label
        ));
    }
    if inner.is_empty() {
        return String::new();
    }
    format!("<core_memory>\n{}\n</core_memory>", inner.join("\n"))
}

pub fn apply_core_memory_mutation(
    current: &str,
    char_limit: usize,
    op: &str,
    new_content: &str,
    old_content: Option<&str>,
) -> CoreMutationResult {
    let limit = char_limit.max(64);
    let updated = match op {
        "append" => {
            let trimmed_new = new_content.trim();
            if trimmed_new.is_empty() {
                return CoreMutationResult {
                    ok: false,
                    content: current.to_string(),
                    error: Some("Cannot append empty content to core memory block.".to_string()),
                };
            }
            if current.trim().is_empty() {
                trimmed_new.to_string()
            } else {
                format!("{}\n{}", current.trim_end(), trimmed_new)
            }
        }
        "replace" => {
            let old = old_content.unwrap_or("");
            if old.is_empty() {
                return CoreMutationResult {
                    ok: false,
                    content: current.to_string(),
                    error: Some("old_content is required for core_memory_replace.".to_string()),
                };
            }
            if !current.contains(old) {
                return CoreMutationResult {
                    ok: false,
                    content: current.to_string(),
                    error: Some(format!("Substring '{old}' not found in core memory block.")),
                };
            }
            current.replacen(old, new_content, 1)
        }
        other => {
            return CoreMutationResult {
                ok: false,
                content: current.to_string(),
                error: Some(format!("Unsupported core memory mutation '{other}'.")),
            };
        }
    };

    if updated.chars().count() > limit {
        return CoreMutationResult {
            ok: false,
            content: current.to_string(),
            error: Some(format!(
                "Core memory block would exceed char limit ({}/{}).",
                updated.chars().count(),
                limit
            )),
        };
    }

    CoreMutationResult {
        ok: true,
        content: updated,
        error: None,
    }
}

pub fn compute_context_budget(req: ContextBudgetRequest) -> ContextBudgetBreakdown {
    let max_tokens = req.max_context_tokens.max(1024);
    let system_and_core_budget = ((max_tokens as f64) * SYSTEM_AND_CORE_RATIO).floor() as usize;
    let summary_budget = ((max_tokens as f64) * SUMMARY_RATIO).floor() as usize;
    let retrieved_budget = ((max_tokens as f64) * RETRIEVED_RATIO).floor() as usize;
    let fifo_budget = max_tokens
        .saturating_sub(system_and_core_budget + summary_budget + retrieved_budget)
        .max(256);

    let system_and_core_used = if req.system_and_core_text.is_empty() {
        0
    } else {
        count_tokens(&req.system_and_core_text)
    };
    let summary_used = if req.summary_text.is_empty() {
        0
    } else {
        count_tokens(&req.summary_text)
    };
    let retrieved_used = if req.retrieved_text.is_empty() {
        0
    } else {
        count_tokens(&req.retrieved_text)
    };
    let fifo_used = if req.fifo_text.is_empty() {
        0
    } else {
        count_tokens(&req.fifo_text)
    };

    let total_used = system_and_core_used + summary_used + retrieved_used + fifo_used;
    let usage_ratio = (total_used as f64) / (max_tokens as f64);

    let pressure_level = if usage_ratio >= req.evict_ratio {
        "evict"
    } else if usage_ratio >= req.warn_ratio {
        "warn"
    } else {
        "ok"
    }
    .to_string();

    ContextBudgetBreakdown {
        max_tokens,
        system_and_core_budget,
        summary_budget,
        retrieved_budget,
        fifo_budget,
        system_and_core_used,
        summary_used,
        retrieved_used,
        fifo_used,
        total_used,
        usage_ratio,
        pressure_level,
    }
}

pub fn resolve_memgpt_mode(model_id: &str) -> String {
    let lower = model_id.to_lowercase();
    if lower.contains("nano") || lower.contains("built-in") || lower.contains("e2b") {
        "fallback".to_string()
    } else {
        "capable".to_string()
    }
}

pub fn parse_memgpt_tool_calls(raw: &str) -> ParsedMemGptOutput {
    let mut calls = Vec::new();
    let mut visible = String::with_capacity(raw.len());
    let mut cursor = 0usize;

    let open_tag = "<mem_call>";
    let close_tag = "</mem_call>";
    let lower = raw.to_lowercase();

    while cursor < raw.len() {
        let Some(rel_start) = lower[cursor..].find(open_tag) else {
            visible.push_str(&raw[cursor..]);
            break;
        };
        let start = cursor + rel_start;
        visible.push_str(&raw[cursor..start]);

        let body_start = start + open_tag.len();
        let Some(rel_end) = lower[body_start..].find(close_tag) else {
            // Unclosed tag: leave remaining text untouched to avoid dropping user content
            visible.push_str(&raw[start..]);
            break;
        };
        let end = body_start + rel_end;
        let json_body = raw[body_start..end].trim();

        if let Ok(Value::Object(obj)) = serde_json::from_str::<Value>(json_body) {
            if let Some(tool) = obj.get("tool").and_then(Value::as_str) {
                if ALLOWED_TOOLS.contains(&tool) {
                    let args = match obj.get("args") {
                        Some(v) if v.is_object() => v.clone(),
                        _ => Value::Object(serde_json::Map::new()),
                    };
                    let heartbeat = obj
                        .get("heartbeat")
                        .and_then(Value::as_bool)
                        .unwrap_or(false);
                    calls.push(MemGptToolCall {
                        tool: tool.to_string(),
                        args,
                        heartbeat,
                    });
                }
            }
        }
        cursor = end + close_tag.len();
    }

    ParsedMemGptOutput {
        calls,
        visible_text: visible.trim().to_string(),
    }
}

pub fn format_tool_results_observation(results: &[MemGptToolResultInput]) -> String {
    results
        .iter()
        .map(|r| {
            let payload = if r.ok {
                serde_json::to_string(r.output.as_ref().unwrap_or(&Value::Null))
                    .unwrap_or_else(|_| "null".to_string())
            } else {
                format!("ERROR: {}", r.error.as_deref().unwrap_or("Unknown error"))
            };
            format!(
                "<mem_result tool=\"{}\" ok=\"{}\">\n{}\n</mem_result>",
                r.tool, r.ok, payload
            )
        })
        .collect::<Vec<_>>()
        .join("\n")
}

pub fn extract_salient_fact_heuristic(user_prompt: &str) -> Option<String> {
    let trimmed = user_prompt.trim();
    let len = trimmed.chars().count();
    if !(18..=400).contains(&len) {
        return None;
    }
    let lower = trimmed.to_lowercase();
    const PATTERNS: [&str; 10] = [
        "remember that",
        "my name is",
        "i prefer",
        "i work as",
        "i work at",
        "i work on",
        "i live in",
        "always use",
        "never use",
        "please note",
    ];
    if PATTERNS.iter().any(|p| contains_word_phrase(&lower, p)) {
        Some(trimmed.to_string())
    } else {
        None
    }
}

fn contains_word_phrase(haystack: &str, phrase: &str) -> bool {
    let mut start = 0usize;
    while let Some(rel) = haystack[start..].find(phrase) {
        let idx = start + rel;
        let end = idx + phrase.len();
        let before_ok = idx == 0
            || !haystack[..idx]
                .chars()
                .next_back()
                .map(|c| c.is_alphanumeric() || c == '_')
                .unwrap_or(false);
        let after_ok = end == haystack.len()
            || !haystack[end..]
                .chars()
                .next()
                .map(|c| c.is_alphanumeric() || c == '_')
                .unwrap_or(false);
        if before_ok && after_ok {
            return true;
        }
        start = end;
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tokenizer::clear_tokenizer;

    #[test]
    fn formats_core_memory_xml_and_skips_empty() {
        let xml = format_core_memory_xml(&[
            CoreBlockInput {
                label: "project_brief".into(),
                content: "Build a Kanban board".into(),
                char_limit: 500,
            },
            CoreBlockInput {
                label: "empty_block".into(),
                content: "   ".into(),
                char_limit: 500,
            },
        ]);
        assert!(xml.contains("<project_brief chars=\"20/500\">"));
        assert!(!xml.contains("empty_block"));
    }

    #[test]
    fn parses_valid_tool_calls_and_strips_malformed() {
        let raw = r#"Thinking... <mem_call>{"tool":"core_memory_append","args":{"label":"human","content":"Uses Rust"},"heartbeat":true}</mem_call> <mem_call>{bad json}</mem_call> Done."#;
        let parsed = parse_memgpt_tool_calls(raw);
        assert_eq!(parsed.calls.len(), 1);
        assert_eq!(parsed.calls[0].tool, "core_memory_append");
        assert!(parsed.calls[0].heartbeat);
        assert_eq!(parsed.visible_text, "Thinking...   Done.");
    }

    #[test]
    fn computes_budget_pressure_levels() {
        clear_tokenizer();
        let res = compute_context_budget(ContextBudgetRequest {
            max_context_tokens: 8000,
            warn_ratio: 0.7,
            evict_ratio: 0.85,
            system_and_core_text: "a".repeat(400),
            summary_text: String::new(),
            retrieved_text: String::new(),
            fifo_text: "hello ".repeat(100),
        });
        assert_eq!(res.system_and_core_budget, 1600);
        assert_eq!(res.summary_budget, 1200);
        assert_eq!(res.retrieved_budget, 1200);
        assert_eq!(res.fifo_budget, 4000);
        assert_eq!(res.pressure_level, "ok");
    }

    #[test]
    fn extracts_salient_facts_only_when_matching() {
        assert!(extract_salient_fact_heuristic("Always use strict TypeScript mode.").is_some());
        assert!(extract_salient_fact_heuristic("Hi, how are you doing today?").is_none());
    }

    #[test]
    fn validates_core_memory_mutations() {
        let ok = apply_core_memory_mutation("a", 20, "append", "b", None);
        assert!(ok.ok);
        assert_eq!(ok.content, "a\nb");

        let replaced = apply_core_memory_mutation("stack: js", 64, "replace", "ts", Some("js"));
        assert!(replaced.ok);
        assert_eq!(replaced.content, "stack: ts");

        let missing = apply_core_memory_mutation("stack: js", 64, "replace", "ts", Some("python"));
        assert!(!missing.ok);
    }
}
