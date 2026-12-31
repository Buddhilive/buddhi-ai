use crate::tokenizer::{count_tokens, truncate_to_tokens};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

pub const MAX_LOG_DIGEST_TOKENS: usize = 400;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LogDigestRequest {
    #[serde(default)]
    pub stdout: String,
    #[serde(default)]
    pub stderr: String,
    pub max_tokens: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LogDigestResult {
    pub digest: String,
    pub tokens: usize,
    pub file_pointers: Vec<String>,
    pub error_line_count: usize,
    pub truncated: bool,
}

fn strip_ansi(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\x1b' && chars.peek() == Some(&'[') {
            chars.next();
            for ch in chars.by_ref() {
                if ch.is_ascii_alphabetic() {
                    break;
                }
            }
        } else {
            out.push(c);
        }
    }
    out
}

fn is_error_or_frame_line(line: &str) -> bool {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return false;
    }
    let lower = trimmed.to_ascii_lowercase();
    lower.contains("error")
        || lower.contains("fail")
        || lower.contains("exception")
        || lower.contains("traceback")
        || lower.contains("syntaxerror")
        || lower.contains("typeerror")
        || lower.contains("assertion")
        || lower.contains("cannot find")
        || lower.contains("expected ")
        || trimmed.starts_with("at ")
        || trimmed.starts_with("File \"")
        || trimmed.starts_with("❯")
        || trimmed.starts_with("×")
        || trimmed.contains("error TS")
}

fn has_source_extension(path: &str) -> bool {
    path.ends_with(".ts")
        || path.ends_with(".tsx")
        || path.ends_with(".js")
        || path.ends_with(".jsx")
        || path.ends_with(".py")
        || path.ends_with(".rs")
        || path.ends_with(".json")
}

fn extract_file_pointer(line: &str) -> Option<String> {
    // Match patterns like `src/store.ts:42:10` or `src/store.ts(42,10)` or `src/store.ts(42)` or `File "app.py", line 12`
    let trimmed = line.trim();
    if let Some(pos) = trimmed.find("File \"") {
        let rest = &trimmed[pos + 6..];
        if let Some(end_q) = rest.find('"') {
            let file = &rest[..end_q];
            if let Some(line_pos) = rest[end_q..].find("line ") {
                let num: String = rest[end_q + line_pos + 5..]
                    .chars()
                    .take_while(|c| c.is_ascii_digit())
                    .collect();
                if !num.is_empty() {
                    return Some(format!("{file}:{num}"));
                }
            }
            return Some(file.to_string());
        }
    }

    for token in trimmed.split_whitespace() {
        let clean = token.trim_matches(|c: char| matches!(c, '(' | ')' | '[' | ']' | ',' | ';' | ':'));

        // Handle TypeScript compiler format: `path(line,col)` or `path(line)`
        if let Some(paren_idx) = clean.find('(') {
            let path_part = &clean[..paren_idx];
            let rest = &clean[paren_idx + 1..];
            let line_digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
            if has_source_extension(path_part) && !line_digits.is_empty() {
                return Some(format!("{path_part}:{line_digits}"));
            }
        }

        // Handle standard `path:line(:col)` format
        if let Some(colon_idx) = clean.find(':') {
            let path_part = &clean[..colon_idx];
            let rest = &clean[colon_idx + 1..];
            let line_digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
            if has_source_extension(path_part) && !line_digits.is_empty() {
                return Some(format!("{path_part}:{line_digits}"));
            }
        }
    }
    None
}

pub fn digest_log(req: LogDigestRequest) -> LogDigestResult {
    let max_tokens = req
        .max_tokens
        .unwrap_or(MAX_LOG_DIGEST_TOKENS)
        .min(MAX_LOG_DIGEST_TOKENS);

    let combined = match (req.stderr.trim().is_empty(), req.stdout.trim().is_empty()) {
        (false, false) => format!("{}\n{}", strip_ansi(&req.stderr), strip_ansi(&req.stdout)),
        (false, true) => strip_ansi(&req.stderr),
        (true, false) => strip_ansi(&req.stdout),
        (true, true) => {
            return LogDigestResult {
                digest: String::new(),
                tokens: 0,
                file_pointers: Vec::new(),
                error_line_count: 0,
                truncated: false,
            }
        }
    };

    let raw_lines: Vec<&str> = combined
        .lines()
        .map(|l| l.trim_end())
        .filter(|l| !l.trim().is_empty())
        .collect();

    let mut file_pointers: Vec<String> = Vec::new();
    let mut seen_ptrs: HashSet<String> = HashSet::new();
    let mut error_lines: Vec<String> = Vec::new();
    let mut seen_lines: HashSet<String> = HashSet::new();

    for line in &raw_lines {
        if let Some(ptr) = extract_file_pointer(line) {
            if seen_ptrs.insert(ptr.clone()) {
                file_pointers.push(ptr);
            }
        }
        if is_error_or_frame_line(line) {
            let key = line.trim().to_string();
            if seen_lines.insert(key) {
                error_lines.push((*line).to_string());
            }
        }
    }

    let error_line_count = error_lines.len();
    let mut selected: Vec<String> = Vec::new();

    // Head context (first 3 lines)
    for line in raw_lines.iter().take(3) {
        if !selected.iter().any(|s| s == line) {
            selected.push((*line).to_string());
        }
    }

    // Extracted error & stack-frame lines
    for line in &error_lines {
        if !selected.iter().any(|s| s == line) {
            selected.push(line.clone());
        }
    }

    // Tail context (last 5 lines)
    let tail_start = raw_lines.len().saturating_sub(5);
    for line in &raw_lines[tail_start..] {
        if !selected.iter().any(|s| s == line) {
            selected.push((*line).to_string());
        }
    }

    let joined = selected.join("\n");
    let orig_tokens = count_tokens(&joined);
    if orig_tokens <= max_tokens {
        return LogDigestResult {
            digest: joined,
            tokens: orig_tokens,
            file_pointers,
            error_line_count,
            truncated: false,
        };
    }

    let truncated_digest = truncate_to_tokens(&joined, max_tokens, "\n...[log-truncated]");
    let tokens = count_tokens(&truncated_digest);
    LogDigestResult {
        digest: truncated_digest,
        tokens,
        file_pointers,
        error_line_count,
        truncated: true,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tokenizer::clear_tokenizer;

    #[test]
    fn extracts_errors_file_pointers_and_respects_400_token_cap() {
        clear_tokenizer();
        let noisy_stdout = "info: compiling module chunk...\n".repeat(120);
        let stderr = "\x1b[31mERROR\x1b[0m src/store.ts:42:10 - error TS2322: Type 'number' is not assignable to type 'string'.\n    at compileModule (src/compiler.ts:88:5)\nFAIL src/store.spec.ts\n";
        let res = digest_log(LogDigestRequest {
            stdout: noisy_stdout,
            stderr: stderr.into(),
            max_tokens: Some(400),
        });

        assert!(res.tokens <= 400);
        assert!(res.digest.contains("TS2322"));
        assert!(!res.digest.contains("\x1b["));
        assert!(res.file_pointers.contains(&"src/store.ts:42".to_string()));
        assert!(res.file_pointers.contains(&"src/compiler.ts:88".to_string()));
    }

    #[test]
    fn extracts_typescript_paren_file_pointers() {
        clear_tokenizer();
        let stderr = "src/components/RecipeCard.tsx(14,5): error TS1005: Unclosed '{'\nsrc/lib/data.ts(9): error TS2307: Cannot find module './missing'\n";
        let res = digest_log(LogDigestRequest {
            stdout: String::new(),
            stderr: stderr.into(),
            max_tokens: Some(400),
        });

        assert!(res.file_pointers.contains(&"src/components/RecipeCard.tsx:14".to_string()));
        assert!(res.file_pointers.contains(&"src/lib/data.ts:9".to_string()));
        assert_eq!(res.error_line_count, 2);
    }
}
