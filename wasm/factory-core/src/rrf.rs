use serde::{Deserialize, Serialize};
use std::collections::HashMap;

const DEFAULT_RRF_K: f64 = 60.0;
const DEFAULT_VECTOR_WEIGHT: f64 = 0.55;
const DEFAULT_FTS_WEIGHT: f64 = 0.45;
const DEFAULT_SALIENCE_WEIGHT: f64 = 0.25;
const DEFAULT_HALF_LIFE_MS: f64 = 7.0 * 24.0 * 60.0 * 60.0 * 1000.0;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RankedEntry {
    pub id: String,
    /// 1-indexed rank (1 = best)
    pub rank: usize,
    #[serde(default)]
    pub score: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SalienceEntry {
    pub id: String,
    /// Importance on a [0, 10] scale
    pub importance: f64,
    /// Epoch timestamp in milliseconds
    pub last_used_at: f64,
    /// Optional relevance multiplier in [0, 1]
    #[serde(default)]
    pub relevance: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RrfRequest {
    pub k: Option<f64>,
    pub vector_weight: Option<f64>,
    pub fts_weight: Option<f64>,
    pub salience_weight: Option<f64>,
    pub now_ms: Option<f64>,
    pub half_life_ms: Option<f64>,
    #[serde(default)]
    pub vector_ranks: Vec<RankedEntry>,
    #[serde(default)]
    pub fts_ranks: Vec<RankedEntry>,
    #[serde(default)]
    pub salience: Vec<SalienceEntry>,
    pub limit: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct RrfScoredItem {
    pub id: String,
    pub score: f64,
    pub vector_rank: Option<usize>,
    pub fts_rank: Option<usize>,
    pub salience_multiplier: f64,
}

pub fn fuse_rrf(req: RrfRequest) -> Vec<RrfScoredItem> {
    let k = req.k.unwrap_or(DEFAULT_RRF_K).max(1.0);
    let has_vec = !req.vector_ranks.is_empty();
    let has_fts = !req.fts_ranks.is_empty();

    let (w_vec, w_fts) = match (has_vec, has_fts) {
        (true, true) => {
            let v = req.vector_weight.unwrap_or(DEFAULT_VECTOR_WEIGHT).max(0.0);
            let f = req.fts_weight.unwrap_or(DEFAULT_FTS_WEIGHT).max(0.0);
            let sum = v + f;
            if sum > 0.0 {
                (v / sum, f / sum)
            } else {
                (0.5, 0.5)
            }
        }
        (true, false) => (1.0, 0.0),
        (false, true) => (0.0, 1.0),
        (false, false) => return Vec::new(),
    };

    let w_sal = req.salience_weight.unwrap_or(DEFAULT_SALIENCE_WEIGHT).max(0.0);
    let half_life = req.half_life_ms.unwrap_or(DEFAULT_HALF_LIFE_MS).max(1.0);
    let now_ms = req.now_ms.unwrap_or(0.0);

    let mut vec_map: HashMap<String, usize> = HashMap::with_capacity(req.vector_ranks.len());
    for entry in req.vector_ranks {
        let r = entry.rank.max(1);
        vec_map
            .entry(entry.id)
            .and_modify(|cur| *cur = (*cur).min(r))
            .or_insert(r);
    }

    let mut fts_map: HashMap<String, usize> = HashMap::with_capacity(req.fts_ranks.len());
    for entry in req.fts_ranks {
        let r = entry.rank.max(1);
        fts_map
            .entry(entry.id)
            .and_modify(|cur| *cur = (*cur).min(r))
            .or_insert(r);
    }

    let mut sal_map: HashMap<String, f64> = HashMap::with_capacity(req.salience.len());
    for entry in req.salience {
        let age_ms = (now_ms - entry.last_used_at).max(0.0);
        let recency = (-std::f64::consts::LN_2 * (age_ms / half_life)).exp();
        let importance = (entry.importance / 10.0).clamp(0.0, 1.0);
        let relevance = entry.relevance.unwrap_or(1.0).clamp(0.0, 1.0);
        sal_map.insert(entry.id, recency * importance * relevance);
    }

    let mut all_ids: Vec<String> = vec_map
        .keys()
        .chain(fts_map.keys())
        .cloned()
        .collect();
    all_ids.sort();
    all_ids.dedup();

    let mut scored: Vec<RrfScoredItem> = all_ids
        .into_iter()
        .map(|id| {
            let vr = vec_map.get(&id).copied();
            let fr = fts_map.get(&id).copied();
            let vec_term = vr.map_or(0.0, |r| w_vec / (k + r as f64));
            let fts_term = fr.map_or(0.0, |r| w_fts / (k + r as f64));
            let base = vec_term + fts_term;

            let sal_val = sal_map.get(&id).copied().unwrap_or(0.0);
            let mult = 1.0 + w_sal * sal_val;
            RrfScoredItem {
                id,
                score: base * mult,
                vector_rank: vr,
                fts_rank: fr,
                salience_multiplier: mult,
            }
        })
        .collect();

    scored.sort_by(|a, b| {
        b.score
            .partial_cmp(&a.score)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.id.cmp(&b.id))
    });

    if let Some(limit) = req.limit {
        scored.truncate(limit);
    }

    scored
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn merges_vector_and_fts_ranks_with_salience() {
        let now = 1_000_000_000.0;
        let res = fuse_rrf(RrfRequest {
            k: Some(60.0),
            vector_weight: Some(0.55),
            fts_weight: Some(0.45),
            salience_weight: Some(0.25),
            now_ms: Some(now),
            half_life_ms: Some(86_400_000.0),
            vector_ranks: vec![
                RankedEntry { id: "a".into(), rank: 1, score: None },
                RankedEntry { id: "b".into(), rank: 2, score: None },
            ],
            fts_ranks: vec![
                RankedEntry { id: "b".into(), rank: 1, score: None },
                RankedEntry { id: "c".into(), rank: 2, score: None },
            ],
            salience: vec![
                SalienceEntry { id: "b".into(), importance: 9.0, last_used_at: now, relevance: Some(1.0) },
                SalienceEntry { id: "a".into(), importance: 2.0, last_used_at: now - 86_400_000.0 * 14.0, relevance: Some(0.5) },
            ],
            limit: Some(3),
        });

        assert_eq!(res.len(), 3);
        assert_eq!(res[0].id, "b");
        assert!(res[0].score > res[1].score);
    }

    #[test]
    fn degrades_gracefully_to_fts_only() {
        let res = fuse_rrf(RrfRequest {
            k: None,
            vector_weight: None,
            fts_weight: None,
            salience_weight: None,
            now_ms: None,
            half_life_ms: None,
            vector_ranks: vec![],
            fts_ranks: vec![
                RankedEntry { id: "sym-2".into(), rank: 2, score: None },
                RankedEntry { id: "sym-1".into(), rank: 1, score: None },
            ],
            salience: vec![],
            limit: None,
        });
        assert_eq!(res.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(), vec!["sym-1", "sym-2"]);
        assert!(res[0].score > 0.015);
    }
}
