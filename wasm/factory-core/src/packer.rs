use crate::tokenizer::{count_tokens, truncate_to_tokens};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

pub const MAX_ACTIVE_INPUT_TOKENS: usize = 5600;
const MIN_TRUNCATION_WINDOW: usize = 24;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash, PartialOrd, Ord)]
#[serde(rename_all = "snake_case")]
pub enum PackBucket {
    Sop,
    CoreMemory,
    Capabilities,
    Episodic,
    CheatsheetCases,
    AstBlueprint,
    Working,
}

impl PackBucket {
    pub const U_CURVE_ORDER: [PackBucket; 7] = [
        PackBucket::Sop,
        PackBucket::CoreMemory,
        PackBucket::Capabilities,
        PackBucket::Episodic,
        PackBucket::CheatsheetCases,
        PackBucket::AstBlueprint,
        PackBucket::Working,
    ];

    /// Surplus borrowing priority: Recency (Working) -> AST -> CoreMemory -> SOP -> Capabilities -> CheatsheetCases -> Episodic
    pub const BORROW_ORDER: [PackBucket; 7] = [
        PackBucket::Working,
        PackBucket::AstBlueprint,
        PackBucket::CoreMemory,
        PackBucket::Sop,
        PackBucket::Capabilities,
        PackBucket::CheatsheetCases,
        PackBucket::Episodic,
    ];

    pub fn key(self) -> &'static str {
        match self {
            PackBucket::Sop => "sop",
            PackBucket::CoreMemory => "core_memory",
            PackBucket::Capabilities => "capabilities",
            PackBucket::Episodic => "episodic",
            PackBucket::CheatsheetCases => "cheatsheet_cases",
            PackBucket::AstBlueprint => "ast_blueprint",
            PackBucket::Working => "working",
        }
    }

    pub fn heading(self) -> &'static str {
        match self {
            PackBucket::Sop => "SYSTEM SOP & ROLE CONTRACT",
            PackBucket::CoreMemory => "CORE PROJECT MEMORY",
            PackBucket::Capabilities => "PROCEDURAL CAPABILITY SUBGRAPH",
            PackBucket::Episodic => "EPISODIC MEMORY",
            PackBucket::CheatsheetCases => "DYNAMIC CHEATSHEET & VERIFIED CASES",
            PackBucket::AstBlueprint => "SEMANTIC AST & BLUEPRINT",
            PackBucket::Working => "ACTIVE WORKING MEMORY & FEEDBACK",
        }
    }

    pub fn floor_tokens(self) -> usize {
        match self {
            PackBucket::Sop => 400,
            PackBucket::CoreMemory => 200,
            PackBucket::Capabilities => 0,
            PackBucket::Episodic => 0,
            PackBucket::CheatsheetCases => 0,
            PackBucket::AstBlueprint => 0,
            PackBucket::Working => 1450,
        }
    }

    pub fn default_cap(self) -> usize {
        match self {
            PackBucket::Sop => 600,
            PackBucket::CoreMemory => 350,
            PackBucket::Capabilities => 700,
            PackBucket::Episodic => 350,
            PackBucket::CheatsheetCases => 800,
            PackBucket::AstBlueprint => 1350,
            PackBucket::Working => 1650,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PackItem {
    pub id: String,
    pub bucket: PackBucket,
    pub content: String,
    #[serde(default)]
    pub priority: f64,
    #[serde(default)]
    pub required: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PackRequest {
    pub max_tokens: Option<usize>,
    pub items: Vec<PackItem>,
    pub truncation_marker: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PackedSection {
    pub bucket: PackBucket,
    pub content: String,
    pub tokens: usize,
    pub included_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PackResult {
    pub prompt: String,
    pub sections: Vec<PackedSection>,
    pub total_tokens: usize,
    pub max_tokens: usize,
    pub bucket_tokens: BTreeMap<String, usize>,
    pub dropped_ids: Vec<String>,
    pub truncated_ids: Vec<String>,
}

struct MeasuredItem {
    item: PackItem,
    tokens: usize,
}

pub fn pack_context(req: PackRequest) -> PackResult {
    let ceiling = req
        .max_tokens
        .unwrap_or(MAX_ACTIVE_INPUT_TOKENS)
        .min(MAX_ACTIVE_INPUT_TOKENS);
    let marker = req
        .truncation_marker
        .unwrap_or_else(|| "\n...[truncated]".to_string());

    // Reserve minimal overhead for section headers/separators so final prompt strictly stays <= ceiling
    let mut grouped: BTreeMap<PackBucket, Vec<MeasuredItem>> = BTreeMap::new();
    for b in PackBucket::U_CURVE_ORDER {
        grouped.insert(b, Vec::new());
    }
    for item in req.items {
        if item.content.trim().is_empty() {
            continue;
        }
        let tokens = count_tokens(&item.content);
        grouped
            .entry(item.bucket)
            .or_default()
            .push(MeasuredItem { item, tokens });
    }

    for items in grouped.values_mut() {
        items.sort_by(|a, b| {
            b.item
                .required
                .cmp(&a.item.required)
                .then_with(|| {
                    b.item
                        .priority
                        .partial_cmp(&a.item.priority)
                        .unwrap_or(std::cmp::Ordering::Equal)
                })
                .then_with(|| a.item.id.cmp(&b.item.id))
        });
    }

    let non_empty_buckets = grouped.values().filter(|v| !v.is_empty()).count();
    let header_reserve = non_empty_buckets * 10;
    let content_ceiling = ceiling.saturating_sub(header_reserve);

    let mut demand: BTreeMap<PackBucket, usize> = BTreeMap::new();
    for b in PackBucket::U_CURVE_ORDER {
        let sum: usize = grouped[&b].iter().map(|m| m.tokens).sum();
        demand.insert(b, sum);
    }

    // Pass 1: Allocate proportional to default caps (scaled down if content_ceiling < 5600)
    let mut allocated: BTreeMap<PackBucket, usize> = BTreeMap::new();
    let scale = (content_ceiling as f64) / (MAX_ACTIVE_INPUT_TOKENS as f64);

    // Guarantee minimum floors for SOP, CoreMemory, & Working first (bounded by their actual demand and content_ceiling)
    let mut remaining = content_ceiling;
    for b in [PackBucket::Sop, PackBucket::CoreMemory, PackBucket::Working] {
        let floor = ((b.floor_tokens() as f64) * scale.min(1.0)).floor() as usize;
        let give = demand[&b].min(floor).min(remaining);
        allocated.insert(b, give);
        remaining = remaining.saturating_sub(give);
    }
    for b in PackBucket::U_CURVE_ORDER {
        allocated.entry(b).or_insert(0);
    }

    // Fill up to default_cap (scaled)
    for b in PackBucket::U_CURVE_ORDER {
        let cap = ((b.default_cap() as f64) * scale.min(1.0)).floor() as usize;
        let current = allocated[&b];
        let want = demand[&b].min(cap).saturating_sub(current);
        let give = want.min(remaining);
        *allocated.get_mut(&b).unwrap() += give;
        remaining = remaining.saturating_sub(give);
    }

    // Pass 2: Flexible surplus borrowing from unused buckets to buckets with remaining demand
    if remaining > 0 {
        for b in PackBucket::BORROW_ORDER {
            let current = allocated[&b];
            let unmet = demand[&b].saturating_sub(current);
            if unmet > 0 {
                let give = unmet.min(remaining);
                *allocated.get_mut(&b).unwrap() += give;
                remaining = remaining.saturating_sub(give);
                if remaining == 0 {
                    break;
                }
            }
        }
    }

    // Pass 3: Pack each bucket in strict U-curve order
    let mut sections = Vec::new();
    let mut bucket_tokens: BTreeMap<String, usize> = BTreeMap::new();
    let mut dropped_ids = Vec::new();
    let mut truncated_ids = Vec::new();
    let mut prompt_parts = Vec::new();

    for b in PackBucket::U_CURVE_ORDER {
        let budget = allocated[&b];
        let items = grouped.remove(&b).unwrap_or_default();
        let mut used = 0usize;
        let mut included_chunks = Vec::new();
        let mut included_ids = Vec::new();

        for measured in items {
            let left = budget.saturating_sub(used);
            if measured.tokens <= left {
                used += measured.tokens;
                included_ids.push(measured.item.id);
                included_chunks.push(measured.item.content);
            } else if left >= MIN_TRUNCATION_WINDOW && (measured.item.required || included_chunks.is_empty()) {
                let truncated = truncate_to_tokens(&measured.item.content, left, &marker);
                if !truncated.is_empty() {
                    let t_toks = count_tokens(&truncated);
                    used += t_toks;
                    included_ids.push(measured.item.id.clone());
                    truncated_ids.push(measured.item.id);
                    included_chunks.push(truncated);
                } else {
                    dropped_ids.push(measured.item.id);
                }
            } else {
                dropped_ids.push(measured.item.id);
            }
        }

        let joined = included_chunks.join("\n\n");
        let actual_tokens = if joined.is_empty() { 0 } else { count_tokens(&joined) };
        bucket_tokens.insert(b.key().to_string(), actual_tokens);

        if !joined.is_empty() {
            prompt_parts.push(format!("### {}\n{}", b.heading(), joined));
            sections.push(PackedSection {
                bucket: b,
                content: joined,
                tokens: actual_tokens,
                included_ids,
            });
        }
    }

    let mut prompt = prompt_parts.join("\n\n");
    let mut total_tokens = count_tokens(&prompt);
    if total_tokens > ceiling {
        prompt = truncate_to_tokens(&prompt, ceiling, &marker);
        total_tokens = count_tokens(&prompt);
    }

    PackResult {
        prompt,
        sections,
        total_tokens,
        max_tokens: ceiling,
        bucket_tokens,
        dropped_ids,
        truncated_ids,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tokenizer::clear_tokenizer;

    #[test]
    fn enforces_u_curve_order_and_5600_cap() {
        clear_tokenizer();
        let big_ast = "export interface Node { id: string; value: number; }\n".repeat(400);
        let big_working = "Fix type error in src/store.ts line 42: expected string.\n".repeat(300);

        let res = pack_context(PackRequest {
            max_tokens: Some(9000), // Must be clamped to 5600
            truncation_marker: None,
            items: vec![
                PackItem {
                    id: "work-1".into(),
                    bucket: PackBucket::Working,
                    content: big_working,
                    priority: 10.0,
                    required: true,
                },
                PackItem {
                    id: "sop-1".into(),
                    bucket: PackBucket::Sop,
                    content: "You are a strict TypeScript Engineer.".into(),
                    priority: 10.0,
                    required: true,
                },
                PackItem {
                    id: "core-1".into(),
                    bucket: PackBucket::CoreMemory,
                    content: "<project_brief>Build a Kanban app</project_brief>".into(),
                    priority: 10.0,
                    required: true,
                },
                PackItem {
                    id: "ast-1".into(),
                    bucket: PackBucket::AstBlueprint,
                    content: big_ast,
                    priority: 5.0,
                    required: false,
                },
                PackItem {
                    id: "epi-1".into(),
                    bucket: PackBucket::Episodic,
                    content: "Decision: use pure functions.".into(),
                    priority: 5.0,
                    required: false,
                },
                PackItem {
                    id: "cap-1".into(),
                    bucket: PackBucket::Capabilities,
                    content: "Tool: write_file(path, content)".into(),
                    priority: 5.0,
                    required: false,
                },
            ],
        });

        assert_eq!(res.max_tokens, 5600);
        assert!(res.total_tokens <= 5600);
        let order: Vec<PackBucket> = res.sections.iter().map(|s| s.bucket).collect();
        assert_eq!(
            order,
            vec![
                PackBucket::Sop,
                PackBucket::CoreMemory,
                PackBucket::Capabilities,
                PackBucket::Episodic,
                PackBucket::AstBlueprint,
                PackBucket::Working,
            ]
        );
    }

    #[test]
    fn surplus_borrowing_expands_working_when_other_buckets_are_empty() {
        clear_tokenizer();
        let big_working = "const line = 'active context payload for verification';\n".repeat(250);
        let res = pack_context(PackRequest {
            max_tokens: Some(5600),
            truncation_marker: None,
            items: vec![
                PackItem {
                    id: "sop-1".into(),
                    bucket: PackBucket::Sop,
                    content: "Role: Engineer".into(),
                    priority: 10.0,
                    required: true,
                },
                PackItem {
                    id: "work-1".into(),
                    bucket: PackBucket::Working,
                    content: big_working,
                    priority: 10.0,
                    required: true,
                },
            ],
        });

        // Working bucket borrowed unused budget from Capabilities/Episodic/AST (> 1950 tokens)
        assert!(res.bucket_tokens["working"] > 1950);
        assert!(res.total_tokens <= 5600);
    }
}
