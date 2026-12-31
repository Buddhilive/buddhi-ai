use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};

const MAX_SYMLINK_DEPTH: usize = 32;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum NodeKind {
    File,
    Directory,
    Symlink,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VfsStat {
    pub ino: u64,
    pub kind: NodeKind,
    pub size: usize,
    pub mode: u32,
    pub mtime_ms: u64,
    pub ctime_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DirEntry {
    pub name: String,
    pub kind: NodeKind,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VfsFileSnapshot {
    pub path: String,
    pub content: String,
}

#[derive(Debug, Clone)]
enum InodeData {
    File(Vec<u8>),
    Directory(BTreeMap<String, u64>),
    Symlink(String),
}

#[derive(Debug, Clone)]
struct Inode {
    ino: u64,
    mode: u32,
    mtime_ms: u64,
    ctime_ms: u64,
    data: InodeData,
}

impl Inode {
    fn kind(&self) -> NodeKind {
        match self.data {
            InodeData::File(_) => NodeKind::File,
            InodeData::Directory(_) => NodeKind::Directory,
            InodeData::Symlink(_) => NodeKind::Symlink,
        }
    }

    fn size(&self) -> usize {
        match &self.data {
            InodeData::File(bytes) => bytes.len(),
            InodeData::Directory(children) => children.len(),
            InodeData::Symlink(target) => target.len(),
        }
    }

    fn to_stat(&self) -> VfsStat {
        VfsStat {
            ino: self.ino,
            kind: self.kind(),
            size: self.size(),
            mode: self.mode,
            mtime_ms: self.mtime_ms,
            ctime_ms: self.ctime_ms,
        }
    }
}

#[derive(Debug, Clone)]
pub struct PosixVfs {
    next_ino: u64,
    inodes: HashMap<u64, Inode>,
    root_ino: u64,
    now_ms: u64,
}

impl Default for PosixVfs {
    fn default() -> Self {
        Self::new(0)
    }
}

impl PosixVfs {
    pub fn new(now_ms: u64) -> Self {
        let mut inodes = HashMap::new();
        inodes.insert(
            1,
            Inode {
                ino: 1,
                mode: 0o755,
                mtime_ms: now_ms,
                ctime_ms: now_ms,
                data: InodeData::Directory(BTreeMap::new()),
            },
        );
        let mut vfs = Self {
            next_ino: 2,
            inodes,
            root_ino: 1,
            now_ms,
        };
        let _ = vfs.mkdir("/workspace", true);
        let _ = vfs.mkdir("/tmp", true);
        vfs
    }

    pub fn set_clock(&mut self, now_ms: u64) {
        self.now_ms = now_ms;
    }

    pub fn normalize_path(raw: &str) -> String {
        let replaced = raw.replace('\\', "/");
        let mut stack: Vec<&str> = Vec::new();
        for seg in replaced.split('/') {
            match seg {
                "" | "." => continue,
                ".." => {
                    stack.pop();
                }
                other => stack.push(other),
            }
        }
        if stack.is_empty() {
            "/".to_string()
        } else {
            format!("/{}", stack.join("/"))
        }
    }

    fn split_parent_name(path: &str) -> Result<(String, String), String> {
        let norm = Self::normalize_path(path);
        if norm == "/" {
            return Err("EISDIR: cannot operate on root '/'".to_string());
        }
        let idx = norm.rfind('/').unwrap_or(0);
        let parent = if idx == 0 {
            "/".to_string()
        } else {
            norm[..idx].to_string()
        };
        let name = norm[idx + 1..].to_string();
        Ok((parent, name))
    }

    fn alloc_ino(&mut self) -> u64 {
        let ino = self.next_ino;
        self.next_ino += 1;
        ino
    }

    fn resolve_ino(&self, path: &str, follow_last_symlink: bool) -> Result<u64, String> {
        self.resolve_ino_inner(path, follow_last_symlink, 0)
    }

    fn resolve_ino_inner(
        &self,
        path: &str,
        follow_last_symlink: bool,
        depth: usize,
    ) -> Result<u64, String> {
        if depth > MAX_SYMLINK_DEPTH {
            return Err(format!("ELOOP: too many symbolic links resolving '{path}'"));
        }
        let norm = Self::normalize_path(path);
        if norm == "/" {
            return Ok(self.root_ino);
        }

        let segments: Vec<&str> = norm.trim_start_matches('/').split('/').collect();
        let mut current = self.root_ino;
        let mut built_path = String::new();

        for (i, seg) in segments.iter().enumerate() {
            let is_last = i + 1 == segments.len();
            let node = self
                .inodes
                .get(&current)
                .ok_or_else(|| format!("ENOENT: missing inode for '{norm}'"))?;

            let child_ino = match &node.data {
                InodeData::Directory(children) => *children
                    .get(*seg)
                    .ok_or_else(|| format!("ENOENT: no such file or directory '{norm}'"))?,
                _ => {
                    return Err(format!("ENOTDIR: not a directory '{built_path}'"));
                }
            };

            let child = self
                .inodes
                .get(&child_ino)
                .ok_or_else(|| format!("ENOENT: dangling child inode for '{norm}'"))?;

            if let InodeData::Symlink(target) = &child.data {
                if !is_last || follow_last_symlink {
                    let resolved_target = if target.starts_with('/') {
                        target.clone()
                    } else if built_path.is_empty() {
                        format!("/{target}")
                    } else {
                        format!("{built_path}/{target}")
                    };
                    let remainder = if is_last {
                        String::new()
                    } else {
                        format!("/{}", segments[i + 1..].join("/"))
                    };
                    let next_path = format!("{resolved_target}{remainder}");
                    return self.resolve_ino_inner(&next_path, follow_last_symlink, depth + 1);
                }
            }

            built_path.push('/');
            built_path.push_str(seg);
            current = child_ino;
        }

        Ok(current)
    }

    pub fn exists(&self, path: &str) -> bool {
        self.resolve_ino(path, true).is_ok()
    }

    pub fn stat(&self, path: &str) -> Result<VfsStat, String> {
        let ino = self.resolve_ino(path, true)?;
        self.inodes
            .get(&ino)
            .map(Inode::to_stat)
            .ok_or_else(|| format!("ENOENT: '{path}'"))
    }

    pub fn lstat(&self, path: &str) -> Result<VfsStat, String> {
        let ino = self.resolve_ino(path, false)?;
        self.inodes
            .get(&ino)
            .map(Inode::to_stat)
            .ok_or_else(|| format!("ENOENT: '{path}'"))
    }

    pub fn mkdir(&mut self, path: &str, recursive: bool) -> Result<(), String> {
        let norm = Self::normalize_path(path);
        if norm == "/" {
            return if recursive {
                Ok(())
            } else {
                Err("EEXIST: '/' already exists".to_string())
            };
        }

        let segments: Vec<&str> = norm.trim_start_matches('/').split('/').collect();
        let mut current = self.root_ino;

        for (idx, seg) in segments.iter().enumerate() {
            let is_last = idx + 1 == segments.len();
            let existing = match &self.inodes.get(&current).unwrap().data {
                InodeData::Directory(children) => children.get(*seg).copied(),
                _ => return Err(format!("ENOTDIR: parent is not a directory in '{norm}'")),
            };

            match existing {
                Some(child_ino) => {
                    let kind = self.inodes.get(&child_ino).unwrap().kind();
                    if kind != NodeKind::Directory {
                        return Err(format!("EEXIST: '{seg}' exists and is not a directory"));
                    }
                    if is_last && !recursive {
                        return Err(format!("EEXIST: directory already exists '{norm}'"));
                    }
                    current = child_ino;
                }
                None => {
                    if !is_last && !recursive {
                        return Err(format!("ENOENT: parent directory does not exist for '{norm}'"));
                    }
                    let new_ino = self.alloc_ino();
                    let now = self.now_ms;
                    self.inodes.insert(
                        new_ino,
                        Inode {
                            ino: new_ino,
                            mode: 0o755,
                            mtime_ms: now,
                            ctime_ms: now,
                            data: InodeData::Directory(BTreeMap::new()),
                        },
                    );
                    if let Some(parent) = self.inodes.get_mut(&current) {
                        if let InodeData::Directory(children) = &mut parent.data {
                            children.insert((*seg).to_string(), new_ino);
                        }
                        parent.mtime_ms = now;
                    }
                    current = new_ino;
                }
            }
        }
        Ok(())
    }

    pub fn write_file(&mut self, path: &str, bytes: &[u8]) -> Result<(), String> {
        let (parent_path, name) = Self::split_parent_name(path)?;
        self.mkdir(&parent_path, true)?;
        let parent_ino = self.resolve_ino(&parent_path, true)?;
        let existing_ino = match &self.inodes.get(&parent_ino).unwrap().data {
            InodeData::Directory(children) => children.get(&name).copied(),
            _ => return Err(format!("ENOTDIR: '{parent_path}'")),
        };

        let now = self.now_ms;
        if let Some(child_ino) = existing_ino {
            let target_ino = if matches!(self.inodes.get(&child_ino).unwrap().data, InodeData::Symlink(_)) {
                self.resolve_ino(path, true)?
            } else {
                child_ino
            };
            let node = self.inodes.get_mut(&target_ino).unwrap();
            match &mut node.data {
                InodeData::File(buf) => {
                    buf.clear();
                    buf.extend_from_slice(bytes);
                    node.mtime_ms = now;
                    return Ok(());
                }
                _ => return Err(format!("EISDIR: cannot overwrite directory '{path}'")),
            }
        }

        let new_ino = self.alloc_ino();
        self.inodes.insert(
            new_ino,
            Inode {
                ino: new_ino,
                mode: 0o644,
                mtime_ms: now,
                ctime_ms: now,
                data: InodeData::File(bytes.to_vec()),
            },
        );
        if let Some(parent) = self.inodes.get_mut(&parent_ino) {
            if let InodeData::Directory(children) = &mut parent.data {
                children.insert(name, new_ino);
            }
            parent.mtime_ms = now;
        }
        Ok(())
    }

    pub fn append_file(&mut self, path: &str, bytes: &[u8]) -> Result<(), String> {
        if let Ok(ino) = self.resolve_ino(path, true) {
            let now = self.now_ms;
            let node = self.inodes.get_mut(&ino).unwrap();
            match &mut node.data {
                InodeData::File(buf) => {
                    buf.extend_from_slice(bytes);
                    node.mtime_ms = now;
                    return Ok(());
                }
                _ => return Err(format!("EISDIR: '{path}'")),
            }
        }
        self.write_file(path, bytes)
    }

    pub fn read_file(&self, path: &str) -> Result<Vec<u8>, String> {
        let ino = self.resolve_ino(path, true)?;
        let node = self
            .inodes
            .get(&ino)
            .ok_or_else(|| format!("ENOENT: '{path}'"))?;
        match &node.data {
            InodeData::File(bytes) => Ok(bytes.clone()),
            InodeData::Directory(_) => Err(format!("EISDIR: illegal operation on directory '{path}'")),
            InodeData::Symlink(_) => Err(format!("ELOOP: unresolved symlink '{path}'")),
        }
    }

    pub fn readdir(&self, path: &str) -> Result<Vec<DirEntry>, String> {
        let ino = self.resolve_ino(path, true)?;
        let node = self
            .inodes
            .get(&ino)
            .ok_or_else(|| format!("ENOENT: '{path}'"))?;
        match &node.data {
            InodeData::Directory(children) => {
                let mut entries = Vec::with_capacity(children.len());
                for (name, child_ino) in children {
                    if let Some(child) = self.inodes.get(child_ino) {
                        entries.push(DirEntry {
                            name: name.clone(),
                            kind: child.kind(),
                        });
                    }
                }
                Ok(entries)
            }
            _ => Err(format!("ENOTDIR: not a directory '{path}'")),
        }
    }

    pub fn symlink(&mut self, target: &str, link_path: &str) -> Result<(), String> {
        let (parent_path, name) = Self::split_parent_name(link_path)?;
        self.mkdir(&parent_path, true)?;
        let parent_ino = self.resolve_ino(&parent_path, true)?;
        let new_ino = self.alloc_ino();
        let now = self.now_ms;
        self.inodes.insert(
            new_ino,
            Inode {
                ino: new_ino,
                mode: 0o777,
                mtime_ms: now,
                ctime_ms: now,
                data: InodeData::Symlink(target.to_string()),
            },
        );
        if let Some(parent) = self.inodes.get_mut(&parent_ino) {
            if let InodeData::Directory(children) = &mut parent.data {
                children.insert(name, new_ino);
            }
            parent.mtime_ms = now;
        }
        Ok(())
    }

    pub fn readlink(&self, path: &str) -> Result<String, String> {
        let ino = self.resolve_ino(path, false)?;
        let node = self
            .inodes
            .get(&ino)
            .ok_or_else(|| format!("ENOENT: '{path}'"))?;
        match &node.data {
            InodeData::Symlink(target) => Ok(target.clone()),
            _ => Err(format!("EINVAL: not a symlink '{path}'")),
        }
    }

    pub fn unlink(&mut self, path: &str) -> Result<(), String> {
        let (parent_path, name) = Self::split_parent_name(path)?;
        let parent_ino = self.resolve_ino(&parent_path, true)?;
        let child_ino = match &self.inodes.get(&parent_ino).unwrap().data {
            InodeData::Directory(children) => children
                .get(&name)
                .copied()
                .ok_or_else(|| format!("ENOENT: '{path}'"))?,
            _ => return Err(format!("ENOTDIR: '{parent_path}'")),
        };
        if self.inodes.get(&child_ino).unwrap().kind() == NodeKind::Directory {
            return Err(format!("EISDIR: cannot unlink directory '{path}'"));
        }
        if let Some(parent) = self.inodes.get_mut(&parent_ino) {
            if let InodeData::Directory(children) = &mut parent.data {
                children.remove(&name);
            }
            parent.mtime_ms = self.now_ms;
        }
        self.inodes.remove(&child_ino);
        Ok(())
    }

    pub fn rmdir(&mut self, path: &str, recursive: bool) -> Result<(), String> {
        let (parent_path, name) = Self::split_parent_name(path)?;
        let parent_ino = self.resolve_ino(&parent_path, true)?;
        let child_ino = match &self.inodes.get(&parent_ino).unwrap().data {
            InodeData::Directory(children) => children
                .get(&name)
                .copied()
                .ok_or_else(|| format!("ENOENT: '{path}'"))?,
            _ => return Err(format!("ENOTDIR: '{parent_path}'")),
        };

        let is_empty = match &self.inodes.get(&child_ino).unwrap().data {
            InodeData::Directory(children) => children.is_empty(),
            _ => return Err(format!("ENOTDIR: '{path}'")),
        };

        if !is_empty && !recursive {
            return Err(format!("ENOTEMPTY: directory not empty '{path}'"));
        }

        if let Some(parent) = self.inodes.get_mut(&parent_ino) {
            if let InodeData::Directory(children) = &mut parent.data {
                children.remove(&name);
            }
            parent.mtime_ms = self.now_ms;
        }
        self.remove_inode_recursive(child_ino);
        Ok(())
    }

    fn remove_inode_recursive(&mut self, ino: u64) {
        if let Some(node) = self.inodes.remove(&ino) {
            if let InodeData::Directory(children) = node.data {
                for (_, child_ino) in children {
                    self.remove_inode_recursive(child_ino);
                }
            }
        }
    }

    pub fn rename(&mut self, from: &str, to: &str) -> Result<(), String> {
        let (from_parent_path, from_name) = Self::split_parent_name(from)?;
        let (to_parent_path, to_name) = Self::split_parent_name(to)?;
        self.mkdir(&to_parent_path, true)?;

        let from_parent_ino = self.resolve_ino(&from_parent_path, true)?;
        let to_parent_ino = self.resolve_ino(&to_parent_path, true)?;

        let moved_ino = match &mut self.inodes.get_mut(&from_parent_ino).unwrap().data {
            InodeData::Directory(children) => children
                .remove(&from_name)
                .ok_or_else(|| format!("ENOENT: '{from}'"))?,
            _ => return Err(format!("ENOTDIR: '{from_parent_path}'")),
        };

        let replaced = match &mut self.inodes.get_mut(&to_parent_ino).unwrap().data {
            InodeData::Directory(children) => children.insert(to_name, moved_ino),
            _ => return Err(format!("ENOTDIR: '{to_parent_path}'")),
        };
        if let Some(old_ino) = replaced {
            if old_ino != moved_ino {
                self.remove_inode_recursive(old_ino);
            }
        }
        Ok(())
    }

    pub fn chmod(&mut self, path: &str, mode: u32) -> Result<(), String> {
        let ino = self.resolve_ino(path, true)?;
        if let Some(node) = self.inodes.get_mut(&ino) {
            node.mode = mode;
            node.ctime_ms = self.now_ms;
            Ok(())
        } else {
            Err(format!("ENOENT: '{path}'"))
        }
    }

    /// Collect all UTF-8 text files under `prefix` (excluding `node_modules` and `.next` by default).
    pub fn snapshot_text_files(&self, prefix: &str, exclude_dirs: &[&str]) -> Vec<VfsFileSnapshot> {
        let norm_prefix = Self::normalize_path(prefix);
        let Ok(start_ino) = self.resolve_ino(&norm_prefix, true) else {
            return Vec::new();
        };
        let mut out = Vec::new();
        self.collect_text_files(start_ino, &norm_prefix, exclude_dirs, &mut out);
        out
    }

    fn collect_text_files(
        &self,
        ino: u64,
        current_path: &str,
        exclude_dirs: &[&str],
        out: &mut Vec<VfsFileSnapshot>,
    ) {
        let Some(node) = self.inodes.get(&ino) else {
            return;
        };
        match &node.data {
            InodeData::File(bytes) => {
                if let Ok(text) = std::str::from_utf8(bytes) {
                    out.push(VfsFileSnapshot {
                        path: current_path.to_string(),
                        content: text.to_string(),
                    });
                }
            }
            InodeData::Directory(children) => {
                for (name, child_ino) in children {
                    if exclude_dirs.contains(&name.as_str()) {
                        continue;
                    }
                    let child_path = if current_path == "/" {
                        format!("/{name}")
                    } else {
                        format!("{current_path}/{name}")
                    };
                    self.collect_text_files(*child_ino, &child_path, exclude_dirs, out);
                }
            }
            InodeData::Symlink(_) => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crud_and_symlinks_work() {
        let mut vfs = PosixVfs::new(1000);
        vfs.write_file("/workspace/src/app/page.tsx", b"export default function Page() {}")
            .unwrap();
        assert!(vfs.exists("/workspace/src/app/page.tsx"));

        let content = vfs.read_file("/workspace/src/app/page.tsx").unwrap();
        assert_eq!(content, b"export default function Page() {}");

        vfs.symlink("/workspace/src/app/page.tsx", "/workspace/page-link.tsx")
            .unwrap();
        assert_eq!(
            vfs.readlink("/workspace/page-link.tsx").unwrap(),
            "/workspace/src/app/page.tsx"
        );
        assert_eq!(
            vfs.read_file("/workspace/page-link.tsx").unwrap(),
            b"export default function Page() {}"
        );

        vfs.rename("/workspace/src/app/page.tsx", "/workspace/src/app/index.tsx")
            .unwrap();
        assert!(!vfs.exists("/workspace/src/app/page.tsx"));
        assert!(vfs.exists("/workspace/src/app/index.tsx"));

        let entries = vfs.readdir("/workspace/src/app").unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].name, "index.tsx");
    }

    #[test]
    fn snapshot_excludes_node_modules() {
        let mut vfs = PosixVfs::new(1000);
        vfs.write_file("/workspace/package.json", b"{}").unwrap();
        vfs.write_file("/workspace/node_modules/react/index.js", b"module.exports = {}")
            .unwrap();
        let snap = vfs.snapshot_text_files("/workspace", &["node_modules", ".next"]);
        assert_eq!(snap.len(), 1);
        assert_eq!(snap[0].path, "/workspace/package.json");
    }
}
