use crate::vfs::PosixVfs;
use flate2::read::GzDecoder;
use semver::{Version, VersionReq};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::io::Read;
use tar::Archive;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PackageManifestSummary {
    pub name: String,
    pub version: String,
    pub main: Option<String>,
    pub module: Option<String>,
    pub dependencies: BTreeMap<String, String>,
    pub dev_dependencies: BTreeMap<String, String>,
    pub bin: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TarballExtractResult {
    pub extracted_files: usize,
    pub total_bytes: usize,
    pub target_dir: String,
}

/// Resolve the highest semver version satisfying `range` from `available_versions`.
/// Handles `*`, `latest`, exact versions, caret (`^`), tilde (`~`), and npm `||` ranges.
pub fn resolve_semver_version(range: &str, available_versions: &[String]) -> Option<String> {
    let trimmed = range.trim();
    let mut parsed: Vec<(Version, &str)> = available_versions
        .iter()
        .filter_map(|v| Version::parse(v.trim()).ok().map(|sv| (sv, v.as_str())))
        .collect();
    parsed.sort_by(|a, b| b.0.cmp(&a.0));

    if trimmed.is_empty() || trimmed == "*" || trimmed == "latest" {
        return parsed
            .iter()
            .find(|(v, _)| v.pre.is_empty())
            .or_else(|| parsed.first())
            .map(|(_, raw)| (*raw).to_string());
    }

    // Support npm `||` union ranges by testing each clause.
    let reqs: Vec<VersionReq> = trimmed
        .split("||")
        .filter_map(|part| normalize_npm_range(part.trim()))
        .filter_map(|norm| VersionReq::parse(&norm).ok())
        .collect();

    if reqs.is_empty() {
        // Fallback: exact string match
        return available_versions
            .iter()
            .find(|v| v.trim() == trimmed)
            .cloned();
    }

    parsed
        .iter()
        .find(|(v, _)| reqs.iter().any(|req| req.matches(v)))
        .map(|(_, raw)| (*raw).to_string())
}

fn normalize_npm_range(raw: &str) -> Option<String> {
    if raw.is_empty() {
        return None;
    }
    // Replace space-separated comparator pairs like ">=18.0.0 <20.0.0" with comma-separated for `semver`
    let tokens: Vec<&str> = raw.split_whitespace().collect();
    if tokens.len() > 1 {
        Some(tokens.join(", "))
    } else {
        Some(raw.to_string())
    }
}

/// Extract a gzipped npm `.tgz` tarball directly into `target_dir` inside `PosixVfs`.
/// Typically `strip_components = 1` strips the standard npm `package/` top-level directory.
pub fn extract_tarball_into_vfs(
    vfs: &mut PosixVfs,
    tgz_bytes: &[u8],
    target_dir: &str,
    strip_components: usize,
) -> Result<TarballExtractResult, String> {
    let norm_target = PosixVfs::normalize_path(target_dir);
    vfs.mkdir(&norm_target, true)?;

    let decoder = GzDecoder::new(tgz_bytes);
    let mut archive = Archive::new(decoder);
    let entries = archive
        .entries()
        .map_err(|e| format!("Failed to read tarball entries: {e}"))?;

    let mut extracted_files = 0usize;
    let mut total_bytes = 0usize;

    for entry_res in entries {
        let mut entry = entry_res.map_err(|e| format!("Corrupt tarball entry: {e}"))?;
        let raw_path = entry
            .path()
            .map_err(|e| format!("Invalid tarball entry path: {e}"))?
            .to_string_lossy()
            .replace('\\', "/");

        let parts: Vec<&str> = raw_path
            .trim_start_matches("./")
            .trim_start_matches('/')
            .split('/')
            .filter(|s| !s.is_empty())
            .collect();

        if parts.len() <= strip_components {
            continue;
        }
        let rel = parts[strip_components..].join("/");
        let dest_path = format!("{norm_target}/{rel}");

        let entry_type = entry.header().entry_type();
        if entry_type.is_dir() {
            vfs.mkdir(&dest_path, true)?;
        } else if entry_type.is_file() {
            let mut buf = Vec::new();
            entry
                .read_to_end(&mut buf)
                .map_err(|e| format!("Failed reading tarball file '{rel}': {e}"))?;
            total_bytes += buf.len();
            vfs.write_file(&dest_path, &buf)?;
            if let Ok(mode) = entry.header().mode() {
                let _ = vfs.chmod(&dest_path, mode & 0o777);
            }
            extracted_files += 1;
        } else if entry_type.is_symlink() {
            if let Ok(Some(link)) = entry.link_name() {
                let _ = vfs.symlink(&link.to_string_lossy(), &dest_path);
            }
        }
    }

    Ok(TarballExtractResult {
        extracted_files,
        total_bytes,
        target_dir: norm_target,
    })
}

pub fn parse_package_manifest(raw_json: &str) -> Result<PackageManifestSummary, String> {
    let val: serde_json::Value =
        serde_json::from_str(raw_json).map_err(|e| format!("Invalid package.json: {e}"))?;
    let name = val
        .get("name")
        .and_then(|v| v.as_str())
        .unwrap_or("unnamed")
        .to_string();
    let version = val
        .get("version")
        .and_then(|v| v.as_str())
        .unwrap_or("0.0.0")
        .to_string();
    let main = val.get("main").and_then(|v| v.as_str()).map(String::from);
    let module = val.get("module").and_then(|v| v.as_str()).map(String::from);

    let dependencies = extract_string_map(val.get("dependencies"));
    let dev_dependencies = extract_string_map(val.get("devDependencies"));
    let mut bin = BTreeMap::new();
    match val.get("bin") {
        Some(serde_json::Value::String(s)) => {
            bin.insert(name.clone(), s.clone());
        }
        Some(serde_json::Value::Object(map)) => {
            for (k, v) in map {
                if let Some(s) = v.as_str() {
                    bin.insert(k.clone(), s.to_string());
                }
            }
        }
        _ => {}
    }

    Ok(PackageManifestSummary {
        name,
        version,
        main,
        module,
        dependencies,
        dev_dependencies,
        bin,
    })
}

fn extract_string_map(val: Option<&serde_json::Value>) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    if let Some(serde_json::Value::Object(map)) = val {
        for (k, v) in map {
            if let Some(s) = v.as_str() {
                out.insert(k.clone(), s.to_string());
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::write::GzEncoder;
    use flate2::Compression;

    #[test]
    fn resolves_semver_ranges() {
        let versions = vec![
            "15.1.0".to_string(),
            "16.0.0".to_string(),
            "16.1.4".to_string(),
            "17.0.0-canary.1".to_string(),
        ];
        assert_eq!(
            resolve_semver_version("^16.0.0", &versions).as_deref(),
            Some("16.1.4")
        );
        assert_eq!(
            resolve_semver_version("latest", &versions).as_deref(),
            Some("16.1.4")
        );
        assert_eq!(
            resolve_semver_version(">=15.0.0 <16.0.0", &versions).as_deref(),
            Some("15.1.0")
        );
    }

    #[test]
    fn extracts_gzip_tarball_into_vfs() {
        let mut tar_buf = Vec::new();
        {
            let enc = GzEncoder::new(&mut tar_buf, Compression::default());
            let mut builder = tar::Builder::new(enc);

            let data = b"module.exports = { ok: true };";
            let mut header = tar::Header::new_gnu();
            header.set_size(data.len() as u64);
            header.set_mode(0o644);
            header.set_cksum();
            builder
                .append_data(&mut header, "package/index.js", &data[..])
                .unwrap();
            builder.finish().unwrap();
        }

        let mut vfs = PosixVfs::new(1000);
        let res = extract_tarball_into_vfs(&mut vfs, &tar_buf, "/workspace/node_modules/demo", 1)
            .unwrap();
        assert_eq!(res.extracted_files, 1);
        assert_eq!(
            vfs.read_file("/workspace/node_modules/demo/index.js").unwrap(),
            b"module.exports = { ok: true };"
        );
    }
}
