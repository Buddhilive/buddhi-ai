use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashSet;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Mem0ExtractedFact {
    pub text: String,
    pub scope: String,
    pub tags: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Mem0ExtractedTriplet {
    pub source: String,
    pub source_type: String,
    pub relation: String,
    pub target: String,
    pub target_type: String,
    pub scope: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Mem0ExtractionOutput {
    pub facts: Vec<Mem0ExtractedFact>,
    pub triplets: Vec<Mem0ExtractedTriplet>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Mem0FactOperation {
    pub op: String,
    pub target_id: Option<String>,
    pub text: String,
    pub scope: String,
    pub tags: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Mem0RelationOperation {
    pub op: String,
    pub target_relation_id: Option<String>,
    pub source: String,
    pub source_type: String,
    pub relation: String,
    pub target: String,
    pub target_type: String,
    pub scope: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Mem0ReconcileOutput {
    pub fact_ops: Vec<Mem0FactOperation>,
    pub relation_ops: Vec<Mem0RelationOperation>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Mem0ExistingFact {
    pub id: String,
    pub content: String,
    #[serde(default)]
    pub scope: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Mem0ExistingRelation {
    pub relation_id: String,
    pub source_name: String,
    pub relation: String,
    pub target_name: String,
    #[serde(default)]
    pub scope: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Mem0DeterministicReconcileRequest {
    pub extracted: Mem0ExtractionOutput,
    pub existing_facts: Vec<Mem0ExistingFact>,
    pub existing_relations: Vec<Mem0ExistingRelation>,
    /// Exact duplicate threshold (default 0.85)
    pub noop_threshold: Option<f64>,
    /// Conflict/refinement update threshold (default 0.52)
    pub update_threshold: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SalienceRequest {
    pub importance: f64,
    pub age_hours: f64,
    pub relevance: f64,
    /// Decay factor per hour (default 0.992)
    pub decay_per_hour: Option<f64>,
}

pub fn normalize_entity_name(name: &str) -> String {
    name.trim()
        .to_lowercase()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

pub fn normalize_relation(relation: &str) -> String {
    let joined = relation
        .trim()
        .to_uppercase()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join("_");
    truncate_chars(&joined, 64)
}

fn normalize_scope(value: Option<&str>) -> String {
    match value {
        Some("persona") => "persona".to_string(),
        Some("thread") => "thread".to_string(),
        _ => "user".to_string(),
    }
}

fn normalize_lifecycle_op(value: Option<&str>) -> &'static str {
    match value.map(|s| s.trim().to_uppercase()).as_deref() {
        Some("ADD") => "ADD",
        Some("UPDATE") => "UPDATE",
        Some("DELETE") => "DELETE",
        _ => "NOOP",
    }
}

fn truncate_chars(s: &str, max_chars: usize) -> String {
    s.chars().take(max_chars).collect()
}

pub fn safe_parse_json_object(raw: &str) -> Option<Value> {
    if raw.trim().is_empty() {
        return None;
    }
    let mut text = raw.trim().to_string();

    // Extract fenced ```json ... ``` block if present
    let lower = text.to_lowercase();
    if let Some(fence_start) = lower.find("```") {
        let after_ticks = fence_start + 3;
        if let Some(nl) = text[after_ticks..].find('\n') {
            let content_start = after_ticks + nl + 1;
            if let Some(fence_end) = text[content_start..].find("```") {
                text = text[content_start..content_start + fence_end].trim().to_string();
            }
        }
    }

    let first_brace = text.find('{')?;
    let last_brace = text.rfind('}')?;
    if last_brace <= first_brace {
        return None;
    }
    let candidate = &text[first_brace..=last_brace];
    if let Ok(v) = serde_json::from_str::<Value>(candidate) {
        if v.is_object() {
            return Some(v);
        }
    }
    let repaired = strip_trailing_commas(candidate);
    if let Ok(v) = serde_json::from_str::<Value>(&repaired) {
        if v.is_object() {
            return Some(v);
        }
    }
    None
}

fn strip_trailing_commas(input: &str) -> String {
    let chars: Vec<char> = input.chars().collect();
    let mut out = String::with_capacity(input.len());
    let mut in_string = false;
    let mut escaped = false;
    let mut i = 0;

    while i < chars.len() {
        let ch = chars[i];
        if in_string {
            out.push(ch);
            if escaped {
                escaped = false;
            } else if ch == '\\' {
                escaped = true;
            } else if ch == '"' {
                in_string = false;
            }
            i += 1;
            continue;
        }
        if ch == '"' {
            in_string = true;
            out.push(ch);
            i += 1;
            continue;
        }
        if ch == ',' {
            let mut j = i + 1;
            while j < chars.len() && chars[j].is_whitespace() {
                j += 1;
            }
            if j < chars.len() && (chars[j] == '}' || chars[j] == ']') {
                i += 1;
                continue;
            }
        }
        out.push(ch);
        i += 1;
    }
    out
}

pub fn normalize_mem0_pass1(obj: Option<&Value>) -> Mem0ExtractionOutput {
    let Some(map) = obj.and_then(Value::as_object) else {
        return Mem0ExtractionOutput {
            facts: Vec::new(),
            triplets: Vec::new(),
        };
    };

    let mut facts = Vec::new();
    if let Some(arr) = map.get("facts").and_then(Value::as_array) {
        for item in arr {
            let Some(rec) = item.as_object() else { continue };
            let text = rec
                .get("text")
                .and_then(Value::as_str)
                .map(str::trim)
                .unwrap_or("");
            if text.is_empty() {
                continue;
            }
            let tags = rec
                .get("tags")
                .and_then(Value::as_array)
                .map(|t| {
                    t.iter()
                        .filter_map(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .take(6)
                        .map(|s| s.to_string())
                        .collect::<Vec<_>>()
                })
                .unwrap_or_default();
            facts.push(Mem0ExtractedFact {
                text: truncate_chars(text, 500),
                scope: normalize_scope(rec.get("scope").and_then(Value::as_str)),
                tags,
            });
        }
    }

    let mut triplets = Vec::new();
    if let Some(arr) = map.get("triplets").and_then(Value::as_array) {
        for item in arr {
            let Some(rec) = item.as_object() else { continue };
            let source = rec
                .get("source")
                .and_then(Value::as_str)
                .map(str::trim)
                .unwrap_or("");
            let relation = rec
                .get("relation")
                .and_then(Value::as_str)
                .map(str::trim)
                .unwrap_or("");
            let target = rec
                .get("target")
                .and_then(Value::as_str)
                .map(str::trim)
                .unwrap_or("");
            if source.is_empty() || relation.is_empty() || target.is_empty() {
                continue;
            }
            let source_type = rec
                .get("sourceType")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|s| s.to_lowercase())
                .unwrap_or_else(|| "concept".to_string());
            let target_type = rec
                .get("targetType")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|s| s.to_lowercase())
                .unwrap_or_else(|| "concept".to_string());

            triplets.push(Mem0ExtractedTriplet {
                source: truncate_chars(source, 120),
                source_type,
                relation: normalize_relation(relation),
                target: truncate_chars(target, 120),
                target_type,
                scope: normalize_scope(rec.get("scope").and_then(Value::as_str)),
            });
        }
    }

    Mem0ExtractionOutput { facts, triplets }
}

pub fn parse_mem0_pass1(raw: &str) -> Mem0ExtractionOutput {
    let parsed = safe_parse_json_object(raw);
    normalize_mem0_pass1(parsed.as_ref())
}

pub fn normalize_mem0_pass2(obj: Option<&Value>) -> Mem0ReconcileOutput {
    let Some(map) = obj.and_then(Value::as_object) else {
        return Mem0ReconcileOutput {
            fact_ops: Vec::new(),
            relation_ops: Vec::new(),
        };
    };

    let mut fact_ops = Vec::new();
    if let Some(arr) = map.get("factOps").and_then(Value::as_array) {
        for item in arr {
            let Some(rec) = item.as_object() else { continue };
            let op = normalize_lifecycle_op(rec.get("op").and_then(Value::as_str));
            if op == "NOOP" {
                continue;
            }
            let text = rec
                .get("text")
                .and_then(Value::as_str)
                .map(str::trim)
                .unwrap_or("");
            let target_id = rec
                .get("targetId")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string());
            if (op == "UPDATE" || op == "DELETE") && target_id.is_none() {
                continue;
            }
            if (op == "ADD" || op == "UPDATE") && text.is_empty() {
                continue;
            }
            let tags = rec
                .get("tags")
                .and_then(Value::as_array)
                .map(|t| {
                    t.iter()
                        .filter_map(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .take(6)
                        .map(|s| s.to_string())
                        .collect::<Vec<_>>()
                })
                .unwrap_or_default();
            let reason = rec
                .get("reason")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|s| truncate_chars(s, 200));
            fact_ops.push(Mem0FactOperation {
                op: op.to_string(),
                target_id,
                text: truncate_chars(text, 500),
                scope: normalize_scope(rec.get("scope").and_then(Value::as_str)),
                tags,
                reason,
            });
        }
    }

    let mut relation_ops = Vec::new();
    if let Some(arr) = map.get("relationOps").and_then(Value::as_array) {
        for item in arr {
            let Some(rec) = item.as_object() else { continue };
            let op = normalize_lifecycle_op(rec.get("op").and_then(Value::as_str));
            if op == "NOOP" {
                continue;
            }
            let source = rec
                .get("source")
                .and_then(Value::as_str)
                .map(str::trim)
                .unwrap_or("");
            let relation = rec
                .get("relation")
                .and_then(Value::as_str)
                .map(str::trim)
                .unwrap_or("");
            let target = rec
                .get("target")
                .and_then(Value::as_str)
                .map(str::trim)
                .unwrap_or("");
            let target_relation_id = rec
                .get("targetRelationId")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string());
            if (op == "UPDATE" || op == "DELETE") && target_relation_id.is_none() {
                continue;
            }
            if (op == "ADD" || op == "UPDATE")
                && (source.is_empty() || relation.is_empty() || target.is_empty())
            {
                continue;
            }
            let source_type = rec
                .get("sourceType")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|s| s.to_lowercase())
                .unwrap_or_else(|| "concept".to_string());
            let target_type = rec
                .get("targetType")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|s| s.to_lowercase())
                .unwrap_or_else(|| "concept".to_string());
            let reason = rec
                .get("reason")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|s| truncate_chars(s, 200));
            relation_ops.push(Mem0RelationOperation {
                op: op.to_string(),
                target_relation_id,
                source: truncate_chars(source, 120),
                source_type,
                relation: normalize_relation(relation),
                target: truncate_chars(target, 120),
                target_type,
                scope: normalize_scope(rec.get("scope").and_then(Value::as_str)),
                reason,
            });
        }
    }

    Mem0ReconcileOutput {
        fact_ops,
        relation_ops,
    }
}

pub fn parse_mem0_pass2(raw: &str) -> Mem0ReconcileOutput {
    let parsed = safe_parse_json_object(raw);
    normalize_mem0_pass2(parsed.as_ref())
}

fn content_tokens(text: &str) -> HashSet<String> {
    text.to_lowercase()
        .split(|c: char| !c.is_alphanumeric() && c != '_' && c != '-')
        .filter(|tok| tok.len() >= 2)
        .filter(|tok| {
            !matches!(
                *tok,
                "the" | "and" | "for" | "with" | "from" | "that" | "this" | "into" | "are" | "was"
            )
        })
        .map(|s| s.to_string())
        .collect()
}

fn jaccard_similarity(a: &HashSet<String>, b: &HashSet<String>) -> f64 {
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

fn same_prefix_key(a: &str, b: &str) -> bool {
    let (Some((pa, _)), Some((pb, _))) = (a.split_once(':'), b.split_once(':')) else {
        return false;
    };
    let ka = normalize_entity_name(pa);
    let kb = normalize_entity_name(pb);
    !ka.is_empty() && ka.len() <= 48 && ka == kb
}

/// Deterministic CPU-side Mem0 reconciliation (`ADD` / `UPDATE` / `NOOP`).
/// Avoids burning WebGPU cycles on 2-pass LLM reconciliation during Software Factory builds.
pub fn reconcile_mem0_deterministic(
    req: Mem0DeterministicReconcileRequest,
) -> Mem0ReconcileOutput {
    let noop_threshold = req.noop_threshold.unwrap_or(0.85).clamp(0.5, 1.0);
    let update_threshold = req
        .update_threshold
        .unwrap_or(0.52)
        .clamp(0.25, noop_threshold);

    let mut fact_ops = Vec::new();
    let existing_fact_tokens: Vec<(usize, HashSet<String>, String)> = req
        .existing_facts
        .iter()
        .enumerate()
        .map(|(i, f)| (i, content_tokens(&f.content), normalize_entity_name(&f.content)))
        .collect();

    let mut seen_new_facts: HashSet<String> = HashSet::new();

    for cand in &req.extracted.facts {
        let norm_cand = normalize_entity_name(&cand.text);
        if norm_cand.is_empty() || !seen_new_facts.insert(norm_cand.clone()) {
            continue;
        }
        let cand_toks = content_tokens(&cand.text);

        let mut best: Option<(usize, f64, bool)> = None;
        for (idx, ex_toks, ex_norm) in &existing_fact_tokens {
            let ex = &req.existing_facts[*idx];
            if !ex.scope.is_empty() && ex.scope != cand.scope {
                continue;
            }
            if *ex_norm == norm_cand {
                best = Some((*idx, 1.0, false));
                break;
            }
            let sim = jaccard_similarity(&cand_toks, ex_toks);
            let key_match = same_prefix_key(&cand.text, &ex.content);
            let score = if key_match { sim.max(update_threshold) } else { sim };
            match best {
                None => best = Some((*idx, score, key_match)),
                Some((_, best_score, _)) if score > best_score => {
                    best = Some((*idx, score, key_match));
                }
                _ => {}
            }
        }

        match best {
            Some((_, score, _)) if score >= noop_threshold => {
                // Already represented identically or near-identically
                continue;
            }
            Some((idx, score, key_match)) if score >= update_threshold || key_match => {
                let target = &req.existing_facts[idx];
                fact_ops.push(Mem0FactOperation {
                    op: "UPDATE".to_string(),
                    target_id: Some(target.id.clone()),
                    text: cand.text.clone(),
                    scope: cand.scope.clone(),
                    tags: cand.tags.clone(),
                    reason: Some(if key_match {
                        "Superseded matching key fact".to_string()
                    } else {
                        format!("Refined similar fact (jaccard={score:.2})")
                    }),
                });
            }
            _ => {
                fact_ops.push(Mem0FactOperation {
                    op: "ADD".to_string(),
                    target_id: None,
                    text: cand.text.clone(),
                    scope: cand.scope.clone(),
                    tags: cand.tags.clone(),
                    reason: Some("New durable fact".to_string()),
                });
            }
        }
    }

    let mut relation_ops = Vec::new();
    let mut seen_new_rels: HashSet<(String, String, String, String)> = HashSet::new();

    for cand in &req.extracted.triplets {
        let src_norm = normalize_entity_name(&cand.source);
        let rel_norm = normalize_relation(&cand.relation);
        let tgt_norm = normalize_entity_name(&cand.target);
        if src_norm.is_empty() || rel_norm.is_empty() || tgt_norm.is_empty() {
            continue;
        }
        if !seen_new_rels.insert((cand.scope.clone(), src_norm.clone(), rel_norm.clone(), tgt_norm.clone())) {
            continue;
        }

        let exact_match = req.existing_relations.iter().find(|r| {
            (r.scope.is_empty() || r.scope == cand.scope)
                && normalize_entity_name(&r.source_name) == src_norm
                && normalize_relation(&r.relation) == rel_norm
                && normalize_entity_name(&r.target_name) == tgt_norm
        });
        if exact_match.is_some() {
            continue;
        }

        let is_single_valued = matches!(
            rel_norm.as_str(),
            "USES_FRAMEWORK" | "USES_STATE_MGMT" | "PERSISTED_IN" | "IMPLEMENTED_IN" | "LIVES_IN" | "WORKS_AT"
        );
        if is_single_valued {
            if let Some(old) = req.existing_relations.iter().find(|r| {
                (r.scope.is_empty() || r.scope == cand.scope)
                    && normalize_entity_name(&r.source_name) == src_norm
                    && normalize_relation(&r.relation) == rel_norm
                    && normalize_entity_name(&r.target_name) != tgt_norm
            }) {
                relation_ops.push(Mem0RelationOperation {
                    op: "UPDATE".to_string(),
                    target_relation_id: Some(old.relation_id.clone()),
                    source: cand.source.clone(),
                    source_type: cand.source_type.clone(),
                    relation: rel_norm,
                    target: cand.target.clone(),
                    target_type: cand.target_type.clone(),
                    scope: cand.scope.clone(),
                    reason: Some("Superseded single-valued relation target".to_string()),
                });
                continue;
            }
        }

        relation_ops.push(Mem0RelationOperation {
            op: "ADD".to_string(),
            target_relation_id: None,
            source: cand.source.clone(),
            source_type: cand.source_type.clone(),
            relation: rel_norm,
            target: cand.target.clone(),
            target_type: cand.target_type.clone(),
            scope: cand.scope.clone(),
            reason: Some("New graph relation".to_string()),
        });
    }

    Mem0ReconcileOutput {
        fact_ops,
        relation_ops,
    }
}

pub fn compute_salience(req: SalienceRequest) -> f64 {
    let decay = req.decay_per_hour.unwrap_or(0.992).clamp(0.5, 1.0);
    let age = req.age_hours.max(0.0);
    let recency = decay.powf(age);
    let importance_norm = (req.importance / 10.0).clamp(0.05, 1.0);
    let relevance_norm = req.relevance.clamp(0.05, 1.0);
    (recency * 0.35 + importance_norm * 0.35 + relevance_norm * 0.30).clamp(0.0, 1.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_fenced_json_with_trailing_commas() {
        let raw = "Sure!\n```json\n{\"facts\":[{\"text\":\"Uses Zustand\",\"scope\":\"thread\",\"tags\":[\"state\",],},],\"triplets\":[],}\n```";
        let out = parse_mem0_pass1(raw);
        assert_eq!(out.facts.len(), 1);
        assert_eq!(out.facts[0].text, "Uses Zustand");
        assert_eq!(out.facts[0].scope, "thread");
        assert_eq!(out.facts[0].tags, vec!["state"]);
    }

    #[test]
    fn deterministic_reconcile_dedups_and_supersedes_key_facts() {
        let req = Mem0DeterministicReconcileRequest {
            extracted: Mem0ExtractionOutput {
                facts: vec![
                    Mem0ExtractedFact {
                        text: "State management: Redux Toolkit".into(),
                        scope: "thread".into(),
                        tags: vec!["arch".into()],
                    },
                    Mem0ExtractedFact {
                        text: "Always avoid mutating props directly".into(),
                        scope: "thread".into(),
                        tags: vec!["convention".into()],
                    },
                    Mem0ExtractedFact {
                        text: "New rule: enforce strict null checks".into(),
                        scope: "thread".into(),
                        tags: vec!["ts".into()],
                    },
                ],
                triplets: vec![
                    Mem0ExtractedTriplet {
                        source: "App".into(),
                        source_type: "project".into(),
                        relation: "uses state mgmt".into(),
                        target: "Redux Toolkit".into(),
                        target_type: "tool".into(),
                        scope: "thread".into(),
                    },
                ],
            },
            existing_facts: vec![
                Mem0ExistingFact {
                    id: "f1".into(),
                    content: "State management: Zustand".into(),
                    scope: "thread".into(),
                },
                Mem0ExistingFact {
                    id: "f2".into(),
                    content: "Always avoid mutating props directly".into(),
                    scope: "thread".into(),
                },
            ],
            existing_relations: vec![Mem0ExistingRelation {
                relation_id: "r1".into(),
                source_name: "App".into(),
                relation: "USES_STATE_MGMT".into(),
                target_name: "Zustand".into(),
                scope: "thread".into(),
            }],
            noop_threshold: None,
            update_threshold: None,
        };

        let out = reconcile_mem0_deterministic(req);
        assert_eq!(out.fact_ops.len(), 2);
        assert_eq!(out.fact_ops[0].op, "UPDATE");
        assert_eq!(out.fact_ops[0].target_id.as_deref(), Some("f1"));
        assert_eq!(out.fact_ops[1].op, "ADD");

        assert_eq!(out.relation_ops.len(), 1);
        assert_eq!(out.relation_ops[0].op, "UPDATE");
        assert_eq!(out.relation_ops[0].target_relation_id.as_deref(), Some("r1"));
        assert_eq!(out.relation_ops[0].relation, "USES_STATE_MGMT");
    }

    #[test]
    fn salience_decays_with_age() {
        let fresh = compute_salience(SalienceRequest {
            importance: 8.0,
            age_hours: 1.0,
            relevance: 0.9,
            decay_per_hour: None,
        });
        let old = compute_salience(SalienceRequest {
            importance: 8.0,
            age_hours: 200.0,
            relevance: 0.9,
            decay_per_hour: None,
        });
        assert!(fresh > old);
    }
}
