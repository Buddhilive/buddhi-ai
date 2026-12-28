pub mod npm;
pub mod process;
pub mod vfs;

use crate::npm::{extract_tarball_into_vfs, parse_package_manifest, resolve_semver_version};
use crate::process::ProcessTable;
use crate::vfs::PosixVfs;
use std::collections::BTreeMap;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct WebContainerKernel {
    vfs: PosixVfs,
    processes: ProcessTable,
}

#[wasm_bindgen]
impl WebContainerKernel {
    #[wasm_bindgen(constructor)]
    pub fn new(now_ms: f64) -> Self {
        Self {
            vfs: PosixVfs::new(now_ms as u64),
            processes: ProcessTable::new(),
        }
    }

    pub fn set_clock(&mut self, now_ms: f64) {
        self.vfs.set_clock(now_ms as u64);
    }

    // ---- POSIX VFS ----

    pub fn exists(&self, path: &str) -> bool {
        self.vfs.exists(path)
    }

    pub fn stat(&self, path: &str) -> Result<JsValue, JsValue> {
        let st = self.vfs.stat(path).map_err(|e| JsValue::from_str(&e))?;
        serde_wasm_bindgen::to_value(&st).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    pub fn lstat(&self, path: &str) -> Result<JsValue, JsValue> {
        let st = self.vfs.lstat(path).map_err(|e| JsValue::from_str(&e))?;
        serde_wasm_bindgen::to_value(&st).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    pub fn mkdir(&mut self, path: &str, recursive: bool) -> Result<(), JsValue> {
        self.vfs
            .mkdir(path, recursive)
            .map_err(|e| JsValue::from_str(&e))
    }

    pub fn write_file(&mut self, path: &str, bytes: &[u8]) -> Result<(), JsValue> {
        self.vfs
            .write_file(path, bytes)
            .map_err(|e| JsValue::from_str(&e))
    }

    pub fn append_file(&mut self, path: &str, bytes: &[u8]) -> Result<(), JsValue> {
        self.vfs
            .append_file(path, bytes)
            .map_err(|e| JsValue::from_str(&e))
    }

    pub fn read_file(&self, path: &str) -> Result<Vec<u8>, JsValue> {
        self.vfs.read_file(path).map_err(|e| JsValue::from_str(&e))
    }

    pub fn readdir(&self, path: &str) -> Result<JsValue, JsValue> {
        let entries = self.vfs.readdir(path).map_err(|e| JsValue::from_str(&e))?;
        serde_wasm_bindgen::to_value(&entries).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    pub fn symlink(&mut self, target: &str, link_path: &str) -> Result<(), JsValue> {
        self.vfs
            .symlink(target, link_path)
            .map_err(|e| JsValue::from_str(&e))
    }

    pub fn readlink(&self, path: &str) -> Result<String, JsValue> {
        self.vfs.readlink(path).map_err(|e| JsValue::from_str(&e))
    }

    pub fn unlink(&mut self, path: &str) -> Result<(), JsValue> {
        self.vfs.unlink(path).map_err(|e| JsValue::from_str(&e))
    }

    pub fn rmdir(&mut self, path: &str, recursive: bool) -> Result<(), JsValue> {
        self.vfs
            .rmdir(path, recursive)
            .map_err(|e| JsValue::from_str(&e))
    }

    pub fn rename(&mut self, from: &str, to: &str) -> Result<(), JsValue> {
        self.vfs.rename(from, to).map_err(|e| JsValue::from_str(&e))
    }

    pub fn chmod(&mut self, path: &str, mode: u32) -> Result<(), JsValue> {
        self.vfs.chmod(path, mode).map_err(|e| JsValue::from_str(&e))
    }

    pub fn snapshot_workspace_files(&self) -> Result<JsValue, JsValue> {
        let files = self
            .vfs
            .snapshot_text_files("/workspace", &["node_modules", ".next", ".git"]);
        serde_wasm_bindgen::to_value(&files).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    // ---- NPM Resolver & Tarball Unpacker ----

    pub fn resolve_semver(&self, range: &str, versions_js: JsValue) -> Result<JsValue, JsValue> {
        let versions: Vec<String> = serde_wasm_bindgen::from_value(versions_js)
            .map_err(|e| JsValue::from_str(&format!("Invalid versions array: {e}")))?;
        let resolved = resolve_semver_version(range, &versions);
        serde_wasm_bindgen::to_value(&resolved).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    pub fn extract_tarball(
        &mut self,
        tgz_bytes: &[u8],
        target_dir: &str,
        strip_components: usize,
    ) -> Result<JsValue, JsValue> {
        let res = extract_tarball_into_vfs(&mut self.vfs, tgz_bytes, target_dir, strip_components)
            .map_err(|e| JsValue::from_str(&e))?;
        serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    pub fn parse_manifest(&self, raw_json: &str) -> Result<JsValue, JsValue> {
        let summary = parse_package_manifest(raw_json).map_err(|e| JsValue::from_str(&e))?;
        serde_wasm_bindgen::to_value(&summary).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    // ---- Process Table ----

    pub fn spawn_process(
        &mut self,
        command: &str,
        args_js: JsValue,
        cwd: &str,
        env_js: JsValue,
        ppid: u32,
        now_ms: f64,
    ) -> Result<JsValue, JsValue> {
        let args: Vec<String> = serde_wasm_bindgen::from_value(args_js).unwrap_or_default();
        let env: BTreeMap<String, String> =
            serde_wasm_bindgen::from_value(env_js).unwrap_or_default();
        let rec = self.processes.spawn(
            command.to_string(),
            args,
            cwd.to_string(),
            env,
            ppid,
            now_ms as u64,
        );
        serde_wasm_bindgen::to_value(&rec).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    pub fn push_stdout(&mut self, pid: u32, chunk: &str) {
        self.processes.push_stdout(pid, chunk);
    }

    pub fn push_stderr(&mut self, pid: u32, chunk: &str) {
        self.processes.push_stderr(pid, chunk);
    }

    pub fn drain_output(&mut self, pid: u32) -> Result<JsValue, JsValue> {
        let out = self.processes.drain_output(pid);
        serde_wasm_bindgen::to_value(&out).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    pub fn finish_process(
        &mut self,
        pid: u32,
        exit_code: i32,
        killed: bool,
        now_ms: f64,
    ) -> Result<JsValue, JsValue> {
        let rec = self
            .processes
            .finish(pid, exit_code, killed, now_ms as u64);
        serde_wasm_bindgen::to_value(&rec).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    pub fn list_processes(&self) -> Result<JsValue, JsValue> {
        let list = self.processes.list();
        serde_wasm_bindgen::to_value(&list).map_err(|e| JsValue::from_str(&e.to_string()))
    }
}
