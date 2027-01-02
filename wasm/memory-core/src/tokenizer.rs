use serde::{Deserialize, Serialize};
use std::cell::RefCell;
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct TokenizerInfo {
    pub mode: String,
    pub vocab_size: usize,
    pub special_tokens: usize,
}

#[derive(Debug, Clone)]
enum VocabModel {
    Bpe {
        vocab: HashMap<String, u32>,
        merges: HashMap<(String, String), usize>,
    },
    Unigram {
        pieces: HashMap<String, f64>,
        max_piece_len: usize,
    },
}

#[derive(Debug, Clone)]
pub struct LoadedTokenizer {
    mode: String,
    vocab_size: usize,
    special_tokens: Vec<String>,
    model: VocabModel,
}

#[derive(Debug, Deserialize)]
struct HfTokenizerJson {
    #[serde(default)]
    added_tokens: Vec<HfAddedToken>,
    model: HfModel,
}

#[derive(Debug, Deserialize)]
struct HfAddedToken {
    content: String,
    #[serde(default)]
    special: bool,
}

#[derive(Debug, Deserialize)]
struct HfModel {
    #[serde(rename = "type")]
    model_type: String,
    vocab: serde_json::Value,
    #[serde(default)]
    merges: Vec<serde_json::Value>,
}

thread_local! {
    static ACTIVE_TOKENIZER: RefCell<Option<LoadedTokenizer>> = const { RefCell::new(None) };
}

impl LoadedTokenizer {
    pub fn from_json(raw: &str) -> Result<Self, String> {
        let parsed: HfTokenizerJson =
            serde_json::from_str(raw).map_err(|e| format!("Invalid tokenizer.json: {e}"))?;

        let mut special_tokens: Vec<String> = parsed
            .added_tokens
            .into_iter()
            .filter(|t| t.special && !t.content.is_empty())
            .map(|t| t.content)
            .collect();
        special_tokens.sort_by(|a, b| b.len().cmp(&a.len()).then_with(|| a.cmp(b)));
        special_tokens.dedup();

        match parsed.model.model_type.as_str() {
            "BPE" => {
                let vocab_obj = parsed
                    .model
                    .vocab
                    .as_object()
                    .ok_or_else(|| "BPE model.vocab must be a JSON object".to_string())?;
                let mut vocab = HashMap::with_capacity(vocab_obj.len());
                for (k, v) in vocab_obj {
                    if let Some(id) = v.as_u64() {
                        vocab.insert(k.clone(), id as u32);
                    }
                }
                let mut merges = HashMap::with_capacity(parsed.model.merges.len());
                for (rank, entry) in parsed.model.merges.into_iter().enumerate() {
                    if let Some(s) = entry.as_str() {
                        if let Some((a, b)) = s.split_once(' ') {
                            merges.insert((a.to_string(), b.to_string()), rank);
                        }
                    } else if let Some(arr) = entry.as_array() {
                        if arr.len() == 2 {
                            if let (Some(a), Some(b)) = (arr[0].as_str(), arr[1].as_str()) {
                                merges.insert((a.to_string(), b.to_string()), rank);
                            }
                        }
                    }
                }
                let vocab_size = vocab.len();
                Ok(Self {
                    mode: "bpe".to_string(),
                    vocab_size,
                    special_tokens,
                    model: VocabModel::Bpe { vocab, merges },
                })
            }
            "Unigram" => {
                let vocab_arr = parsed
                    .model
                    .vocab
                    .as_array()
                    .ok_or_else(|| "Unigram model.vocab must be a JSON array".to_string())?;
                let mut pieces = HashMap::with_capacity(vocab_arr.len());
                let mut max_piece_len = 1usize;
                for item in vocab_arr {
                    if let Some(pair) = item.as_array() {
                        if pair.len() >= 2 {
                            if let (Some(piece), Some(score)) = (pair[0].as_str(), pair[1].as_f64())
                            {
                                if !piece.is_empty() {
                                    max_piece_len = max_piece_len.max(piece.len());
                                    pieces.insert(piece.to_string(), score);
                                }
                            }
                        }
                    }
                }
                let vocab_size = pieces.len();
                Ok(Self {
                    mode: "unigram".to_string(),
                    vocab_size,
                    special_tokens,
                    model: VocabModel::Unigram {
                        pieces,
                        max_piece_len,
                    },
                })
            }
            other => Err(format!(
                "Unsupported tokenizer model.type '{other}' (expected BPE or Unigram)"
            )),
        }
    }

    pub fn info(&self) -> TokenizerInfo {
        TokenizerInfo {
            mode: self.mode.clone(),
            vocab_size: self.vocab_size,
            special_tokens: self.special_tokens.len(),
        }
    }

    pub fn count_tokens(&self, text: &str) -> usize {
        if text.is_empty() {
            return 0;
        }
        let mut total = 0usize;
        let mut rest = text;
        while !rest.is_empty() {
            if let Some((pos, tok_len)) = self.find_next_special(rest) {
                if pos > 0 {
                    total += self.count_plain(&rest[..pos]);
                }
                total += 1;
                rest = &rest[pos + tok_len..];
            } else {
                total += self.count_plain(rest);
                break;
            }
        }
        total
    }

    fn find_next_special(&self, text: &str) -> Option<(usize, usize)> {
        if self.special_tokens.is_empty() {
            return None;
        }
        let mut best: Option<(usize, usize)> = None;
        for sp in &self.special_tokens {
            if let Some(pos) = text.find(sp.as_str()) {
                match best {
                    None => best = Some((pos, sp.len())),
                    Some((bpos, blen)) if pos < bpos || (pos == bpos && sp.len() > blen) => {
                        best = Some((pos, sp.len()))
                    }
                    _ => {}
                }
            }
        }
        best
    }

    fn count_plain(&self, text: &str) -> usize {
        match &self.model {
            VocabModel::Bpe { vocab, merges } => count_bpe(text, vocab, merges),
            VocabModel::Unigram {
                pieces,
                max_piece_len,
            } => count_unigram(text, pieces, *max_piece_len),
        }
    }
}

fn count_bpe(
    text: &str,
    vocab: &HashMap<String, u32>,
    merges: &HashMap<(String, String), usize>,
) -> usize {
    let mut total = 0usize;
    for chunk in pretokenize_chunks(text) {
        if vocab.contains_key(&chunk) {
            total += 1;
            continue;
        }
        let mut symbols: Vec<String> = chunk.chars().map(|c| c.to_string()).collect();
        if symbols.is_empty() {
            continue;
        }
        loop {
            if symbols.len() < 2 {
                break;
            }
            let mut best_rank = usize::MAX;
            let mut best_idx = None;
            for i in 0..symbols.len() - 1 {
                if let Some(&rank) = merges.get(&(symbols[i].clone(), symbols[i + 1].clone())) {
                    if rank < best_rank {
                        best_rank = rank;
                        best_idx = Some(i);
                    }
                }
            }
            match best_idx {
                Some(idx) => {
                    let merged = format!("{}{}", symbols[idx], symbols[idx + 1]);
                    symbols[idx] = merged;
                    symbols.remove(idx + 1);
                }
                None => break,
            }
        }
        for sym in symbols {
            if vocab.contains_key(&sym) {
                total += 1;
            } else {
                // Conservative UTF-8 byte fallback for unknown pieces
                total += sym.len().max(1);
            }
        }
    }
    total
}

fn count_unigram(text: &str, pieces: &HashMap<String, f64>, max_piece_len: usize) -> usize {
    // SentencePiece replaces spaces with U+2581 ('▁')
    let normalized = text.replace(' ', "\u{2581}");
    let bytes = normalized.as_bytes();
    let n = bytes.len();
    if n == 0 {
        return 0;
    }

    // Viterbi DP over valid UTF-8 boundaries
    let mut best_score = vec![f64::NEG_INFINITY; n + 1];
    let mut best_count = vec![0usize; n + 1];
    best_score[0] = 0.0;

    for i in 0..n {
        if !normalized.is_char_boundary(i) || best_score[i] == f64::NEG_INFINITY {
            continue;
        }
        let max_end = (i + max_piece_len).min(n);
        let mut matched_any = false;
        for j in (i + 1)..=max_end {
            if !normalized.is_char_boundary(j) {
                continue;
            }
            if let Some(&score) = pieces.get(&normalized[i..j]) {
                matched_any = true;
                let cand = best_score[i] + score;
                if cand > best_score[j] {
                    best_score[j] = cand;
                    best_count[j] = best_count[i] + 1;
                }
            }
        }
        if !matched_any {
            // Advance one UTF-8 character with conservative byte-fallback penalty
            let ch = normalized[i..].chars().next().unwrap();
            let next_i = i + ch.len_utf8();
            let cand = best_score[i] - 25.0;
            if cand > best_score[next_i] {
                best_score[next_i] = cand;
                best_count[next_i] = best_count[i] + ch.len_utf8().max(1);
            }
        }
    }
    best_count[n].max(1)
}

fn pretokenize_chunks(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut chars = text.chars().peekable();
    while let Some(&c) = chars.peek() {
        let mut buf = String::new();
        if c == ' ' {
            buf.push('\u{0120}'); // GPT-2 / BPE space marker
            chars.next();
            while let Some(&nc) = chars.peek() {
                if nc.is_alphanumeric() || nc == '_' {
                    buf.push(nc);
                    chars.next();
                } else {
                    break;
                }
            }
        } else if c.is_alphanumeric() || c == '_' {
            while let Some(&nc) = chars.peek() {
                if nc.is_alphanumeric() || nc == '_' {
                    buf.push(nc);
                    chars.next();
                } else {
                    break;
                }
            }
        } else if c == '\n' || c == '\r' || c == '\t' {
            buf.push(c);
            chars.next();
        } else {
            buf.push(c);
            chars.next();
        }
        out.push(buf);
    }
    out
}

/// Calibrated conservative byte/subword fallback when no `tokenizer.json` is loaded.
/// Designed to stay slightly conservative (never dangerously undercounting Gemma 4 SentencePiece).
pub fn count_tokens_fallback(text: &str) -> usize {
    if text.is_empty() {
        return 0;
    }

    let mut tokens = 0usize;
    let mut chars = text.chars().peekable();

    while let Some(&c) = chars.peek() {
        if c == '\n' {
            chars.next();
            tokens += 1;
        } else if c.is_ascii_whitespace() {
            let mut ws_len = 0usize;
            while let Some(&nc) = chars.peek() {
                if nc.is_ascii_whitespace() && nc != '\n' {
                    ws_len += 1;
                    chars.next();
                } else {
                    break;
                }
            }
            // Indentation runs compress roughly 4 spaces per token; single spaces fold into words
            if ws_len > 1 {
                tokens += (ws_len + 3) / 4;
            }
        } else if c.is_ascii_digit() {
            let mut d_len = 0usize;
            while let Some(&nc) = chars.peek() {
                if nc.is_ascii_digit() {
                    d_len += 1;
                    chars.next();
                } else {
                    break;
                }
            }
            // Gemma / SentencePiece splits digits into 1-3 digit chunks
            tokens += (d_len + 2) / 3;
        } else if c.is_ascii_alphabetic() || c == '_' {
            let mut w_len = 0usize;
            while let Some(&nc) = chars.peek() {
                if nc.is_ascii_alphanumeric() || nc == '_' {
                    w_len += 1;
                    chars.next();
                } else {
                    break;
                }
            }
            // Conservative ~3.5 chars/token for code identifiers & English words
            tokens += ((w_len * 10) + 34) / 35;
        } else if c.is_ascii() {
            // Punctuation / operators: group short pairs (e.g. `=>`, `::`, `!=`) as 1 token
            chars.next();
            let mut p_len = 1usize;
            while p_len < 2 {
                if let Some(&nc) = chars.peek() {
                    if nc.is_ascii_punctuation() && nc != '_' && nc == c {
                        p_len += 1;
                        chars.next();
                    } else {
                        break;
                    }
                } else {
                    break;
                }
            }
            tokens += 1;
        } else {
            // Non-ASCII (CJK, emoji, accented): conservative UTF-8 byte-based estimate
            chars.next();
            let utf8_bytes = c.len_utf8();
            tokens += if utf8_bytes >= 4 { 2 } else { 1 };
        }
    }

    tokens.max(1)
}

pub fn load_tokenizer_json(raw: &str) -> Result<TokenizerInfo, String> {
    let loaded = LoadedTokenizer::from_json(raw)?;
    let info = loaded.info();
    ACTIVE_TOKENIZER.with(|slot| {
        *slot.borrow_mut() = Some(loaded);
    });
    Ok(info)
}

pub fn clear_tokenizer() {
    ACTIVE_TOKENIZER.with(|slot| {
        *slot.borrow_mut() = None;
    });
}

pub fn active_tokenizer_info() -> TokenizerInfo {
    ACTIVE_TOKENIZER.with(|slot| match slot.borrow().as_ref() {
        Some(tok) => tok.info(),
        None => TokenizerInfo {
            mode: "fallback".to_string(),
            vocab_size: 0,
            special_tokens: 0,
        },
    })
}

pub fn count_tokens(text: &str) -> usize {
    ACTIVE_TOKENIZER.with(|slot| match slot.borrow().as_ref() {
        Some(tok) => tok.count_tokens(text),
        None => count_tokens_fallback(text),
    })
}

/// Truncates `text` so that `count_tokens(result) <= max_tokens`, appending `marker` when truncated.
pub fn truncate_to_tokens(text: &str, max_tokens: usize, marker: &str) -> String {
    if max_tokens == 0 || text.is_empty() {
        return String::new();
    }
    if count_tokens(text) <= max_tokens {
        return text.to_string();
    }
    let marker_tokens = count_tokens(marker);
    if max_tokens <= marker_tokens {
        return String::new();
    }
    let target = max_tokens - marker_tokens;

    // Binary search over UTF-8 char boundaries for exact largest prefix <= target tokens
    let boundaries: Vec<usize> = text
        .char_indices()
        .map(|(idx, _)| idx)
        .chain(std::iter::once(text.len()))
        .collect();

    let mut lo = 0usize;
    let mut hi = boundaries.len() - 1;
    let mut best = 0usize;

    while lo <= hi {
        let mid = lo + (hi - lo) / 2;
        let slice = &text[..boundaries[mid]];
        if count_tokens(slice) <= target {
            best = mid;
            lo = mid + 1;
        } else if mid == 0 {
            break;
        } else {
            hi = mid - 1;
        }
    }

    let mut out = text[..boundaries[best]].trim_end().to_string();
    out.push_str(marker);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fallback_handles_empty_code_and_unicode() {
        clear_tokenizer();
        assert_eq!(count_tokens(""), 0);
        assert!(count_tokens("export function sum(a: number, b: number): number { return a + b; }") >= 15);
        assert!(count_tokens("こんにちは世界🚀") >= 7);
    }

    #[test]
    fn loads_bpe_tokenizer_json_and_counts_exact() {
        let json = r#"{
            "added_tokens": [{"content": "<bos>", "special": true}],
            "model": {
                "type": "BPE",
                "vocab": {"<bos>": 0, "h": 1, "e": 2, "l": 3, "o": 4, "he": 5, "hel": 6, "hell": 7, "hello": 8, "Ġworld": 9},
                "merges": ["h e", "he l", "hel l", "hell o"]
            }
        }"#;
        let info = load_tokenizer_json(json).expect("bpe load");
        assert_eq!(info.mode, "bpe");
        assert_eq!(count_tokens("<bos>hello world"), 3);
        clear_tokenizer();
    }

    #[test]
    fn loads_unigram_tokenizer_json_and_counts_exact() {
        let json = r#"{
            "added_tokens": [{"content": "<eos>", "special": true}],
            "model": {
                "type": "Unigram",
                "vocab": [["▁hello", -1.0], ["▁world", -1.2], ["hello", -1.1], ["▁", -3.0]]
            }
        }"#;
        let info = load_tokenizer_json(json).expect("unigram load");
        assert_eq!(info.mode, "unigram");
        assert_eq!(count_tokens("hello world<eos>"), 3);
        clear_tokenizer();
    }

    #[test]
    fn truncate_to_tokens_respects_ceiling() {
        clear_tokenizer();
        let long = "function computeDelta(alpha: number, beta: number): number { return alpha - beta; }\n".repeat(20);
        let truncated = truncate_to_tokens(&long, 30, "\n...[truncated]");
        assert!(truncated.ends_with("...[truncated]"));
        assert!(count_tokens(&truncated) <= 30);
    }
}
