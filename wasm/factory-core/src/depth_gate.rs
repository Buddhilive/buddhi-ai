use crate::tokenizer::{count_tokens, truncate_to_tokens};
use serde::{Deserialize, Serialize};

pub const MAX_RLM_DEPTH: u32 = 1;
pub const MAX_RLM_OUTPUT_TOKENS: usize = 600;
pub const MAX_RLM_LIMIT: u32 = 50;
pub const MAX_FILE_SLICE_LINES: u32 = 120;

const ALLOWED_TABLES: [&str; 3] = ["ast_symbols", "ast_edges", "factory_files"];

const FORBIDDEN_KEYWORDS: [&str; 27] = [
    "INSERT",
    "UPDATE",
    "DELETE",
    "DROP",
    "ALTER",
    "CREATE",
    "TRUNCATE",
    "GRANT",
    "REVOKE",
    "COPY",
    "EXECUTE",
    "EXEC",
    "DO",
    "CALL",
    "SET",
    "VACUUM",
    "ANALYZE",
    "WITH",
    "INTO",
    "UNION",
    "INTERSECT",
    "EXCEPT",
    "EXPLAIN",
    "LOCK",
    "LISTEN",
    "NOTIFY",
    "PREPARE",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum RlmQuery {
    FindSymbol {
        pattern: String,
        #[serde(default)]
        file_path: Option<String>,
        #[serde(default)]
        symbol_kind: Option<String>,
        #[serde(default)]
        limit: Option<u32>,
    },
    GetEdges {
        symbol_id: String,
        #[serde(default)]
        relation: Option<String>,
        #[serde(default)]
        limit: Option<u32>,
    },
    ReadFileSlice {
        file_path: String,
        start_line: u32,
        end_line: u32,
    },
    ReadOnlySql {
        sql: String,
        #[serde(default)]
        limit: Option<u32>,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DepthGateRequest {
    pub current_depth: u32,
    pub project_id: String,
    pub query: RlmQuery,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ValidatedSqlPlan {
    pub allowed: bool,
    pub next_depth: u32,
    pub max_output_tokens: usize,
    pub sql: Option<String>,
    pub params: Vec<serde_json::Value>,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RlmCappedOutput {
    pub content: String,
    pub tokens: usize,
    pub truncated: bool,
}

fn deny(current_depth: u32, reason: impl Into<String>) -> ValidatedSqlPlan {
    ValidatedSqlPlan {
        allowed: false,
        next_depth: current_depth.saturating_add(1),
        max_output_tokens: MAX_RLM_OUTPUT_TOKENS,
        sql: None,
        params: Vec::new(),
        reason: Some(reason.into()),
    }
}

pub fn validate_rlm_query(req: DepthGateRequest) -> ValidatedSqlPlan {
    let next_depth = req.current_depth.saturating_add(1);
    if next_depth > MAX_RLM_DEPTH {
        return deny(
            req.current_depth,
            format!(
                "RLM depth cap exceeded: current_depth={} -> next_depth={} (max allowed is {}).",
                req.current_depth, next_depth, MAX_RLM_DEPTH
            ),
        );
    }

    if req.project_id.trim().is_empty() {
        return deny(req.current_depth, "project_id is required for RLM inspection.");
    }

    match req.query {
        RlmQuery::FindSymbol {
            pattern,
            file_path,
            symbol_kind,
            limit,
        } => {
            let safe_limit = limit.unwrap_or(20).clamp(1, MAX_RLM_LIMIT);
            let mut sql = String::from(
                "SELECT id, file_path, symbol_name, symbol_kind, signature, start_line, end_line FROM ast_symbols WHERE project_id = $1 AND (symbol_name ILIKE $2 OR signature ILIKE $2)",
            );
            let mut params: Vec<serde_json::Value> = vec![
                serde_json::Value::String(req.project_id),
                serde_json::Value::String(format!("%{}%", pattern.trim())),
            ];
            if let Some(fp) = file_path.filter(|s| !s.trim().is_empty()) {
                params.push(serde_json::Value::String(fp));
                sql.push_str(&format!(" AND file_path = ${}", params.len()));
            }
            if let Some(kind) = symbol_kind.filter(|s| !s.trim().is_empty()) {
                params.push(serde_json::Value::String(kind));
                sql.push_str(&format!(" AND symbol_kind = ${}", params.len()));
            }
            params.push(serde_json::Value::Number(safe_limit.into()));
            sql.push_str(&format!(
                " ORDER BY file_path ASC, start_line ASC LIMIT ${}",
                params.len()
            ));

            ValidatedSqlPlan {
                allowed: true,
                next_depth,
                max_output_tokens: MAX_RLM_OUTPUT_TOKENS,
                sql: Some(sql),
                params,
                reason: None,
            }
        }
        RlmQuery::GetEdges {
            symbol_id,
            relation,
            limit,
        } => {
            if symbol_id.trim().is_empty() {
                return deny(req.current_depth, "symbol_id must be non-empty.");
            }
            let safe_limit = limit.unwrap_or(25).clamp(1, MAX_RLM_LIMIT);
            let mut sql = String::from(
                "SELECT e.source_id, e.target_id, e.relation, s.file_path, s.symbol_name, s.signature FROM ast_edges e JOIN ast_symbols s ON s.id = e.target_id AND s.project_id = e.project_id WHERE e.project_id = $1 AND (e.source_id = $2 OR e.target_id = $2)",
            );
            let mut params: Vec<serde_json::Value> = vec![
                serde_json::Value::String(req.project_id),
                serde_json::Value::String(symbol_id),
            ];
            if let Some(rel) = relation.filter(|s| !s.trim().is_empty()) {
                params.push(serde_json::Value::String(rel));
                sql.push_str(&format!(" AND e.relation = ${}", params.len()));
            }
            params.push(serde_json::Value::Number(safe_limit.into()));
            sql.push_str(&format!(" LIMIT ${}", params.len()));

            ValidatedSqlPlan {
                allowed: true,
                next_depth,
                max_output_tokens: MAX_RLM_OUTPUT_TOKENS,
                sql: Some(sql),
                params,
                reason: None,
            }
        }
        RlmQuery::ReadFileSlice {
            file_path,
            start_line,
            end_line,
        } => {
            if file_path.trim().is_empty() {
                return deny(req.current_depth, "file_path must be non-empty.");
            }
            let start = start_line.max(1);
            let end = end_line.max(start).min(start + MAX_FILE_SLICE_LINES - 1);
            let sql = String::from(
                "SELECT path, language, content FROM factory_files WHERE project_id = $1 AND path = $2 LIMIT 1",
            );
            let params = vec![
                serde_json::Value::String(req.project_id),
                serde_json::Value::String(file_path),
                serde_json::Value::Number(start.into()),
                serde_json::Value::Number(end.into()),
            ];

            ValidatedSqlPlan {
                allowed: true,
                next_depth,
                max_output_tokens: MAX_RLM_OUTPUT_TOKENS,
                sql: Some(sql),
                params,
                reason: None,
            }
        }
        RlmQuery::ReadOnlySql { sql, limit } => {
            let safe_limit = limit.unwrap_or(25).clamp(1, MAX_RLM_LIMIT);
            match validate_raw_select_sql(&sql, &req.project_id, safe_limit) {
                Ok((rewritten, params)) => ValidatedSqlPlan {
                    allowed: true,
                    next_depth,
                    max_output_tokens: MAX_RLM_OUTPUT_TOKENS,
                    sql: Some(rewritten),
                    params,
                    reason: None,
                },
                Err(reason) => deny(req.current_depth, reason),
            }
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum SqlToken {
    Word(String),
    StringLit(String),
    Number(String),
    Punct(char),
}

fn tokenize_sql(sql: &str) -> Result<Vec<SqlToken>, String> {
    let mut tokens = Vec::new();
    let chars: Vec<char> = sql.chars().collect();
    let mut i = 0;

    while i < chars.len() {
        let c = chars[i];
        if c.is_whitespace() {
            i += 1;
            continue;
        }
        if c == '-' && i + 1 < chars.len() && chars[i + 1] == '-' {
            return Err("SQL line comments (--) are forbidden.".into());
        }
        if c == '/' && i + 1 < chars.len() && chars[i + 1] == '*' {
            return Err("SQL block comments (/* */) are forbidden.".into());
        }
        if c == ';' {
            return Err("Multiple SQL statements (;) are forbidden.".into());
        }
        if c == '$' && i + 1 < chars.len() && chars[i + 1] == '$' {
            return Err("Dollar-quoted SQL strings ($$) are forbidden.".into());
        }
        if c == '\'' {
            i += 1;
            let mut buf = String::new();
            let mut closed = false;
            while i < chars.len() {
                if chars[i] == '\'' {
                    if i + 1 < chars.len() && chars[i + 1] == '\'' {
                        buf.push('\'');
                        i += 2;
                    } else {
                        closed = true;
                        i += 1;
                        break;
                    }
                } else {
                    buf.push(chars[i]);
                    i += 1;
                }
            }
            if !closed {
                return Err("Unterminated SQL string literal.".into());
            }
            tokens.push(SqlToken::StringLit(buf));
        } else if c.is_ascii_alphabetic() || c == '_' {
            let start = i;
            while i < chars.len() && (chars[i].is_ascii_alphanumeric() || chars[i] == '_') {
                i += 1;
            }
            let word: String = chars[start..i].iter().collect();
            tokens.push(SqlToken::Word(word));
        } else if c.is_ascii_digit() {
            let start = i;
            while i < chars.len() && (chars[i].is_ascii_digit() || chars[i] == '.') {
                i += 1;
            }
            let num: String = chars[start..i].iter().collect();
            tokens.push(SqlToken::Number(num));
        } else {
            tokens.push(SqlToken::Punct(c));
            i += 1;
        }
    }

    Ok(tokens)
}

fn validate_raw_select_sql(
    raw: &str,
    project_id: &str,
    default_limit: u32,
) -> Result<(String, Vec<serde_json::Value>), String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("SQL query must be non-empty.".into());
    }

    let tokens = tokenize_sql(trimmed)?;
    if tokens.is_empty() {
        return Err("SQL query contains no tokens.".into());
    }

    match &tokens[0] {
        SqlToken::Word(w) if w.eq_ignore_ascii_case("SELECT") => {}
        _ => return Err("Only read-only SELECT queries are permitted.".into()),
    }

    let mut tables_referenced: Vec<String> = Vec::new();
    let mut has_limit = false;

    for (idx, tok) in tokens.iter().enumerate() {
        if let SqlToken::Word(w) = tok {
            let upper = w.to_ascii_uppercase();
            if idx > 0 && upper == "SELECT" {
                return Err("Nested SELECT subqueries are forbidden.".into());
            }
            if FORBIDDEN_KEYWORDS.contains(&upper.as_str()) {
                return Err(format!("Forbidden SQL keyword '{upper}' in RLM inspection query."));
            }
            if upper.starts_with("PG_") || upper == "INFORMATION_SCHEMA" || upper.starts_with("LO_") {
                return Err(format!("Access to system catalog/function '{w}' is forbidden."));
            }
            if upper == "FROM" || upper == "JOIN" {
                let next = tokens
                    .get(idx + 1)
                    .ok_or_else(|| format!("Expected table name after {upper}."))?;
                match next {
                    SqlToken::Word(table) => {
                        let lower = table.to_ascii_lowercase();
                        if !ALLOWED_TABLES.contains(&lower.as_str()) {
                            return Err(format!(
                                "Table '{table}' is not whitelisted (allowed: ast_symbols, ast_edges, factory_files)."
                            ));
                        }
                        tables_referenced.push(lower);
                    }
                    _ => return Err(format!("Expected whitelisted table identifier after {upper}.")),
                }
            }
            if upper == "LIMIT" {
                has_limit = true;
                let next = tokens.get(idx + 1);
                match next {
                    Some(SqlToken::Number(n)) => {
                        let parsed: u32 = n
                            .parse()
                            .map_err(|_| "LIMIT must be a positive integer.".to_string())?;
                        if parsed == 0 || parsed > MAX_RLM_LIMIT {
                            return Err(format!(
                                "LIMIT {parsed} exceeds maximum allowed ({MAX_RLM_LIMIT})."
                            ));
                        }
                    }
                    _ => return Err("LIMIT must be followed by a numeric literal.".into()),
                }
            }
        }
    }

    if tables_referenced.is_empty() {
        return Err("SELECT query must reference at least one whitelisted table.".into());
    }

    // Wrap in a safe outer scope enforcing project_id if only one table is queried, or require project_id filter
    // Better: reject if user didn't scope project_id OR wrap via outer SELECT with project_id = $1?
    // Since the inner SELECT might not project `project_id`, we verify the query scopes by project_id = $1
    // OR we inject a project_id predicate cleanly if absent.
    // Checking whether `$1` is already used: disallow raw positional parameters `$` in user SQL to avoid mismatch.
    if tokens.iter().any(|t| matches!(t, SqlToken::Punct('$'))) {
        return Err("Raw positional parameters ($N) are not allowed in SLM SQL; project_id is bound automatically.".into());
    }

    let primary_table = &tables_referenced[0];
    let mut rewritten = inject_project_scope(trimmed, primary_table);

    if !has_limit {
        rewritten.push_str(&format!(" LIMIT {default_limit}"));
    }

    Ok((rewritten, vec![serde_json::Value::String(project_id.to_string())]))
}

fn find_keyword_byte_pos(sql: &str, keyword: &str) -> Option<usize> {
    let upper = sql.to_ascii_uppercase();
    let k_upper = keyword.to_ascii_uppercase();
    let mut start = 0usize;
    while let Some(rel) = upper[start..].find(&k_upper) {
        let abs = start + rel;
        let before_ok = abs == 0
            || !upper.as_bytes()[abs - 1].is_ascii_alphanumeric()
                && upper.as_bytes()[abs - 1] != b'_';
        let after = abs + k_upper.len();
        let after_ok = after == upper.len()
            || !upper.as_bytes()[after].is_ascii_alphanumeric()
                && upper.as_bytes()[after] != b'_';
        if before_ok && after_ok {
            return Some(abs);
        }
        start = after;
    }
    None
}

fn inject_project_scope(sql: &str, primary_table: &str) -> String {
    let tail_pos = ["ORDER", "GROUP", "LIMIT"]
        .iter()
        .filter_map(|kw| find_keyword_byte_pos(sql, kw))
        .min()
        .unwrap_or(sql.len());

    let head = sql[..tail_pos].trim_end();
    let tail = sql[tail_pos..].trim_start();

    let scoped_head = if let Some(where_pos) = find_keyword_byte_pos(head, "WHERE") {
        let before = &head[..where_pos + "WHERE".len()];
        let cond = head[where_pos + "WHERE".len()..].trim();
        format!("{before} {primary_table}.project_id = $1 AND ({cond})")
    } else {
        format!("{head} WHERE {primary_table}.project_id = $1")
    };

    if tail.is_empty() {
        scoped_head
    } else {
        format!("{scoped_head} {tail}")
    }
}

pub fn cap_rlm_output(text: &str, max_tokens: Option<usize>) -> RlmCappedOutput {
    let cap = max_tokens
        .unwrap_or(MAX_RLM_OUTPUT_TOKENS)
        .min(MAX_RLM_OUTPUT_TOKENS);
    let orig_tokens = count_tokens(text);
    if orig_tokens <= cap {
        return RlmCappedOutput {
            content: text.to_string(),
            tokens: orig_tokens,
            truncated: false,
        };
    }
    let truncated = truncate_to_tokens(text, cap, "\n...[rlm-slice-truncated]");
    let tokens = count_tokens(&truncated);
    RlmCappedOutput {
        content: truncated,
        tokens,
        truncated: true,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enforces_hard_depth_1_cap() {
        let ok = validate_rlm_query(DepthGateRequest {
            current_depth: 0,
            project_id: "proj-1".into(),
            query: RlmQuery::FindSymbol {
                pattern: "Store".into(),
                file_path: None,
                symbol_kind: None,
                limit: Some(10),
            },
        });
        assert!(ok.allowed);
        assert_eq!(ok.next_depth, 1);

        let blocked = validate_rlm_query(DepthGateRequest {
            current_depth: 1,
            project_id: "proj-1".into(),
            query: RlmQuery::FindSymbol {
                pattern: "Store".into(),
                file_path: None,
                symbol_kind: None,
                limit: Some(10),
            },
        });
        assert!(!blocked.allowed);
        assert!(blocked.reason.unwrap().contains("depth cap"));
    }

    #[test]
    fn blocks_sql_injection_and_non_whitelisted_tables() {
        let attacks = vec![
            "DELETE FROM ast_symbols",
            "SELECT * FROM ast_symbols; DROP TABLE factory_projects",
            "SELECT * FROM factory_projects LIMIT 5",
            "SELECT * FROM ast_symbols WHERE symbol_name = 'x' -- comment",
            "SELECT * FROM ast_symbols UNION SELECT * FROM factory_files",
            "SELECT * FROM (SELECT * FROM ast_symbols) sub",
            "SELECT * FROM ast_symbols LIMIT 500",
        ];

        for attack in attacks {
            let res = validate_rlm_query(DepthGateRequest {
                current_depth: 0,
                project_id: "proj-1".into(),
                query: RlmQuery::ReadOnlySql {
                    sql: attack.into(),
                    limit: None,
                },
            });
            assert!(!res.allowed, "Expected attack to be blocked: {attack}");
        }
    }

    #[test]
    fn allows_valid_select_and_injects_project_scope_and_limit() {
        let res = validate_rlm_query(DepthGateRequest {
            current_depth: 0,
            project_id: "proj-42".into(),
            query: RlmQuery::ReadOnlySql {
                sql: "SELECT symbol_name, signature FROM ast_symbols WHERE symbol_kind = 'function' ORDER BY start_line ASC".into(),
                limit: Some(15),
            },
        });
        assert!(res.allowed);
        let sql = res.sql.unwrap();
        assert!(sql.contains("ast_symbols.project_id = $1 AND (symbol_kind = 'function')"));
        assert!(sql.ends_with("LIMIT 15"));
        assert_eq!(res.params, vec![serde_json::json!("proj-42")]);
    }
}
