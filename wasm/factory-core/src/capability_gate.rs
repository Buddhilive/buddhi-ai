use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

pub const MAX_CAPABILITY_TOKEN_BUDGET: usize = 800;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum PredicateOp {
    Eq,
    Neq,
    In,
    Has,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CapabilityPredicate {
    pub key: String,
    pub op: PredicateOp,
    pub value: serde_json::Value,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum CapabilityRelation {
    Requires,
    AppliesTo,
    DependsOn,
    ConflictsWith,
    SimilarTo,
    ComposeWith,
}

fn default_enabled() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CapabilityNodeInput {
    pub id: String,
    pub kind: String,
    pub name: String,
    pub token_cost: usize,
    #[serde(default)]
    pub rrf_score: f64,
    #[serde(default)]
    pub preconditions: Vec<CapabilityPredicate>,
    #[serde(default = "default_enabled")]
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CapabilityEdgeInput {
    pub source_id: String,
    pub target_id: String,
    pub relation: CapabilityRelation,
    #[serde(default = "default_weight")]
    pub weight: f64,
}

fn default_weight() -> f64 {
    1.0
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GateContext {
    pub phase: String,
    pub role: String,
    #[serde(default)]
    pub language: Option<String>,
    pub compute_mode: String,
    #[serde(default)]
    pub flags: Vec<String>,
    #[serde(default)]
    pub extra: HashMap<String, serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CapabilityGateRequest {
    pub context: GateContext,
    pub nodes: Vec<CapabilityNodeInput>,
    #[serde(default)]
    pub edges: Vec<CapabilityEdgeInput>,
    pub token_budget: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CapabilityGateResult {
    pub selected_ids: Vec<String>,
    pub hydrated_dependency_ids: Vec<String>,
    pub pruned_by_precondition: Vec<String>,
    pub pruned_by_conflict: Vec<String>,
    pub pruned_by_budget: Vec<String>,
    pub total_tokens: usize,
    pub token_budget: usize,
}

fn resolve_context_value<'a>(ctx: &'a GateContext, key: &str) -> Option<serde_json::Value> {
    match key {
        "phase" => Some(serde_json::Value::String(ctx.phase.clone())),
        "role" => Some(serde_json::Value::String(ctx.role.clone())),
        "language" => ctx
            .language
            .as_ref()
            .map(|l| serde_json::Value::String(l.clone())),
        "compute_mode" | "computeMode" => Some(serde_json::Value::String(ctx.compute_mode.clone())),
        "flags" => Some(serde_json::Value::Array(
            ctx.flags
                .iter()
                .map(|f| serde_json::Value::String(f.clone()))
                .collect(),
        )),
        other => ctx.extra.get(other).cloned(),
    }
}

pub fn evaluate_predicate(ctx: &GateContext, pred: &CapabilityPredicate) -> bool {
    let actual = resolve_context_value(ctx, &pred.key);
    match pred.op {
        PredicateOp::Eq => actual.as_ref() == Some(&pred.value),
        PredicateOp::Neq => actual.as_ref() != Some(&pred.value),
        PredicateOp::In => match (&actual, &pred.value) {
            (Some(a), serde_json::Value::Array(arr)) => arr.iter().any(|v| v == a),
            _ => false,
        },
        PredicateOp::Has => match actual {
            Some(serde_json::Value::Array(arr)) => arr.iter().any(|v| v == &pred.value),
            Some(serde_json::Value::String(s)) => pred
                .value
                .as_str()
                .map_or(false, |needle| s.contains(needle)),
            _ => false,
        },
    }
}

pub fn gate_capabilities(req: CapabilityGateRequest) -> CapabilityGateResult {
    let budget = req
        .token_budget
        .unwrap_or(MAX_CAPABILITY_TOKEN_BUDGET)
        .max(1);

    let mut node_map: HashMap<String, CapabilityNodeInput> = HashMap::with_capacity(req.nodes.len());
    let mut eligible_ids: HashSet<String> = HashSet::new();
    let mut pruned_by_precondition = Vec::new();

    for node in req.nodes {
        let ok = node.enabled
            && node
                .preconditions
                .iter()
                .all(|pred| evaluate_predicate(&req.context, pred));
        if ok {
            eligible_ids.insert(node.id.clone());
        } else {
            pruned_by_precondition.push(node.id.clone());
        }
        node_map.insert(node.id.clone(), node);
    }

    // Build adjacency for 1-hop dependencies (REQUIRES / DEPENDS_ON),
    // incoming soft attachments (rule --APPLIES_TO--> target), and symmetric conflicts.
    let mut deps_map: HashMap<String, Vec<String>> = HashMap::new();
    let mut applies_to_map: HashMap<String, Vec<(String, f64)>> = HashMap::new();
    let mut conflicts_map: HashMap<String, HashSet<String>> = HashMap::new();

    for edge in req.edges {
        match edge.relation {
            CapabilityRelation::Requires | CapabilityRelation::DependsOn => {
                deps_map
                    .entry(edge.source_id)
                    .or_default()
                    .push(edge.target_id);
            }
            CapabilityRelation::ConflictsWith => {
                conflicts_map
                    .entry(edge.source_id.clone())
                    .or_default()
                    .insert(edge.target_id.clone());
                conflicts_map
                    .entry(edge.target_id)
                    .or_default()
                    .insert(edge.source_id);
            }
            CapabilityRelation::AppliesTo | CapabilityRelation::ComposeWith => {
                applies_to_map
                    .entry(edge.target_id)
                    .or_default()
                    .push((edge.source_id, edge.weight));
            }
            CapabilityRelation::SimilarTo => {
                // Informational SkillNet ontology edge; does not block or force-hydrate
            }
        }
    }

    // Sort eligible candidates deterministically: highest RRF score first, then ID ascending
    let mut candidates: Vec<&CapabilityNodeInput> = eligible_ids
        .iter()
        .filter_map(|id| node_map.get(id))
        .collect();
    candidates.sort_by(|a, b| {
        b.rrf_score
            .partial_cmp(&a.rrf_score)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.id.cmp(&b.id))
    });

    let mut selected_set: HashSet<String> = HashSet::new();
    let mut selected_ids: Vec<String> = Vec::new();
    let mut hydrated_dependency_ids: Vec<String> = Vec::new();
    let mut pruned_by_conflict: Vec<String> = Vec::new();
    let mut pruned_by_budget: Vec<String> = Vec::new();
    let mut total_tokens = 0usize;

    for cand in candidates {
        if selected_set.contains(&cand.id) {
            continue;
        }

        // Check conflict against already-selected nodes
        if has_conflict(&cand.id, &selected_set, &conflicts_map) {
            pruned_by_conflict.push(cand.id.clone());
            continue;
        }

        // Collect 1-hop required/dependent targets
        let mut needed_deps: Vec<String> = Vec::new();
        let mut dep_blocked_by_precond = false;
        let mut dep_blocked_by_conflict = false;

        if let Some(targets) = deps_map.get(&cand.id) {
            let mut sorted_targets = targets.clone();
            sorted_targets.sort();
            sorted_targets.dedup();

            for target_id in sorted_targets {
                if selected_set.contains(&target_id) || target_id == cand.id {
                    continue;
                }
                if !eligible_ids.contains(&target_id) {
                    dep_blocked_by_precond = true;
                    break;
                }
                if has_conflict(&target_id, &selected_set, &conflicts_map)
                    || conflicts_between(&cand.id, &target_id, &conflicts_map)
                {
                    dep_blocked_by_conflict = true;
                    break;
                }
                needed_deps.push(target_id);
            }
        }

        if dep_blocked_by_precond {
            pruned_by_precondition.push(cand.id.clone());
            continue;
        }
        if dep_blocked_by_conflict {
            pruned_by_conflict.push(cand.id.clone());
            continue;
        }

        // Check pairwise conflict among newly pulled dependencies
        let mut internal_conflict = false;
        for i in 0..needed_deps.len() {
            for j in (i + 1)..needed_deps.len() {
                if conflicts_between(&needed_deps[i], &needed_deps[j], &conflicts_map) {
                    internal_conflict = true;
                    break;
                }
            }
        }
        if internal_conflict {
            pruned_by_conflict.push(cand.id.clone());
            continue;
        }

        let deps_cost: usize = needed_deps
            .iter()
            .filter_map(|id| node_map.get(id))
            .map(|n| n.token_cost)
            .sum();
        let unit_cost = cand.token_cost + deps_cost;

        if total_tokens + unit_cost > budget {
            pruned_by_budget.push(cand.id.clone());
            continue;
        }

        total_tokens += unit_cost;
        selected_set.insert(cand.id.clone());
        selected_ids.push(cand.id.clone());

        let mut newly_added_targets: Vec<String> = Vec::with_capacity(1 + needed_deps.len());
        newly_added_targets.push(cand.id.clone());

        for dep_id in needed_deps {
            selected_set.insert(dep_id.clone());
            selected_ids.push(dep_id.clone());
            hydrated_dependency_ids.push(dep_id.clone());
            newly_added_targets.push(dep_id);
        }

        // Soft-attach incoming APPLIES_TO rules (rule -> tool/skill) without blocking parent
        let mut soft_rules: Vec<(String, f64, f64)> = Vec::new();
        for target_id in &newly_added_targets {
            if let Some(incoming) = applies_to_map.get(target_id) {
                for (rule_id, weight) in incoming {
                    if let Some(rule_node) = node_map.get(rule_id) {
                        soft_rules.push((rule_id.clone(), *weight, rule_node.rrf_score));
                    }
                }
            }
        }
        soft_rules.sort_by(|a, b| {
            b.1.partial_cmp(&a.1)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| b.2.partial_cmp(&a.2).unwrap_or(std::cmp::Ordering::Equal))
                .then_with(|| a.0.cmp(&b.0))
        });

        let mut seen_soft: HashSet<String> = HashSet::new();
        for (rule_id, _, _) in soft_rules {
            if !seen_soft.insert(rule_id.clone()) || selected_set.contains(&rule_id) {
                continue;
            }
            if !eligible_ids.contains(&rule_id) {
                continue;
            }
            if has_conflict(&rule_id, &selected_set, &conflicts_map) {
                pruned_by_conflict.push(rule_id);
                continue;
            }
            let Some(rule_node) = node_map.get(&rule_id) else {
                continue;
            };
            if total_tokens + rule_node.token_cost > budget {
                pruned_by_budget.push(rule_id);
                continue;
            }
            total_tokens += rule_node.token_cost;
            selected_set.insert(rule_id.clone());
            selected_ids.push(rule_id.clone());
            hydrated_dependency_ids.push(rule_id);
        }
    }

    pruned_by_precondition.sort();
    pruned_by_precondition.dedup();
    pruned_by_conflict.sort();
    pruned_by_conflict.dedup();
    pruned_by_budget.sort();
    pruned_by_budget.dedup();

    CapabilityGateResult {
        selected_ids,
        hydrated_dependency_ids,
        pruned_by_precondition,
        pruned_by_conflict,
        pruned_by_budget,
        total_tokens,
        token_budget: budget,
    }
}

fn has_conflict(
    id: &str,
    selected: &HashSet<String>,
    conflicts: &HashMap<String, HashSet<String>>,
) -> bool {
    conflicts
        .get(id)
        .map_or(false, |set| set.iter().any(|other| selected.contains(other)))
}

fn conflicts_between(
    a: &str,
    b: &str,
    conflicts: &HashMap<String, HashSet<String>>,
) -> bool {
    conflicts.get(a).map_or(false, |set| set.contains(b))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn gates_preconditions_expands_1hop_and_resolves_conflicts() {
        let ctx = GateContext {
            phase: "coding".into(),
            role: "engineer".into(),
            language: Some("typescript".into()),
            compute_mode: "sandbox".into(),
            flags: vec!["sandbox_connected".into()],
            extra: HashMap::new(),
        };

        let res = gate_capabilities(CapabilityGateRequest {
            context: ctx,
            token_budget: Some(800),
            nodes: vec![
                CapabilityNodeInput {
                    id: "tool_patch".into(),
                    kind: "tool".into(),
                    name: "patch_file".into(),
                    token_cost: 180,
                    rrf_score: 0.9,
                    preconditions: vec![CapabilityPredicate {
                        key: "phase".into(),
                        op: PredicateOp::In,
                        value: json!(["coding", "verification"]),
                    }],
                    enabled: true,
                },
                CapabilityNodeInput {
                    id: "rule_ts_strict".into(),
                    kind: "rule".into(),
                    name: "ts-strict".into(),
                    token_cost: 120,
                    rrf_score: 0.4,
                    preconditions: vec![CapabilityPredicate {
                        key: "language".into(),
                        op: PredicateOp::Eq,
                        value: json!("typescript"),
                    }],
                    enabled: true,
                },
                CapabilityNodeInput {
                    id: "tool_rewrite_all".into(),
                    kind: "tool".into(),
                    name: "rewrite_all".into(),
                    token_cost: 150,
                    rrf_score: 0.5,
                    preconditions: vec![],
                    enabled: true,
                },
                CapabilityNodeInput {
                    id: "tool_prd_only".into(),
                    kind: "tool".into(),
                    name: "prd_writer".into(),
                    token_cost: 100,
                    rrf_score: 0.99,
                    preconditions: vec![CapabilityPredicate {
                        key: "phase".into(),
                        op: PredicateOp::Eq,
                        value: json!("requirements"),
                    }],
                    enabled: true,
                },
            ],
            edges: vec![
                CapabilityEdgeInput {
                    source_id: "tool_patch".into(),
                    target_id: "rule_ts_strict".into(),
                    relation: CapabilityRelation::Requires,
                    weight: 1.0,
                },
                CapabilityEdgeInput {
                    source_id: "tool_patch".into(),
                    target_id: "tool_rewrite_all".into(),
                    relation: CapabilityRelation::ConflictsWith,
                    weight: 1.0,
                },
            ],
        });

        assert_eq!(res.selected_ids, vec!["tool_patch", "rule_ts_strict"]);
        assert_eq!(res.hydrated_dependency_ids, vec!["rule_ts_strict"]);
        assert_eq!(res.pruned_by_precondition, vec!["tool_prd_only"]);
        assert_eq!(res.pruned_by_conflict, vec!["tool_rewrite_all"]);
        assert_eq!(res.total_tokens, 300);
    }

    #[test]
    fn soft_attaches_eligible_applies_to_rules_without_blocking_parent() {
        let ctx = GateContext {
            phase: "coding".into(),
            role: "engineer".into(),
            language: Some("typescript".into()),
            compute_mode: "auto".into(),
            flags: vec![],
            extra: HashMap::new(),
        };

        let res = gate_capabilities(CapabilityGateRequest {
            context: ctx,
            token_budget: Some(320),
            nodes: vec![
                CapabilityNodeInput {
                    id: "tool_write_file".into(),
                    kind: "tool".into(),
                    name: "write_file".into(),
                    token_cost: 150,
                    rrf_score: 0.95,
                    preconditions: vec![],
                    enabled: true,
                },
                CapabilityNodeInput {
                    id: "rule_ts_strict".into(),
                    kind: "rule".into(),
                    name: "ts-strict".into(),
                    token_cost: 120,
                    rrf_score: 0.01,
                    preconditions: vec![CapabilityPredicate {
                        key: "language".into(),
                        op: PredicateOp::Eq,
                        value: json!("typescript"),
                    }],
                    enabled: true,
                },
                CapabilityNodeInput {
                    id: "rule_python_typing".into(),
                    kind: "rule".into(),
                    name: "python-typing".into(),
                    token_cost: 90,
                    rrf_score: 0.01,
                    preconditions: vec![CapabilityPredicate {
                        key: "language".into(),
                        op: PredicateOp::Eq,
                        value: json!("python"),
                    }],
                    enabled: true,
                },
                CapabilityNodeInput {
                    id: "rule_ts_oversized".into(),
                    kind: "rule".into(),
                    name: "ts-oversized".into(),
                    token_cost: 200,
                    rrf_score: 0.01,
                    preconditions: vec![CapabilityPredicate {
                        key: "language".into(),
                        op: PredicateOp::Eq,
                        value: json!("typescript"),
                    }],
                    enabled: true,
                },
            ],
            edges: vec![
                CapabilityEdgeInput {
                    source_id: "rule_ts_strict".into(),
                    target_id: "tool_write_file".into(),
                    relation: CapabilityRelation::AppliesTo,
                    weight: 1.0,
                },
                CapabilityEdgeInput {
                    source_id: "rule_python_typing".into(),
                    target_id: "tool_write_file".into(),
                    relation: CapabilityRelation::AppliesTo,
                    weight: 1.0,
                },
                CapabilityEdgeInput {
                    source_id: "rule_ts_oversized".into(),
                    target_id: "tool_write_file".into(),
                    relation: CapabilityRelation::AppliesTo,
                    weight: 0.5,
                },
            ],
        });

        assert_eq!(res.selected_ids, vec!["tool_write_file", "rule_ts_strict"]);
        assert_eq!(res.hydrated_dependency_ids, vec!["rule_ts_strict"]);
        assert_eq!(res.pruned_by_precondition, vec!["rule_python_typing"]);
        assert_eq!(res.pruned_by_budget, vec!["rule_ts_oversized"]);
        assert_eq!(res.total_tokens, 270);
    }
}
